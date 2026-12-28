// One-run deploy of an approved list of new functions (T2g4b3): run matching, name parsing, runBatch flow (dispatch, wait, merged records), stops, messages.
// Ported from the upstream newfn-run test; the fake GitHub is in-memory and the clock is virtual. No network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS, NEWFN_WORKFLOW, NEWFN_RUN_TITLE_TAIL, runTitleMatches, worstCaseMs, findRunFor, parseNames, runBatch, batchOk, runMessage } from '../newfn-run.mjs';

const H = 'c'.repeat(16);
const SHA = 'd'.repeat(40);
const APPROVAL = { h: H, sha: SHA };
const BRANCH = 'main';
const WORKFLOWS = [NEWFN_WORKFLOW, 'window.yml'];
const NAMES = ['fnA', 'fnB'];

test('runTitleMatches / findRunFor: only the live run of THIS list on the default branch since the dispatch', () => {
  const run = (over = {}) => ({ event: 'workflow_dispatch', head_branch: BRANCH, display_title: `New function ${NEWFN_RUN_TITLE_TAIL}fnA,fnB`, created_at: '2026-12-01T10:00:10Z', id: 1, ...over });
  assert.equal(runTitleMatches(run(), 'fnA,fnB'), true);
  assert.equal(runTitleMatches(run({ display_title: 'x (dry-run) fn=fnA,fnB' }), 'fnA,fnB'), false);
  assert.equal(runTitleMatches(run(), 'fnA'), false);
  const t0 = Date.parse('2026-12-01T10:00:00Z');
  assert.equal(findRunFor([run()], 'fnA,fnB', t0, BRANCH).id, 1);
  assert.equal(findRunFor([run({ head_branch: 'x' })], 'fnA,fnB', t0, BRANCH), null);
  assert.equal(findRunFor([run({ event: 'push' })], 'fnA,fnB', t0, BRANCH), null);
  assert.equal(findRunFor([run({ created_at: '2026-12-01T09:00:00Z' })], 'fnA,fnB', t0, BRANCH), null);
  assert.equal(findRunFor([run({ id: 2, created_at: '2026-12-01T10:00:30Z' }), run()], 'fnA,fnB', t0, BRANCH).id, 1, 'the oldest');
});

test('worstCaseMs: find + run + two merge waits', () => {
  assert.equal(worstCaseMs(DEFAULTS), DEFAULTS.findMs + DEFAULTS.runWaitMs + 2 * DEFAULTS.mergeWaitMs);
});

test('parseNames: unique in order, an invalid name is an error', () => {
  assert.deepEqual(parseNames('a, b,a'), { names: ['a', 'b'], error: null });
  assert.ok(parseNames('a,b c').error);
  assert.deepEqual(parseNames('').names, []);
});

/** In-memory GitHub + virtual clock; `scenario` controls the run, the migrated list and the open records. */
function world({ noRun = false, conclusion = 'success', dispatchStatus = 204, busy = [], migrateAfterRun = true, records = [], jobs = [] } = {}) {
  let t = Date.parse('2026-12-01T10:00:00Z');
  const state = { dispatched: null, migrated: new Set(), runDone: false, log: [] };
  const gh = {
    call: async (method, path) => {
      if (path.includes('status=') && path.includes('/workflows/')) return { workflow_runs: busy };
      if (path.startsWith('/pulls')) return records.map((b, i) => ({ number: 10 + i, head: { ref: b } }));
      if (path.includes('event=workflow_dispatch')) return { workflow_runs: state.dispatched && !noRun ? [{ id: 5, event: 'workflow_dispatch', head_branch: BRANCH, display_title: `x ${NEWFN_RUN_TITLE_TAIL}${state.dispatched.inputs.function}`, created_at: new Date(t).toISOString(), html_url: 'https://x/run/5' }] : [] };
      if (/\/actions\/runs\/5\/jobs/.test(path)) return { jobs };
      if (/\/actions\/runs\/5$/.test(path)) { state.runDone = true; if (migrateAfterRun && conclusion === 'success') NAMES.forEach((n) => state.migrated.add(n)); return { id: 5, status: 'completed', conclusion, html_url: 'https://x/run/5' }; }
      throw new Error(`unexpected ${method} ${path}`);
    },
    raw: async (method, path, body) => { state.dispatched = { path, ...body }; return { status: dispatchStatus }; },
  };
  const opts = { branch: BRANCH, workflow: NEWFN_WORKFLOW, workflows: WORKFLOWS, recordsPrefix: 'records/', readMigrated: async () => new Set(state.migrated), sleepFn: async (ms) => { t += ms; }, now: () => t };
  return { gh, state, opts };
}

test('runBatch: one dispatch of the whole approved list, then the merged records = done', async () => {
  const w = world();
  const res = await runBatch(w.gh, NAMES, APPROVAL, w.opts);
  assert.deepEqual(res.done, NAMES);
  assert.equal(res.stopped, null);
  assert.equal(batchOk(res), true);
  assert.equal(w.state.dispatched.ref, BRANCH);
  assert.deepEqual(w.state.dispatched.inputs, { function: 'fnA,fnB', dry_run: 'false', list_hash: H, request_sha: SHA });
  assert.match(runMessage(res), /^✅ Nasazeno 2 /);
});

