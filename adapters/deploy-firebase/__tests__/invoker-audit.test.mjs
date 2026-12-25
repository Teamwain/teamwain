// Ported from <upstream> scripts/deploy/__tests__/invoker-audit.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md) - INVOKER-1 cut 2 (#952), the audit of missed events (T4g #171).
// + the public-invoker audit (who may CALL an event / schedule function). node --test, no network: the cloud client is injected, everything is READ-ONLY.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DENIED_TEXT, FS_CAP, TABLE_HEAD, auditRow, auditService, deniedFilter, firestoreTarget, invokerAuditApi, readEstimate, runInvokerAudit, successFilter } from '../lib/invoker-audit.mjs';
import { PUBLIC_MEMBERS, auditPublicInvokers, publicInvokers } from '../lib/invoker-public.mjs';
import { main } from '../bin/invoker-audit.mjs';
import { CONFIG } from './fixture.mjs';
import { ENV, REGION, capture, fakeFetch, noSleep, project } from './cli-fixture.mjs';

const P = 'acme-demo';
const fn = (name, eventTrigger) => ({ name: `projects/${P}/locations/${REGION}/functions/${name}`, serviceConfig: { service: `projects/${P}/locations/${REGION}/services/${name.toLowerCase()}` }, ...(eventTrigger ? { eventTrigger } : {}) });
const FS_EVENT = { eventType: 'google.cloud.firestore.document.v1.created', eventFilters: [{ attribute: 'document', value: 'orders/{id}' }], trigger: `projects/${P}/locations/${REGION}/triggers/t1`, serviceAccountEmail: 'rt@x.iam.gserviceaccount.com' };

// parity: firestoreTarget: kolekce a druh události z eventFilters
test('firestoreTarget: the collection and the kind of event from eventFilters', () => {
  const t = firestoreTarget({ eventType: 'google.cloud.firestore.document.v1.created', eventFilters: [{ attribute: 'database', value: '(default)' }, { attribute: 'document', value: 'posts/{postId}/comments/{commentId}' }] });
  assert.deepEqual(t, { collectionId: 'comments', nested: true, op: 'created', pattern: 'posts/{postId}/comments/{commentId}' });
  assert.equal(firestoreTarget({ eventType: 'google.cloud.firestore.document.v1.written', eventFilters: [{ attribute: 'document', value: 'alerts/{id}' }] }).op, 'written');
  assert.equal(firestoreTarget({ eventType: 'google.cloud.firestore.document.v1.deleted', eventFilters: [{ attribute: 'document', value: 'a/{id}' }] }).op, 'deleted');
  assert.equal(firestoreTarget({ eventType: 'google.cloud.pubsub.topic.v1.messagePublished' }), null);
  assert.equal(firestoreTarget(undefined), null);
});

// parity: filtry logu: hledá přesný text odmítnutí a jen danou službu
test('log filters: the exact refusal text and only the given service; a service name that is not a plain name is refused (it goes into a filter string)', () => {
  assert.equal(DENIED_TEXT, 'run.routes.invoke');
  assert.match(deniedFilter('svc-a', '2026-10-06T00:00:00Z'), /service_name="svc-a".*timestamp>="2026-10-06T00:00:00Z" AND "run\.routes\.invoke"$/);
  assert.match(successFilter('x', '<', 'T'), /httpRequest\.status>=200 AND httpRequest\.status<300 AND timestamp<"T"$/);
  assert.throws(() => deniedFilter('a" OR "1"="1', 'T'), /not a valid resource name/);
});

// parity: auditRow: tabulka s chybami i stropem
test('auditRow: the table with errors and the cap', () => {
  assert.equal(auditRow({ service: 's', fn: 'f', firstDenied: 'A', lastOkBefore: 'B', firstOkAfter: 'C', firestore: { count: 3, capped: false, op: 'created', pattern: 'p/{x}' }, pubsub: { count: 0 } }), '| s | f | A | B | C | 3 (created, p/{x}) | 0 |');
  assert.match(auditRow({ service: 's', fn: null, firestore: { error: '403' }, pubsub: null }), /\| s \| \? \| not in the log \| - \| - \| error: 403 \| - \|/);
  assert.match(auditRow({ service: 's', firestore: { count: 5, capped: true, op: 'written', pattern: 'p' } }), />=5/);
  assert.equal(TABLE_HEAD.length, 2);
});

