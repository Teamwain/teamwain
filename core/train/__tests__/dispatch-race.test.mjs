// T287 (#1652): the window and the hotfix pressed at the same moment - both see an empty deploy group, both dispatch. The last one to dispatch must say so. No network: GitHub is a small fake with one shared list of runs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fireDeploy } from '#core/train/dispatch-deploy.mjs';
import { FIXTURE_PROJECT } from '#core/fixtures/project.mjs';
import { main as windowRun } from '#core/train/cli/window-run.mjs';
import { main as hotfixRun } from '#core/train/cli/hotfix-run.mjs';
import { project, scripted, jobEnv, quiet } from './cli-helpers.mjs';

const BASE = JSON.parse(readFileSync(join(FIXTURE_PROJECT, 'deploy', 'release-train.json'), 'utf8'));
const cfg = { ...BASE, hosting: [{ id: 'web', workflow: 'hosting.yml' }] };
const WF = ['on:', '  workflow_dispatch:', '    inputs:', ...['codebase', 'only', 'dry_run', 'include_critical', 'mode', 'origin', 'context'].map((i) => `      ${i}:`), 'permissions: {}'].join('\n');
const T0 = Date.parse('2026-12-29T12:00:00Z');
const url = (id) => `https://github.com/acme/demo/actions/runs/${id}`;
const runOf = (id, o = {}) => ({ id, event: 'workflow_dispatch', head_branch: 'main', status: 'in_progress', created_at: new Date(T0).toISOString(), html_url: url(id), ...o });

/** GitHub with a clock: `runs` = [{ ...run, visibleAt }] of the deploy workflow; a dispatch adds a waiting one that the listing shows after `delayMs`. */
function world({ runs = [], delayMs = 0, onDispatch = () => {}, failRecheck = false } = {}) {
  let t = T0; let id = 100;
  const seen = () => runs.filter((r) => (r.visibleAt ?? 0) <= t);
  const gh = {
    async call(_m, path) {
      if (!path.includes(`/${cfg.deploy.workflow}/`)) return { workflow_runs: [] };
      const st = /[?&]status=([a-z_]+)/.exec(path)?.[1];
      if (failRecheck && !st && !path.includes('created=')) throw Object.assign(new Error('boom'), { status: 502 });
      return { workflow_runs: seen().filter((r) => !st || r.status === st) };
    },
    async raw() { runs.push(runOf(id += 1, { status: 'pending', created_at: new Date(t).toISOString(), visibleAt: t + delayMs })); onDispatch(runs); return { status: 204 }; },
  };
  const opts = { defaultBranch: 'main', now: () => t, sleepFn: async (ms) => { t += ms; }, log: () => {} };
  return { runs, gh, fire: () => fireDeploy(gh, cfg, { only: 'a' }, opts) };
}

test('alone in the group: nothing to say', async () => {
  const r = await world().fire();
  assert.equal(r.status, 'dispatched'); assert.deepEqual([r.crowd, r.lost], [[], []]);
});

test('the other deployment slipped in between the reading and the dispatch: the last one sees both', async () => {
  const w = world({ onDispatch: (runs) => runs.unshift(runOf(50)) });
  const r = await w.fire();
  assert.equal(r.status, 'dispatched'); assert.deepEqual(r.crowd.map((x) => x.id), [50, 101]);
});

test('our own run shows up late and the run of the other one is taken for it: still both are seen', async () => {
  const w = world({ delayMs: 8_000, onDispatch: (runs) => runs.unshift(runOf(50)) });
  const r = await w.fire();
  assert.equal(r.run.id, 50, 'the pairing cannot tell them apart'); assert.deepEqual(r.crowd.map((x) => x.id), [50, 101]);
});

test('a deployment that was cancelled in the queue meanwhile is reported; an older cancelled run is not', async () => {
  const old = runOf(1, { status: 'completed', conclusion: 'cancelled', created_at: new Date(T0 - 3_600_000).toISOString() });
  const w = world({ runs: [old], onDispatch: (runs) => Object.assign(runs.at(-1), { status: 'completed', conclusion: 'cancelled' }) });
  assert.deepEqual((await w.fire()).lost.map((x) => x.id), [101]);
});

test('a cancelled run counts only from the default branch, from a dispatch and from the deploy workflow', async () => {
  const gone = { status: 'completed', conclusion: 'cancelled' };
  const w = world({ onDispatch: (runs) => runs.push(runOf(60, { ...gone, head_branch: 'try' }), runOf(61, { ...gone, event: 'push' })) });
  const r = await w.fire(); assert.deepEqual([r.lost, r.sure], [[], false]);
});

