// Ported from <upstream> scripts/deploy/__tests__/rollback.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// Rollback by Cloud Run traffic (RELEASE-ROLLBACK-1) - node --test, a mock API (no network, no gcloud).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decideRollback, servingRevision, trafficPatchBody, trafficPatchUrl, snapshotRevisions, rollbackOne, waitOperation, restoreCommand, RUN_ROOT, CF_ROOT } from '../lib/rollback.mjs';

const SVC = 'projects/proj-test/locations/test-zone1/services/fn';
const rev = (id, createTime, ready = true) => ({
  name: `${SVC}/revisions/${id}`, createTime,
  conditions: [{ type: 'Ready', state: ready ? 'CONDITION_SUCCEEDED' : 'CONDITION_FAILED' }],
});
const fnV2 = (revision = 'fn-00003') => ({ environment: 'GEN_2', serviceConfig: { service: SVC, revision: `${SVC}/revisions/${revision}` } });
const svcOn = (revision, extra = {}) => ({ name: SVC, etag: 'E1', latestReadyRevision: `${SVC}/revisions/${revision}`,
  traffic: [{ type: 'TRAFFIC_TARGET_ALLOCATION_TYPE_LATEST', percent: 100 }],
  trafficStatuses: [{ type: 'TRAFFIC_TARGET_ALLOCATION_TYPE_LATEST', revision, percent: 100 }], ...extra });
const REVS = [rev('fn-00001', '2026-10-01T10:00:00Z'), rev('fn-00002', '2026-10-02T10:00:00Z'), rev('fn-00003', '2026-10-06T10:00:00Z')];

test('servingRevision: 100 % na jedné revizi; rozdělený provoz = null', () => {
  assert.equal(servingRevision(svcOn('fn-00003')), 'fn-00003');
  assert.equal(servingRevision({ trafficStatuses: [{ revision: 'a', percent: 50 }, { revision: 'b', percent: 50 }] }), null);
  assert.equal(servingRevision({ latestReadyRevision: `${SVC}/revisions/x`, trafficStatuses: [{ percent: 100 }] }), 'x');
});

test('decideRollback: se snímkem → přesně revize ze snímku', () => {
  const d = decideRollback({ name: 'fn', fn: fnV2(), service: svcOn('fn-00003'), revisions: REVS, snapshot: { revision: 'fn-00001' }, trigger: 'callable' });
  assert.deepEqual([d.action, d.from, d.to, d.warnings], ['switch', 'fn-00003', 'fn-00001', []]);
});

test('decideRollback: bez snímku → nejnovější starší Ready revize (nepřipravená se přeskočí)', () => {
  const revs = [rev('fn-00001', '2026-10-01T10:00:00Z'), rev('fn-00002', '2026-10-02T10:00:00Z', false), rev('fn-00003', '2026-10-06T10:00:00Z')];
  const d = decideRollback({ name: 'fn', fn: fnV2(), service: svcOn('fn-00003'), revisions: revs });
  assert.equal(d.action, 'switch');
  assert.equal(d.to, 'fn-00001');
  assert.match(d.warnings[0], /no snapshot/);
});

test('decideRollback: snímek == aktuální revize → nic (nasazení neproběhlo / už vráceno)', () => {
  assert.equal(decideRollback({ name: 'fn', fn: fnV2(), service: svcOn('fn-00002'), revisions: REVS, snapshot: { revision: 'fn-00002' } }).action, 'none');
});

