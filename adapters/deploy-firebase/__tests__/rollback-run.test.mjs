// CLI rollback-run (T2g4a2): the traffic rollback over a FAKE Cloud Functions / Cloud Run API (stateful, no network). Writes only with --apply
// against a snapshot; the default is a dry run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { main } from '../bin/rollback-run.mjs';
import { ENV, REGION, TOKEN, capture, fakeFetch, noSleep, project } from './cli-fixture.mjs';

const SVC = (n) => `projects/acme-demo/locations/${REGION}/services/${n}`;
const rev = (svc, id, createTime) => ({ name: `${SVC(svc)}/revisions/${id}`, createTime, conditions: [{ type: 'Ready', state: 'CONDITION_SUCCEEDED' }] });

/** A fake of the two APIs: `fnpublic` serves revision `serving`; a PATCH of traffic switches it. */
function api({ serving = 'fnpublic-00003', missing = [] } = {}) {
  const state = { serving, patches: [] };
  const f = fakeFetch(({ method, url, body }) => {
    const u = new URL(url);
    const fn = /\/functions\/([A-Za-z0-9_-]+)$/.exec(u.pathname);
    if (fn && u.host === 'cloudfunctions.googleapis.com') {
      if (missing.includes(fn[1])) return { status: 404, text: 'not found' };
      const s = fn[1].toLowerCase();
      return { json: { environment: 'GEN_2', serviceConfig: { service: SVC(s), revision: `${SVC(s)}/revisions/${state.serving}` } } };
    }
    if (u.host === 'run.googleapis.com') {
      if (method === 'PATCH') { state.patches.push({ url, body }); state.serving = body.traffic[0].revision; return { json: { name: `projects/acme-demo/locations/${REGION}/operations/op1`, done: true } }; }
      if (u.pathname.endsWith('/revisions')) return { json: { revisions: [rev('fnpublic', 'fnpublic-00001', '2026-10-01T10:00:00Z'), rev('fnpublic', 'fnpublic-00002', '2026-10-02T10:00:00Z'), rev('fnpublic', 'fnpublic-00003', '2026-10-06T10:00:00Z')] } };
      const latest = 'fnpublic-00003';
      return { json: { name: SVC('fnpublic'), latestReadyRevision: `${SVC('fnpublic')}/revisions/${latest}`, traffic: [{ type: 'TRAFFIC_TARGET_ALLOCATION_TYPE_REVISION', revision: state.serving, percent: 100 }],
        trafficStatuses: [{ type: 'TRAFFIC_TARGET_ALLOCATION_TYPE_REVISION', revision: state.serving, percent: 100 }] } };
    }
    return { status: 404, text: 'unexpected' };
  });
  return { ...f, state };
}
const run = async (argv, deps = {}) => { const c = capture(); const summary = []; const code = await main(argv, { stdout: c.stdout, stderr: c.stderr, sleep: noSleep, summary: (l) => summary.push(l), ...deps }); return { code, summary, ...c }; };
const SNAP = { fnPublic: { service: SVC('fnpublic'), revision: 'fnpublic-00002' } };
const P = () => project({ 'snap.json': SNAP });
const base = (p) => ['--config', p.config, '--only', 'fnPublic'];
const writes = (f) => f.calls.filter((c) => c.method !== 'GET');

test('without a client / a token = exit 2 and no call; --apply with --dry-run, --apply without --snapshot, a bad --only = exit 2', async () => {
  const p = P();
  const a = api();
  assert.equal((await run([...base(p), '--snapshot', join(p.root, 'snap.json')], { env: ENV })).code, 2);
  assert.equal((await run([...base(p), '--snapshot', join(p.root, 'snap.json')], { env: {}, fetchImpl: a.fetchImpl })).code, 2);
  const both = await run([...base(p), '--snapshot', join(p.root, 'snap.json'), '--apply', '--dry-run'], { env: ENV, fetchImpl: a.fetchImpl });
  assert.equal(both.code, 2);
  const noSnap = await run([...base(p), '--apply'], { env: ENV, fetchImpl: a.fetchImpl });
  assert.equal(noSnap.code, 2);
  assert.match(noSnap.err.join('\n'), /--apply needs --snapshot/);
  assert.equal((await run(['--config', p.config, '--only', 'a;b'], { env: ENV, fetchImpl: a.fetchImpl })).code, 2);
  assert.equal((await run(['--config', p.config], { env: ENV, fetchImpl: a.fetchImpl })).code, 2);
  assert.equal((await run(['--config', p.config, '--only', '--apply'], { env: ENV, fetchImpl: a.fetchImpl })).code, 2, '--only must not swallow a flag');
  assert.equal(a.calls.length, 0, 'nothing was read or written');
});

