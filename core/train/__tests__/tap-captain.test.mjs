// Ported from <upstream> scripts/release/__tests__/tap-captain.test.mjs (behaviour tests only; the workflow YAML checks move with templates to T2c2b3).
// SMYČKA-2 (#927): 1 tap = merge — after "Approve" the captain starts from the default branch only when nothing waits in the train group.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { captainAfterTap, captainTapMessage, waitingRuns, trainWorkflows, TRAIN_WORKFLOWS, CAPTAIN_WORKFLOW } from '../tap-captain.mjs';
import { DEFAULT_TRAIN_NAMES } from '../names.mjs';
// Port: no `isQuiet` in core (the quiet flag belongs to the notify adapter, T2f); a quiet message = one starting with ✅.
const isQuiet = (m) => m.startsWith('✅');

const DB = 'main';
const fakeGh = ({ runs = {}, failList = false, dispatchStatus = 204 } = {}) => {
  const calls = [];
  return {
    calls,
    async call(method, path) {
      calls.push({ method, path });
      if (failList) { const e = new Error('boom'); e.status = 502; throw e; }
      const wf = /\/actions\/workflows\/([^/]+)\/runs/.exec(path)?.[1];
      return { workflow_runs: runs[decodeURIComponent(wf)] ?? [] };
    },
    async raw(method, path, body) { calls.push({ method, path, body }); return { status: dispatchStatus, data: null }; },
  };
};
const dispatches = (gh) => gh.calls.filter((c) => c.method === 'POST');
const tap = (gh, extra = {}, opts) => captainAfterTap(gh, { approved: true, defaultBranch: DB, ...extra }, opts);

test('TRAIN_WORKFLOWS = přesně workflowy se skupinou release-train (jinak by dispatch mohl zrušit čekající běh, o kterém nevíme)', () => {
  // Port: the group members are data (`names`), not a scan of .github/workflows; the template files are checked in T2c2b3.
  assert.deepEqual([...TRAIN_WORKFLOWS].sort(), [DEFAULT_TRAIN_NAMES.captainWorkflow, DEFAULT_TRAIN_NAMES.windowWorkflow, DEFAULT_TRAIN_NAMES.shipWorkflows].sort());
  assert.ok(TRAIN_WORKFLOWS.includes(CAPTAIN_WORKFLOW));
  assert.deepEqual(trainWorkflows({ ...DEFAULT_TRAIN_NAMES, captainWorkflow: 'x.yml' }).slice(0, 1), ['x.yml']);
});

test('simulace (c): schváleno, fronta prázdná → dispatch release-captain.yml ref master, source=manual, dry_run=false', async () => {
  const gh = fakeGh({ runs: { [DEFAULT_TRAIN_NAMES.captainWorkflow]: [{ id: 1, status: 'completed' }, { id: 2, status: 'in_progress' }] } });
  const r = await tap(gh);
  assert.equal(r.status, 'dispatched');
  assert.deepEqual(dispatches(gh), [{ method: 'POST', path: `/actions/workflows/${DEFAULT_TRAIN_NAMES.captainWorkflow}/dispatches`, body: { ref: DB, inputs: { source: 'manual', dry_run: 'false' } } }]);
});

test('čekající KAPITÁN ve skupině → nedispatchovat (nový čekající by ho zrušil; schválená PR sloučí on)', async () => {
  const gh = fakeGh({ runs: { [DEFAULT_TRAIN_NAMES.captainWorkflow]: [{ id: 9, status: 'pending' }], [DEFAULT_TRAIN_NAMES.windowWorkflow]: [{ id: 8, status: 'queued' }] } });
  const r = await tap(gh, {}, { sleepFn: async () => {} });
  assert.equal(r.status, 'waiting');
  assert.equal(dispatches(gh).length, 0);
});

test('DLUH-1A (#1083): čeká okno / sloučení workflow → fronta: počkat, až začne, pak dispatch; nikdy dispatch přes čekající běh', async () => {
  for (const [wf, status] of [[DEFAULT_TRAIN_NAMES.windowWorkflow, 'queued'], [DEFAULT_TRAIN_NAMES.shipWorkflows, 'waiting']]) {
    let reads = 0;
    const gh = fakeGh();
    const call = gh.call;
    gh.call = async (m, path) => { reads += 1; const d = await call(m, path); const w = decodeURIComponent(/workflows\/([^/]+)\/runs/.exec(path)[1]); return w === wf ? { workflow_runs: [{ id: 9, status: reads <= 2 * 3 ? status : 'in_progress' }] } : d; };
    let slept = 0;
    const r = await tap(gh, {}, { sleepFn: async (ms) => { slept += ms; assert.equal(dispatches(gh).length, 0, 'během čekání žádný dispatch'); }, pollMs: 30_000 });
    assert.equal(r.status, 'dispatched', wf);
    assert.equal(slept, 60_000);
    assert.equal(dispatches(gh).length, 1);
    const stuck = fakeGh({ runs: { [wf]: [{ id: 9, status }] } });
    const f = await tap(stuck, {}, { sleepFn: async () => {}, maxWaitMs: 90_000, pollMs: 30_000 });
    assert.equal(f.status, 'failed');
    assert.match(f.reason, /neuvolnila/);
    assert.equal(dispatches(stuck).length, 0);
  }
});

test('nic neschváleno nebo chyba výpisu → žádný dispatch (fail closed); chyba dispatche = failed', async () => {
  for (const approved of [false, undefined, 'true']) {
    const gh = fakeGh();
    assert.equal((await tap(gh, { approved })).status, 'skipped', String(approved));
    assert.equal(gh.calls.length, 0);
  }
  const broken = fakeGh({ failList: true });
  const r = await tap(broken);
  assert.equal(r.status, 'failed');
  assert.match(r.reason, /HTTP 502/);
  assert.equal(dispatches(broken).length, 0);
  assert.equal((await tap(fakeGh({ dispatchStatus: 422 }))).status, 'failed');
  // Port: a missing default branch is never guessed.
  const noBranch = fakeGh();
  assert.equal((await captainAfterTap(noBranch, { approved: true })).status, 'failed');
  assert.equal(noBranch.calls.length, 0);
});

test('waitingRuns + zprávy: waiting tichá ✅, failed 🟡, dispatched / skipped bez zprávy', () => {
  assert.deepEqual(waitingRuns({ a: [{ id: 1, status: 'queued' }, { id: 2, status: 'completed' }], b: null }), [{ workflow: 'a', id: 1 }]);
  assert.equal(isQuiet(captainTapMessage({ status: 'waiting', reason: 'x' })), true);
  assert.equal(isQuiet(captainTapMessage({ status: 'failed', reason: 'x' })), false);
  assert.equal(captainTapMessage({ status: 'dispatched', reason: '' }), '');
  assert.equal(captainTapMessage({ status: 'skipped', reason: '' }), '');
});