test('decideRollback odmítne: 1. generace, NOVÁ funkce, revize ze snímku chybí / není Ready, rozdělený provoz', () => {
  assert.match(decideRollback({ name: 'g1', fn: { environment: 'GEN_1' } }).reason, /1st generation/);
  assert.match(decideRollback({ name: 'g1', fn: null }).reason, /1st generation/);
  assert.match(decideRollback({ name: 'n', fn: fnV2('fn-00001'), service: svcOn('fn-00001'), revisions: [rev('fn-00001', '2026-10-06T10:00:00Z')] }).reason, /NEW/);
  assert.match(decideRollback({ name: 'fn', fn: fnV2(), service: svcOn('fn-00003'), revisions: REVS, snapshot: { revision: 'fn-00000' } }).reason, /no longer exists/);
  const notReady = [rev('fn-00002', '2026-10-02T10:00:00Z', false), rev('fn-00003', '2026-10-06T10:00:00Z')];
  assert.match(decideRollback({ name: 'fn', fn: fnV2(), service: svcOn('fn-00003'), revisions: notReady, snapshot: { revision: 'fn-00002' } }).reason, /is not Ready/);
  const split = { ...svcOn('fn-00003'), trafficStatuses: [{ revision: 'fn-00002', percent: 10 }, { revision: 'fn-00003', percent: 90 }] };
  assert.match(decideRollback({ name: 'fn', fn: fnV2(), service: split, revisions: REVS }).reason, /manual action/);
});

test('decideRollback: rozvrh / událost → vrátí se, ale s varováním (rozvrh a filtr triggeru se nevrací)', () => {
  for (const trigger of ['schedule', 'firestore', 'pubsub']) {
    const d = decideRollback({ name: 'fn', fn: fnV2(), service: svcOn('fn-00003'), revisions: REVS, snapshot: { revision: 'fn-00002' }, trigger });
    assert.equal(d.action, 'switch');
    assert.match(d.warnings[0], /NOT a changed schedule/);
  }
});

const TRAFFIC_100 = (revision) => [{ type: 'TRAFFIC_TARGET_ALLOCATION_TYPE_REVISION', revision, percent: 100 }];

/** Společná kontrola PATCH: maska jen `traffic`, tělo jen `traffic` (žádný template / revision / etag), 100 % na cíl. */
function assertTrafficOnlyPatch(patch, to) {
  assert.equal(patch.url, `${RUN_ROOT}/${SVC}?updateMask=traffic`);
  assert.deepEqual(Object.keys(patch.body), ['traffic'], 'tělo nese jen traffic');
  assert.ok(!JSON.stringify(patch.body).includes('template'), 'v těle není template');
  assert.deepEqual(patch.body.traffic, TRAFFIC_100(to));
}

test('trafficPatchBody / trafficPatchUrl: jen traffic na jednu revizi 100 %, maska updateMask=traffic (409 z 14. 10., #527)', () => {
  const b = trafficPatchBody('fn-00002');
  assert.deepEqual(b, { traffic: TRAFFIC_100('fn-00002') });
  assert.ok(!('template' in b) && !('etag' in b) && !('revision' in b));
  assert.equal(trafficPatchUrl(SVC), `${RUN_ROOT}/${SVC}?updateMask=traffic`);
});

test('protitest: staré chování (celý objekt z GET včetně template.revision) kontrola PATCH chytí', () => {
  const service = svcOn('fn-00003', { template: { revision: `${SVC.split('/').pop()}-00003`, containers: [{ image: 'x' }] } });
  const legacy = { method: 'PATCH', url: `${RUN_ROOT}/${SVC}`, body: { ...service, traffic: TRAFFIC_100('fn-00002') } };
  assert.throws(() => assertTrafficOnlyPatch(legacy, 'fn-00002'), assert.AssertionError);
  // jen špatné tělo (správná URL) i jen špatná URL (správné tělo) se chytí také
  assert.throws(() => assertTrafficOnlyPatch({ ...legacy, url: trafficPatchUrl(SVC) }, 'fn-00002'), assert.AssertionError);
  assert.throws(() => assertTrafficOnlyPatch({ url: `${RUN_ROOT}/${SVC}`, body: trafficPatchBody('fn-00002') }, 'fn-00002'), assert.AssertionError);
  // a správný PATCH projde
  assertTrafficOnlyPatch({ url: trafficPatchUrl(SVC), body: trafficPatchBody('fn-00002') }, 'fn-00002');
});

