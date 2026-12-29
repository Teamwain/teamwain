// Ported from <upstream> scripts/deploy/__tests__/fast-deploy.test.mjs (the verification part: lib/fast-verify.mjs) @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// Verification after a fast-deploy step: accounts, error-log query, rollback command, traffic on the newest revision. No network (fetchImpl is a fake).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { verifyAccounts, buildLogFilter, summarizeLogEntries, queryErrorLogs, rollbackRunArgs, latestTrafficVerdict, serviceName } from '../lib/fast-verify.mjs';

const SA = 'runtime-web@acme.iam.gserviceaccount.com';

test('verifyAccounts: neexistuje, není ACTIVE, běží pod jiným účtem (compute)', () => {
  const details = new Map([['a', { state: 'ACTIVE', serviceAccount: SA }], ['b', { state: 'DEPLOYING', serviceAccount: SA }], ['c', { state: 'ACTIVE', serviceAccount: '123456789012-compute@developer.gserviceaccount.com' }]]);
  const errors = verifyAccounts({ names: ['a', 'b', 'c', 'd'], details, expected: { a: SA, b: SA, c: SA, d: SA } });
  assert.deepEqual(errors.map((e) => e.fn), ['b', 'c', 'd']);
  assert.deepEqual(verifyAccounts({ names: ['a'], details, expected: { a: SA } }), []);
});

test('logy: filtr jen ERROR/PERMISSION_DENIED u služeb kroku, souhrn bez dat', () => {
  const f = buildLogFilter(['getSiteConfig', 'submitQuiz'], '2026-10-07T10:00:00.000Z');
  assert.match(f, /service_name=\("getsiteconfig" OR "submitquiz"\)/);
  assert.match(f, /severity>=ERROR/);
  assert.match(f, /PERMISSION_DENIED/);
  assert.match(f, /timestamp>="2026-10-07T10:00:00.000Z"/);
  const s = summarizeLogEntries([{ severity: 'ERROR', textPayload: 'PERMISSION_DENIED: x'.repeat(30), resource: { labels: { service_name: 'a' } } }, { severity: 'ERROR', textPayload: 'jiná chyba' }]);
  assert.equal(s.total, 2);
  assert.equal(s.denied, 1);
  assert.ok(s.sample[0].length <= 200);
  assert.equal(serviceName('getSiteConfig'), 'getsiteconfig');
});

test('queryErrorLogs: 403 = nelze ověřit (ne chyba), 200 = souhrn, jiná chyba = výjimka; token se neposílá nikam jinam', async () => {
  const mk = (status, body) => async (url, init) => {
    assert.equal(url, 'https://logging.googleapis.com/v2/entries:list');
    assert.equal(init.headers.authorization, 'Bearer T');
    return { status, ok: status === 200, json: async () => body, text: async () => JSON.stringify(body) };
  };
  const args = { names: ['a'], sinceIso: '2026-10-07T10:00:00.000Z', token: 'T', project: 'proj-test' };
  assert.equal((await queryErrorLogs({ ...args, fetchImpl: mk(403, {}) })).unavailable, true);
  assert.equal((await queryErrorLogs({ ...args, fetchImpl: mk(200, { entries: [{ severity: 'ERROR', textPayload: 'x' }] }) })).total, 1);
  assert.equal((await queryErrorLogs({ ...args, fetchImpl: mk(200, {}) })).total, 0);
  await assert.rejects(queryErrorLogs({ ...args, fetchImpl: mk(500, { e: 1 }) }), /500/);
});

test('queryErrorLogs: 429 (kvóta čtení logů) se opakuje s prodlevou, pak projde; po vyčerpání pokusů je to výjimka', async () => {
  const waits = [];
  const sleepImpl = async (ms) => { waits.push(ms); };
  let calls = 0;
  const flaky = async () => { calls++; return calls <= 2 ? { status: 429, ok: false, text: async () => 'quota', json: async () => ({}) } : { status: 200, ok: true, json: async () => ({ entries: [] }), text: async () => '' }; };
  const r = await queryErrorLogs({ names: ['a'], sinceIso: '2026-10-07T10:00:00.000Z', token: 'T', project: 'proj-test', fetchImpl: flaky, sleepImpl, retryDelayMs: 100 });
  assert.equal(r.total, 0);
  assert.equal(calls, 3);
  assert.deepEqual(waits, [100, 200]); // rostoucí prodleva
  const always = async () => ({ status: 429, ok: false, text: async () => 'quota', json: async () => ({}) });
  await assert.rejects(queryErrorLogs({ names: ['a'], sinceIso: '2026-10-07T10:00:00.000Z', token: 'T', project: 'proj-test', fetchImpl: always, sleepImpl, retries: 2, retryDelayMs: 1 }), /429/);
});