test('runBatch: a required option or the approval proof missing = an exception / a stop WITHOUT a dispatch', async () => {
  const w = world();
  await assert.rejects(runBatch(w.gh, NAMES, APPROVAL, { ...w.opts, branch: '' }), /branch/);
  await assert.rejects(runBatch(w.gh, NAMES, APPROVAL, { ...w.opts, workflows: ['other.yml'] }), /workflows/);
  await assert.rejects(runBatch(w.gh, NAMES, APPROVAL, { ...w.opts, readMigrated: null }), /readMigrated/);
  const res = await runBatch(w.gh, NAMES, { h: 'x', sha: SHA }, w.opts);
  assert.ok(res.stopped);
  assert.equal(w.state.dispatched, null);
  assert.deepEqual((await runBatch(w.gh, [], APPROVAL, w.opts)).done, []);
});

test('runBatch: a function already in the list (changed since the approval) or an unreadable list stops before the dispatch', async () => {
  const w = world();
  w.state.migrated.add('fnA');
  const res = await runBatch(w.gh, NAMES, APPROVAL, w.opts);
  assert.match(res.stopped.reason, /fnA/);
  assert.equal(w.state.dispatched, null);
  const w2 = world();
  const r2 = await runBatch(w2.gh, NAMES, APPROVAL, { ...w2.opts, readMigrated: async () => { throw new Error('nope'); } });
  assert.match(r2.stopped.reason, /nejde přečíst/);
  assert.equal(w2.state.dispatched, null);
});

test('runBatch: a busy deploy group or an open records PR stops after the wait, without a dispatch', async () => {
  const busy = world({ busy: [{ id: 1, html_url: 'https://x/busy' }] });
  assert.match((await runBatch(busy.gh, NAMES, APPROVAL, busy.opts)).stopped.reason, /obsazená/);
  assert.equal(busy.state.dispatched, null);
  const rec = world({ records: ['records/x'] });
  assert.match((await runBatch(rec.gh, NAMES, APPROVAL, rec.opts)).stopped.reason, /neslité PR/);
  assert.equal(rec.state.dispatched, null);
});

test('runBatch: not enough time left = unfinished, nothing is started', async () => {
  const w = world();
  const res = await runBatch(w.gh, NAMES, APPROVAL, { ...w.opts, deadline: w.opts.now() + 1000 });
  assert.deepEqual(res.unfinished, NAMES);
  assert.equal(batchOk(res), false);
  assert.equal(w.state.dispatched, null);
  assert.match(runMessage(res), /Nestihnuto/);
});

test('runBatch: a failed dispatch and a failed run are stops; the failed run message has no re-run advice', async () => {
  const bad = world({ dispatchStatus: 422 });
  assert.match((await runBatch(bad.gh, NAMES, APPROVAL, bad.opts)).stopped.reason, /dispatch/);
  const failed = world({ conclusion: 'failure', jobs: [{ name: 'deploy', conclusion: 'failure' }] });
  const res = await runBatch(failed.gh, NAMES, APPROVAL, failed.opts);
  assert.match(res.stopped.reason, /failure \(deploy\)/);
  assert.equal(res.stopped.url, 'https://x/run/5');
  const msg = runMessage(res);
  assert.match(msg, /^🔴/);
  assert.match(msg, /Re-run nejde/);
});

test('runBatch: a run that never appears after the dispatch is a stop', async () => {
  const w = world({ noRun: true });
  const res = await runBatch(w.gh, NAMES, APPROVAL, w.opts);
  assert.match(res.stopped.reason, /neobjevil/);
  assert.ok(w.state.dispatched, 'the dispatch happened');
});

test('runBatch: a successful run whose records never merged is a stop (fail closed)', async () => {
  const w = world({ migrateAfterRun: false });
  const res = await runBatch(w.gh, NAMES, APPROVAL, { ...w.opts, mergeWaitMs: 3 * 60_000 });
  assert.match(res.stopped.reason, /otisky se nesloučily/);
});

test('runMessage: empty result = no message; the link is sanitised', () => {
  assert.equal(runMessage({ done: [], stopped: null, unfinished: [] }), '');
  const m = runMessage({ done: ['a'], stopped: null, unfinished: [] }, { runUrl: 'https://x/run?`rm`' });
  assert.ok(!m.includes('`'));
});

// Upstream tests (release/__tests__/newfn-run.test.mjs) covered by the tests above; the rest is in docs/testy-parita-vynechano.json.
// parity: #1084 simulace: 3 nové funkce → 1 dispatch se seznamem, otiskem a SHA žádosti → 1 běh, všechny nasazené
// parity: #1084 bod 6 + 8: selhání u 2. funkce → hotová jen 1., výsledek není ok (→ error + nová žádost), text bez „spusť znovu“
// parity: #1084: seznam se od schválení změnil (funkce už nasazená) nebo chybí otisk → žádný dispatch
// parity: PR s otisky se po úspěšném běhu nesloučí → stop (není ok)
// parity: recenze #986 bod 5: dispatch jen když do deadline zbývá nejhorší čas dávky, jinak „nestihnuto“ (žádný dispatch, není ok)
// parity: findRunFor: jen běh téže dávky, master, workflow_dispatch, po t0 (cizí ruční běh se nezamění)
// parity: běh se po dispatchi neobjeví → stop