test('somebody else\'s cancelled deployment is not said to be ours while anything still runs or waits', async () => {
  const gone = { status: 'completed', conclusion: 'cancelled' };
  const busyOne = await world({ onDispatch: (runs) => { runs.splice(0, runs.length, runOf(50, gone), runOf(51, { event: 'schedule' })); } }).fire();
  assert.deepEqual([busyOne.lost.map((x) => x.id), busyOne.sure], [[50], false]);
  assert.equal((await world({ onDispatch: (runs) => { runs.splice(0, runs.length, runOf(50, gone)); } }).fire()).sure, true);
});

test('our own run that shows up after the cancelled one of somebody else is not said to be cancelled', async () => {
  const w = world({ delayMs: 30_000, onDispatch: (runs) => { runs.unshift(runOf(50, { status: 'completed', conclusion: 'cancelled' })); } });
  const r = await w.fire(); assert.deepEqual([r.lost.map((x) => x.id), r.sure], [[50], false]);
});

test('the check that fails does not turn a started deployment into an error', async () => {
  const r = await world({ failRecheck: true }).fire();
  assert.equal(r.status, 'dispatched'); assert.deepEqual([r.crowd, r.lost], [[], []]);
});

async function cli(main, env, after) {
  const p = project(); const j = jobEnv(env); const sent = [];
  let fired = false; let t = Date.now();
  const at = () => new Date(t).toISOString();
  const s = scripted([
    ['GET', /^\/actions\/workflows\/[\w.-]+\/runs$/, (m, b, u) => ({ workflow_runs: fired && !u.searchParams.has('status') && !u.pathname.includes('hosting') ? after(at()) : [] })],
    ['GET', /^\/pulls$/, []],
    ['POST', /\/dispatches$/, () => { fired = true; return { status: 204, data: null }; }],
  ]);
  try {
    const deps = { root: p.dir, readRef: p.readRef, makeGh: s.makeGh, readWorkflow: async () => WF, fireOpts: { now: () => t, sleepFn: async (ms) => { t += ms; } }, notify: { send: async (m) => { sent.push(m.text); return { sent: true }; }, redact: (x) => x } };
    const { result: code } = await quiet(() => main({ argv: [], env: j.env, deps }));
    return { code, sent };
  } finally { j.cleanup(); p.cleanup(); }
}
const HOTFIX = { ONLY: 'fnA', REASON: 'production is broken', DRY_RUN: 'false' };

for (const [name, main, env, head] of [['window', windowRun, { WINDOW: 'noon', SOURCE: 'timer' }, 'Okno 12:00'], ['hotfix', hotfixRun, HOTFIX, 'Hotfix']]) {
  test(`${name}: a person reads that two deployments met, or that one was cancelled; a lone one stays silent`, async () => {
    const lone = await cli(main, env, (created_at) => [runOf(9, { created_at })]);
    assert.deepEqual([lone.code, lone.sent], [0, []]);
    const met = await cli(main, env, (created_at) => [runOf(9, { created_at, status: 'pending' }), runOf(8, { created_at })]);
    assert.equal(met.code, 0); assert.equal(met.sent.length, 1);
    assert.match(met.sent[0], new RegExp(`🟡 ${head}.*sešlo víc nasazení.*→ než všechna doběhnou, nic dalšího nenasazujte`)); assert.ok(met.sent[0].includes(url(8)) && met.sent[0].includes(url(9)));
    const other = await cli(main, env, (created_at) => [runOf(9, { created_at, status: 'pending' }), runOf(8, { created_at, status: 'completed', conclusion: 'cancelled' })]);
    assert.equal(other.code, 0, 'ours may be the one that waits: no error'); assert.equal(other.sent.length, 1);
    assert.match(other.sent[0], new RegExp(`🟠 ${head}.*jedno z nasazení.*zrušeno.*→ otevřete odkaz a spusťte znovu jen to zrušené`)); assert.ok(other.sent[0].includes(`Zrušené nasazení: ${url(8)}`));
    const lost = await cli(main, env, (created_at) => [runOf(9, { created_at, status: 'completed', conclusion: 'cancelled' })]);
    assert.equal(lost.code, 1); assert.equal(lost.sent.length, 1);
    assert.match(lost.sent[0], new RegExp(`🔴 ${head}.*zrušeno.*→ spusťte ho znovu`)); assert.ok(lost.sent[0].includes(url(9)));
  });
}