test('#1991 tovarna-deploy-05: rollback kroku = provoz na revize ze snímku (rollback-run.mjs), nikdy přepnutí na compute SA', () => {
  assert.deepEqual(rollbackRunArgs({ names: ['getSiteConfig', 'submitQuiz'], snapshotFile: '/tmp/s.json', script: 'bin/rollback-run.mjs' }),
    ['node', 'bin/rollback-run.mjs', '--only', 'getSiteConfig,submitQuiz', '--snapshot', '/tmp/s.json']);
  assert.deepEqual(rollbackRunArgs({ names: ['a'], script: 'bin/rollback-run.mjs' }).slice(-1), ['--dry-run'], 'bez snímku jen výpis');
});

test('#1991 tovarna-deploy-02: provoz musí být na nejnovější revizi — připnutý / rozdělený = ❌ s příkazem --to-latest', () => {
  const svcName = 'projects/proj-test/locations/test-zone1/services/fna';
  const fn = { serviceConfig: { service: svcName } };
  const svc = (traffic, statuses, latest = 'fna-3') => ({ latestReadyRevision: `${svcName}/revisions/${latest}`, traffic, trafficStatuses: statuses });
  const LATEST = [{ type: 'TRAFFIC_TARGET_ALLOCATION_TYPE_LATEST', percent: 100 }];
  const ok = latestTrafficVerdict({ name: 'fnA', fn, service: svc(LATEST, [{ type: 'TRAFFIC_TARGET_ALLOCATION_TYPE_LATEST', revision: 'fna-3', percent: 100 }]), project: 'proj-test', region: 'test-zone1' });
  assert.equal(ok.ok, true); assert.equal(ok.fix, undefined);
  const pin = [{ type: 'TRAFFIC_TARGET_ALLOCATION_TYPE_REVISION', revision: 'fna-2', percent: 100 }];
  const pinned = latestTrafficVerdict({ name: 'fnA', fn, service: svc(pin, pin), project: 'proj-test', region: 'test-zone1' });
  assert.equal(pinned.ok, false);
  assert.match(pinned.reason, /pinned to fna-2, the newest revision fna-3/);
  assert.equal(pinned.fix, 'gcloud run services update-traffic fna --to-latest --region=test-zone1 --project=proj-test');
  const split = latestTrafficVerdict({ name: 'fnA', fn, service: svc([], [{ revision: 'fna-3', percent: 50 }, { revision: 'fna-2', percent: 50 }]), project: 'proj-test', region: 'test-zone1' });
  assert.equal(split.ok, false);
  const pinLatest = [{ type: 'TRAFFIC_TARGET_ALLOCATION_TYPE_REVISION', revision: 'fna-3', percent: 100 }];
  const onLatest = latestTrafficVerdict({ name: 'fnA', fn, service: svc(pinLatest, pinLatest), project: 'proj-test', region: 'test-zone1' });
  assert.equal(onLatest.ok, true); assert.match(onLatest.fix, /--to-latest/); // na nejnovější, ale připnutý → jen upozornění
  assert.equal(latestTrafficVerdict({ name: 'g1', fn: { environment: 'GEN_1' }, service: null }).ok, null);
  assert.equal(latestTrafficVerdict({ name: 'x', fn: null, service: null }).ok, null);
});


test('fast-verify: bez tokenu, projektu, klienta nebo s neplatným časem je chyba (fail closed); token a data se v chybě redigují', async () => {
  const base = { names: ['a'], sinceIso: '2026-10-07T10:00:00.000Z', token: 'T', project: 'proj-test' };
  await assert.rejects(queryErrorLogs({ ...base, token: '', fetchImpl: async () => ({}) }), /token is missing/);
  await assert.rejects(queryErrorLogs({ ...base, project: undefined, fetchImpl: async () => ({}) }), /project id is missing/);
  await assert.rejects(queryErrorLogs({ ...base }), /fetchImpl was not injected/);
  await assert.rejects(queryErrorLogs({ ...base, sinceIso: 'x" OR true', fetchImpl: async () => ({}) }), /not a valid timestamp/);
  assert.throws(() => rollbackRunArgs({ names: ['a'] }), /path of the rollback CLI/);
  assert.throws(() => serviceName('a" OR "b'), /not a valid resource name/);
  const leaky = async () => ({ status: 500, ok: false, text: async () => 'boom T Bearer abc.def.ghi-123456789012345678901234567890', json: async () => ({}) });
  const err = await queryErrorLogs({ ...base, fetchImpl: leaky }).catch((e) => e);
  assert.ok(!/\bT\b/.test(err.message) && !/abc\.def/.test(err.message), err.message);
  assert.throws(() => latestTrafficVerdict({ name: 'f', fn: { serviceConfig: { service: 'projects/p/locations/r/services/f' } }, service: {} }), /project id is missing/);
});