/** Mock API: Cloud Functions v2 GET, Cloud Run GET / revisions / PATCH / operace. */
function mockApi({ fn = fnV2(), serving = 'fn-00003', opDoneAfter = 1, afterPatchServing = null } = {}) {
  const calls = [];
  let current = serving;
  let polls = 0;
  const http = async ({ method, url, body }) => {
    calls.push({ method, url, body });
    if (url === `${CF_ROOT}/projects/proj-test/locations/test-zone1/functions/fn`) {
      if (!fn) { const e = new Error('404'); e.status = 404; throw e; }
      return fn;
    }
    if (method === 'GET' && url === `${RUN_ROOT}/${SVC}`) return svcOn(current, { template: { revision: `fn-0000${current.slice(-1)}`, containers: [{ image: 'x' }] } });
    if (method === 'GET' && url.startsWith(`${RUN_ROOT}/${SVC}/revisions`)) return { revisions: REVS };
    if (method === 'PATCH' && url === `${RUN_ROOT}/${SVC}?updateMask=traffic`) {
      current = afterPatchServing ?? body.traffic[0].revision;
      return { name: 'projects/proj-test/locations/test-zone1/operations/op1', done: false };
    }
    if (method === 'GET' && url === `${RUN_ROOT}/projects/proj-test/locations/test-zone1/operations/op1`) {
      polls++;
      return { name: 'projects/proj-test/locations/test-zone1/operations/op1', done: polls >= opDoneAfter };
    }
    throw new Error(`unexpected call ${method} ${url}`);
  };
  return { http, calls };
}
const noSleep = async () => {};

test('rollbackOne: PATCH jen traffic, čeká na operaci, ověří, že provoz je na cíli', async () => {
  const { http, calls } = mockApi({ opDoneAfter: 2 });
  const r = await rollbackOne({ http, project: 'proj-test', region: 'test-zone1', name: 'fn', snapshot: { revision: 'fn-00002' }, sleep: noSleep });
  assert.equal(r.applied, true);
  assert.equal(r.to, 'fn-00002');
  const patch = calls.filter((c) => c.method === 'PATCH');
  assert.equal(patch.length, 1);
  assertTrafficOnlyPatch(patch[0], 'fn-00002');
  assert.equal(calls.filter((c) => c.url.includes('/operations/')).length, 2);
});

test('rollbackOne --dry-run: jen čtení, žádný PATCH', async () => {
  const { http, calls } = mockApi();
  const r = await rollbackOne({ http, project: 'proj-test', region: 'test-zone1', name: 'fn', snapshot: { revision: 'fn-00002' }, dryRun: true, sleep: noSleep });
  assert.equal(r.action, 'switch');
  assert.equal(r.applied, false);
  assert.ok(calls.every((c) => c.method === 'GET'));
});

test('rollbackOne: provoz po přepnutí jinde = chyba (ne tichý úspěch); funkce v2 neexistuje = odmítnutí bez zápisu', async () => {
  const { http } = mockApi({ afterPatchServing: 'fn-00003' });
  await assert.rejects(rollbackOne({ http, project: 'proj-test', region: 'test-zone1', name: 'fn', snapshot: { revision: 'fn-00002' }, sleep: noSleep }), /not to fn-00002/);
  const missing = mockApi({ fn: null });
  const r = await rollbackOne({ http: missing.http, project: 'proj-test', region: 'test-zone1', name: 'fn', sleep: noSleep });
  assert.equal(r.action, 'refuse');
  assert.ok(missing.calls.every((c) => c.method === 'GET'));
});

test('waitOperation: chyba operace i nedoběhnutí = výjimka', async () => {
  const http = async () => ({ name: 'op', done: true, error: { message: 'PERMISSION_DENIED' } });
  await assert.rejects(waitOperation({ http, op: { name: 'op', done: false }, sleep: noSleep }), /PERMISSION_DENIED/);
  const never = async () => ({ name: 'op', done: false });
  await assert.rejects(waitOperation({ http: never, op: { name: 'op', done: false }, sleep: noSleep, tries: 3 }), /did not finish/);
});

test('snapshotRevisions: revize v2, 1. generace a neexistující funkce (NOVÁ)', async () => {
  const http = async ({ url }) => {
    if (url.endsWith('/functions/a')) return fnV2('fn-00007');
    if (url === `${RUN_ROOT}/${SVC}`) return svcOn('fn-00007');
    if (url.endsWith('/functions/g1')) return { environment: 'GEN_1' };
    const e = new Error('404'); e.status = 404; throw e;
  };
  const s = await snapshotRevisions({ http, project: 'proj-test', region: 'test-zone1', names: ['a', 'g1', 'nova'] });
  assert.deepEqual(s, { a: { service: SVC, revision: 'fn-00007' }, g1: { gen1: true }, nova: { missing: true } });
});