test('the DEFAULT is a dry run: the decision is printed, nothing is written', async () => {
  const p = P();
  const a = api();
  const r = await run([...base(p), '--snapshot', join(p.root, 'snap.json')], { env: ENV, fetchImpl: a.fetchImpl });
  assert.equal(r.code, 0, r.text());
  assert.match(r.text(), /🔎 fnPublic: traffic fnpublic-00003 -> fnpublic-00002/);
  assert.match(r.text(), /\(dry run, nothing changed\)/);
  assert.equal(writes(a).length, 0);
  assert.equal(a.state.serving, 'fnpublic-00003');
});

test('--apply with a snapshot: ONE PATCH of traffic only (updateMask=traffic), verified afterwards, with the restore hint; the token is never printed', async () => {
  const p = P();
  const a = api();
  const r = await run([...base(p), '--snapshot', join(p.root, 'snap.json'), '--apply'], { env: ENV, fetchImpl: a.fetchImpl });
  assert.equal(r.code, 0, r.text());
  assert.match(r.text(), /✅ fnPublic: traffic fnpublic-00003 -> fnpublic-00002/);
  assert.equal(writes(a).length, 1);
  assert.equal(writes(a)[0].method, 'PATCH');
  assert.match(writes(a)[0].url, /\?updateMask=traffic$/);
  assert.deepEqual(Object.keys(a.state.patches[0].body), ['traffic']);
  assert.equal(a.state.serving, 'fnpublic-00002');
  assert.match(r.text(), /gcloud run services update-traffic fnpublic --to-latest --region=europe-west3 --project=acme-demo/, 'printed for a human, never run');
  assert.ok(!r.text().includes(TOKEN) && !r.summary.join('\n').includes(TOKEN));
  assert.ok(r.summary.some((l) => l.startsWith('### Rollback')) && !r.summary.some((l) => l.includes('dry run')));
});

test('a refusal (a NEW function created by the failed run) = exit 1, nothing written even with --apply', async () => {
  const p = project({ 'snap.json': { fnPublic: { missing: true } } });
  const a = api();
  const r = await run([...base(p), '--snapshot', join(p.root, 'snap.json'), '--apply'], { env: ENV, fetchImpl: a.fetchImpl });
  assert.equal(r.code, 1);
  assert.match(r.text(), /❌ fnPublic: a NEW function was created by the failed run/);
  assert.match(r.text(), /1 of 1 functions could not be rolled back/);
  assert.equal(writes(a).length, 0);
});

test('an API error of a write is NOT retried and gives exit 1', async () => {
  const p = P();
  const a = api();
  const bad = fakeFetch((c) => (c.method === 'PATCH' ? { status: 500, text: `boom ${TOKEN}` } : a.fetchImpl(c.url, { method: c.method }).then((x) => x.text().then((t) => ({ status: x.status, text: t })))));
  const r = await run([...base(p), '--snapshot', join(p.root, 'snap.json'), '--apply'], { env: ENV, fetchImpl: bad.fetchImpl });
  assert.equal(r.code, 1);
  assert.equal(bad.calls.filter((c) => c.method === 'PATCH').length, 1);
  assert.ok(!r.text().includes(TOKEN) && !r.text().includes('FAKE-token'));
  assert.match(r.text(), /fnPublic: the rollback failed/);
});

test('--snapshot-out writes the revisions BEFORE the deploy (read only: GET calls)', async () => {
  const p = P();
  const a = api({ missing: ['fnNew'] });
  const out = join(p.root, 'before.json');
  const r = await run(['--config', p.config, '--only', 'fnPublic,fnNew', '--snapshot-out', out], { env: ENV, fetchImpl: a.fetchImpl });
  assert.equal(r.code, 0, r.text());
  assert.deepEqual(JSON.parse(readFileSync(out, 'utf8')), { fnPublic: { service: SVC('fnpublic'), revision: 'fnpublic-00003' }, fnNew: { missing: true } });
  assert.match(r.text(), /fnNew: does not exist yet \(NEW\)/);
  assert.equal(writes(a).length, 0);
});

test('--check-latest: traffic pinned to an old revision = exit 1 with the --to-latest command; on the newest = exit 0; a 403 = not verified, not a failure', async () => {
  const p = P();
  const pinned = await run([...base(p), '--check-latest'], { env: ENV, fetchImpl: api({ serving: 'fnpublic-00002' }).fetchImpl });
  assert.equal(pinned.code, 1);
  assert.match(pinned.text(), /::error::❌ fnPublic: the traffic is pinned to fnpublic-00002/);
  assert.match(pinned.text(), /--to-latest/);
  const ok = await run([...base(p), '--check-latest'], { env: ENV, fetchImpl: api().fetchImpl });
  assert.equal(ok.code, 0, ok.text());
  assert.match(ok.text(), /100 % of the traffic on the newest revision/);
  const denied = await run([...base(p), '--check-latest'], { env: ENV, fetchImpl: fakeFetch(() => ({ status: 403, text: 'no' })).fetchImpl });
  assert.equal(denied.code, 0);
  assert.match(denied.text(), /::warning::fnPublic: the traffic cannot be read \(403\) - NOT VERIFIED/);
});