// parity: recenze #953: odhad čtení Firestore a strop („≥“ = spodní odhad)
test('read estimate before a Firestore pass and the cap (a lower bound when capped)', () => {
  assert.deepEqual(readEstimate(120), { total: 120, reads: 120, capped: false });
  assert.deepEqual(readEstimate(FS_CAP + 1), { total: FS_CAP + 1, reads: FS_CAP, capped: true });
});

const fakeApi = (over = {}) => ({
  listFunctions: async () => [fn('onOrder', FS_EVENT), fn('onTopic', { eventType: 'google.cloud.pubsub.topic.v1.messagePublished', trigger: 't2', serviceAccountEmail: 'rt@x.iam.gserviceaccount.com' }), fn('httpFn')],
  firstLog: async (filter, order) => (/"run\.routes\.invoke"/.test(filter) ? '2026-12-01T10:00:00Z' : order.endsWith('desc') ? '2026-12-01T09:59:00Z' : '2026-12-01T10:30:00Z'),
  countFirestore: async (t) => ({ count: 4, capped: false, op: t.op, pattern: t.pattern }),
  undelivered: async () => ({ count: 2 }),
  ...over,
});

test('auditService / runInvokerAudit: without --only every EVENT-triggered function is audited (not http, not a fixed incident list); one failing step does not stop the others', async () => {
  const row = await auditService('onorder', await fakeApi().listFunctions(), { api: fakeApi(), sinceIso: '2026-11-01T00:00:00Z' });
  assert.deepEqual([row.firstDenied, row.lastOkBefore, row.firstOkAfter, row.firestore.count, row.pubsub.count], ['2026-12-01T10:00:00Z', '2026-12-01T09:59:00Z', '2026-12-01T10:30:00Z', 4, 2]);
  const all = await runInvokerAudit({ api: fakeApi(), now: () => Date.parse('2026-12-10T00:00:00Z') });
  assert.deepEqual(all.services, ['onorder', 'ontopic']);
  assert.match(all.lines[0], /log since 2026-11-10T00:00:00\.000Z/);
  assert.equal(all.lines.length, 2 + 2 + 2);
  const flaky = await runInvokerAudit({ api: fakeApi({ firstLog: async (f) => { if (f.includes('"ontopic"')) throw new Error('logging 403'); return null; } }), services: ['onorder', 'ontopic'] });
  assert.match(flaky.lines.at(-1), /^\| ontopic \| error: logging 403/);
  assert.match(flaky.lines.at(-2), /^\| onorder \| onOrder \| not in the log/);
  const sub = await auditService('onorder', await fakeApi().listFunctions(), { api: fakeApi({ undelivered: async () => { throw new Error('monitoring down'); } }), sinceIso: 'x' });
  assert.deepEqual(sub.pubsub, { error: 'monitoring down' });
});

test('invokerAuditApi: Firestore documents are only COUNTED (the query selects __name__), the estimate is logged, the cap stops the pass; reads go through the injected clients only', async () => {
  const posts = [];
  const page = (n, t) => Array.from({ length: n }, (_, i) => ({ document: { name: `projects/${P}/databases/(default)/documents/orders/d${i}`, createTime: t, updateTime: t } }));
  const readPost = async (url, body) => {
    posts.push([url.split('/documents')[1], body]);
    if (url.endsWith(':runAggregationQuery')) return [{ result: { aggregateFields: { n: { integerValue: '30' } } } }];
    return page(url.endsWith(':runQuery') && posts.length === 2 ? 1000 : 5, '2026-12-02T00:00:00Z');
  };
  const logs = [];
  const api = invokerAuditApi({ project: P, region: REGION, getJson: async () => ({}), readPost, log: (m) => logs.push(m) });
  const r = await api.countFirestore({ collectionId: 'orders', nested: false, op: 'created', pattern: 'orders/{id}' }, '2026-12-01T00:00:00Z', 1000);
  assert.deepEqual([r.count, r.capped], [1000, true]);
  assert.match(logs[0], /30 documents -> 30 will be read/);
  assert.ok(posts.every(([, b]) => !JSON.stringify(b).includes('"fields":{') && (b.structuredQuery?.select?.fields?.[0]?.fieldPath === '__name__' || b.structuredAggregationQuery)), 'only names are selected');
  assert.throws(() => invokerAuditApi({ project: 'x', region: REGION, getJson: async () => ({}) }), /project id/);
});