test('snapshotRevisions: serviceConfig.revision = R2, provoz 100 % na R1 → snímek R1 (ne poslední nasazená)', async () => {
  const calls = [];
  const http = async ({ method, url }) => {
    calls.push(`${method} ${url}`);
    if (url.endsWith('/functions/a')) return fnV2('fn-00002');
    if (url === `${RUN_ROOT}/${SVC}`) return svcOn('fn-00001');
    throw new Error(`unexpected call ${url}`);
  };
  const s = await snapshotRevisions({ http, project: 'proj-test', region: 'test-zone1', names: ['a'] });
  assert.deepEqual(s, { a: { service: SVC, revision: 'fn-00001' } });
  assert.ok(calls.every((c) => c.startsWith('GET ')), 'snímek jen čte');
});

test('snapshotRevisions: rozdělený provoz → split; decideRollback ho odmítne před ostatními větvemi', async () => {
  const split = { name: SVC, trafficStatuses: [{ revision: `${SVC}/revisions/fn-00001`, percent: 50 }, { revision: `${SVC}/revisions/fn-00002`, percent: 50 }] };
  const http = async ({ url }) => (url.endsWith('/functions/a') ? fnV2('fn-00002') : split);
  const s = await snapshotRevisions({ http, project: 'proj-test', region: 'test-zone1', names: ['a'] });
  assert.deepEqual(s, { a: { service: SVC, split: true } });
  const d = decideRollback({ name: 'a', fn: fnV2('fn-00002'), service: svcOn('fn-00002'), revisions: REVS, snapshot: s.a });
  assert.equal(d.action, 'refuse');
  assert.match(d.reason, /split/);
});

test('snímek „NOVÁ“: funkce nevznikla = nic; vznikla v neúspěšném běhu = odmítnutí (maže jen člověk)', () => {
  assert.equal(decideRollback({ name: 'n', fn: null, snapshot: { missing: true } }).action, 'none');
  const d = decideRollback({ name: 'n', fn: fnV2('n-00001'), service: svcOn('n-00001'), revisions: [rev('n-00001', '2026-10-06T10:00:00Z')], snapshot: { missing: true } });
  assert.equal(d.action, 'refuse');
  assert.match(d.reason, /NEW function was created/);
  assert.match(decideRollback({ name: 'g', fn: fnV2(), service: svcOn('fn-00003'), revisions: REVS, snapshot: { gen1: true } }).reason, /1st generation/);
});

test('rollbackOne: celý běh se snímkem — nedotčená funkce = none (žádný PATCH), NOVÁ nevzniklá = none', async () => {
  const same = mockApi({ serving: 'fn-00002' });
  const r = await rollbackOne({ http: same.http, project: 'proj-test', region: 'test-zone1', name: 'fn', snapshot: { revision: 'fn-00002' }, sleep: noSleep });
  assert.equal(r.action, 'none');
  assert.ok(same.calls.every((c) => c.method === 'GET'));
  const nova = mockApi({ fn: null });
  const n = await rollbackOne({ http: nova.http, project: 'proj-test', region: 'test-zone1', name: 'fn', snapshot: { missing: true }, sleep: noSleep });
  assert.equal(n.action, 'none');
});

test('rollbackOne vrací službu a restoreCommand dá příkaz pro uvolnění připnutého provozu', async () => {
  const { http } = mockApi();
  const r = await rollbackOne({ http, project: 'proj-test', region: 'test-zone1', name: 'fn', snapshot: { revision: 'fn-00002' }, sleep: noSleep });
  assert.equal(r.service, SVC);
  assert.equal(restoreCommand({ service: r.service, project: 'proj-test', region: 'test-zone1' }), 'gcloud run services update-traffic fn --to-latest --region=test-zone1 --project=proj-test');
});