const policyWith = (...members) => ({ bindings: [{ role: 'roles/run.invoker', members }] });

test('publicInvokers: allUsers / allAuthenticatedUsers among the UNCONDITIONAL run.invoker bindings only', () => {
  assert.deepEqual(PUBLIC_MEMBERS, ['allUsers', 'allAuthenticatedUsers']);
  assert.deepEqual(publicInvokers(policyWith('allUsers', 'serviceAccount:a@b.iam.gserviceaccount.com', 'allAuthenticatedUsers')), ['allAuthenticatedUsers', 'allUsers']);
  assert.deepEqual(publicInvokers({ bindings: [{ role: 'roles/run.invoker', members: ['allUsers'], condition: { expression: 'x' } }] }), []);
  assert.deepEqual(publicInvokers({ bindings: [{ role: 'roles/run.viewer', members: ['allUsers'] }] }), []);
  assert.deepEqual(publicInvokers(null), []);
});

test('auditPublicInvokers: only event / schedule functions are judged (an HTTP function is public by design); an unreadable policy is listed, never "clean"', async () => {
  const job = { name: `projects/${P}/locations/${REGION}/jobs/firebase-schedule-nightJob-${REGION}`, state: 'ENABLED', httpTarget: { oidcToken: { serviceAccountEmail: 'rt@x.iam.gserviceaccount.com' } } };
  const policies = { onorder: policyWith('allUsers'), ontopic: policyWith('serviceAccount:rt@x.iam.gserviceaccount.com'), nightjob: new Error('403 on run.services.getIamPolicy'), httpfn: policyWith('allUsers') };
  const api = { listFunctions: async () => [fn('onOrder', FS_EVENT), fn('onTopic', { ...FS_EVENT, trigger: 't' }), fn('httpFn'), fn('nightJob')], listJobs: async () => [job],
    getServicePolicy: async (svc) => { const p = policies[svc]; if (p instanceof Error) throw p; return p; } };
  const r = await auditPublicInvokers({ api, region: REGION });
  assert.deepEqual(r.findings.map((f) => [f.name, f.kind, f.members]), [['onOrder', 'event', ['allUsers']]]);
  assert.deepEqual(r.unreadable.map((u) => u.name), ['nightJob']);
});

// parity: --dry-run nic nevolá a vypíše dotazy
test('CLI: --dry-run prints the queries and calls nothing; a real run reads through GET / the allowlisted POSTs only and prints a table without the token; usage errors are 2', async () => {
  const p = project();
  const calls = [];
  const handler = ({ method, url }) => {
    calls.push(`${method} ${url.split('?')[0]}`);
    if (url.includes('cloudfunctions.googleapis.com')) return { json: { functions: [fn('onOrder', FS_EVENT)] } };
    if (url.includes('entries:list')) return { json: { entries: [] } };
    if (url.includes('eventarc')) return { json: { transport: { pubsub: { subscription: 'projects/p/subscriptions/s1' } } } };
    return { json: { timeSeries: [] } };
  };
  const run = async (args, over = {}) => { const f = fakeFetch(handler); const c = capture(); const code = await main(['--config', p.config, ...args], { env: ENV, fetchImpl: f.fetchImpl, sleep: noSleep, now: () => Date.parse('2026-12-10T00:00:00Z'), ...c, ...over }); return { code, text: c.text(), calls: f.calls }; };
  const dry = await run(['--dry-run', '--only', 'svc-a,svc-b']);
  assert.equal(dry.code, 0);
  assert.equal(dry.calls.length, 0);
  assert.match(dry.text, /svc-a\n  refused: .*run\.routes\.invoke/);
  assert.equal((await run(['--dry-run'])).code, 2, 'a dry run without --only would need the cloud');
  const real = await run([]);
  assert.equal(real.code, 0, real.text);
  assert.match(real.text, /\| onorder \| onOrder \| not in the log/);
  assert.ok(!real.text.includes(ENV.GCP_ACCESS_TOKEN));
  assert.ok(real.calls.every((c) => c.method === 'GET' || (c.method === 'POST' && /entries:list|:runQuery|:runAggregationQuery/.test(c.url))), 'GET and read-only POSTs only');
  assert.equal((await run(['--days', '0'])).code, 2);
  assert.equal((await run([], { env: {} })).code, 2);
  assert.equal(CONFIG.adapters.deploy, 'firebase');
});
