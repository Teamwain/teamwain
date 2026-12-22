// Wide-rights deploy steps (T2g4a2): lib/admin-steps.mjs - the plan comes from a real `planDeploy` over the synthetic project (steps-fixture.mjs, account
// svc-admin = wide rights). Key test: the steps = the steps of the local deploy narrowed to the wide-rights functions; only the way of starting changes.
// Ported from the upstream admin-steps / admin-check-only tests; the workflow-YAML parts (input trim, guard job) belong to T2g4b. No process, no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planDeploy } from '../lib/plan.mjs';
import { buildLocalSteps, MAX_BATCH, DEFAULT_SCRIPTS } from '../lib/local-steps.mjs';
import {
  adminFunctionSet, parseFunctionsInput, filterPlanToAdmin, buildAdminSteps, stepCommands, runAdminSteps, renderAdminSteps, checkAdminFunctionsInput,
} from '../lib/admin-steps.mjs';
import { REGISTRY as BASE, MAP as BASE_MAP } from './steps-fixture.mjs';

const PROJECT = 'acme-demo';
// A wide-rights function set with a critical one and scheduled ones; more than one batch of them.
const adminExtra = Array.from({ length: 12 }, (_, i) => ({ name: `adminTask${String(i).padStart(2, '0')}`, codebase: 'default', class: 'normal', trigger: 'callable', secrets: [] }));
const registry = { functions: [...BASE.functions, ...adminExtra] };
const map = { ...BASE_MAP, functions: { ...BASE_MAP.functions, ...Object.fromEntries(adminExtra.map((f) => [f.name, { current: 'svc-admin', target: 'svc-admin', wave: 'w2' }])) } };
const ADMIN = adminFunctionSet(map);
const regOf = new Map(registry.functions.map((f) => [f.name, f]));
const adminNames = [...ADMIN].filter((n) => regOf.has(n)).sort();
const nonAdmin = registry.functions.filter((f) => !ADMIN.has(f.name) && f.class === 'normal' && f.trigger === 'callable' && f.codebase === 'default').map((f) => f.name).sort().slice(0, 15);
const buildMigrated = new Set(registry.functions.filter((f) => !ADMIN.has(f.name)).map((f) => f.name));
const scheduler = { module: 'pipeline', known: ['adminJob'] };

function makePlan(changed) {
  const current = {}; const baseline = {};
  for (const n of changed) { current[n] = 'new-hash'; baseline[n] = 'old-hash'; }
  for (const f of registry.functions) if (!(f.name in current)) { current[f.name] = 'same'; baseline[f.name] = 'same'; }
  const cb = Object.fromEntries(registry.functions.map((f) => [f.name, f.codebase]));
  return planDeploy({ current, baseline, registry, currentCodebase: cb, baselineCodebase: cb });
}
const PLAN = makePlan([...adminNames, ...nonAdmin]);
const build = (functions, plan = PLAN) => buildAdminSteps({ plan, registry, map, buildMigrated, functions, project: PROJECT, scheduler });

test('fixture: the wide-rights account has functions, some critical and some scheduled (otherwise the tests guard nothing)', () => {
  assert.ok(adminNames.length >= 14);
  assert.ok(adminNames.some((n) => regOf.get(n).class === 'critical'));
  assert.ok(adminNames.some((n) => regOf.get(n).trigger === 'schedule'));
  assert.ok(nonAdmin.length >= 10);
  for (const n of adminNames) assert.equal(map.accounts[map.functions[n].target].wideRights, true);
});

test('parseFunctionsInput: changed, a list, and a refusal of anything else', () => {
  assert.deepEqual(parseFunctionsInput('changed'), { mode: 'changed' });
  assert.deepEqual(parseFunctionsInput('a,b,a'), { mode: 'list', names: ['a', 'b'] });
  for (const bad of ['', ' ', 'a;rm -rf /', 'a, b', '$(x)', 'a,,b', 'functions:default:a', 'a b']) assert.ok(parseFunctionsInput(bad).error, bad);
});

test('changed = only the wide-rights functions of the plan; the other changed ones (the window) drop out', () => {
  const r = build('changed');
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.selected, adminNames);
  const names = r.steps.flatMap((s) => s.names);
  assert.deepEqual([...names].sort(), adminNames);
  for (const n of nonAdmin) assert.ok(!names.includes(n), `${n} (outside the wide-rights account) must not be deployed`);
});

test('a list: a function outside the account, an unknown one and an UNCHANGED one = an error and no steps', () => {
  for (const [input, re] of [[`${adminNames[0]},${nonAdmin[0]}`, /not a wide-rights function/], ['unknownFnXyz', /not a wide-rights function/]]) {
    const r = build(input);
    assert.equal(r.steps.length, 0);
    assert.match(r.errors.join('\n'), re);
  }
  const r = build(adminNames[0], makePlan(nonAdmin));
  assert.equal(r.steps.length, 0);
  assert.match(r.errors.join('\n'), /only NEW\/MOVED\/CHANGED are deployed/);
  assert.match(build(`${adminNames[0]}`, { ...PLAN, rows: PLAN.rows.filter((x) => x.name !== adminNames[0]), steps: [] }).errors.join(), /neither in the code nor in the plan/);
});

test('a plan error (frozen, registry != code) = STOP also for wide-rights functions', () => {
  const r = build('changed', { ...PLAN, errors: ['frozen: change'] });
  assert.equal(r.steps.length, 0);
  assert.deepEqual(r.errors, ['frozen: change']);
  assert.match(build('changed', { ...PLAN, exitCode: 1 }).errors[0], /the plan ended with exit 1/);
});

test('FIDELITY: the steps = the steps of the local deploy over the same (narrowed) plan - order, batches, critical, state, scheduler check', () => {
  const f = filterPlanToAdmin({ plan: PLAN, map, input: parseFunctionsInput('changed') });
  const local = buildLocalSteps({ plan: f.plan, registry, map, buildMigrated, hosting: 'none', project: PROJECT, scheduler });
  const localDeploy = local.steps.filter((s) => s.kind.startsWith('deploy-'));
  const r = build('changed');
  assert.equal(r.steps.length, localDeploy.length);
  const line = (x) => `${x.cmd} ${x.args.join(' ')}`;
  r.steps.forEach((s, i) => {
    const l = localDeploy[i];
    assert.deepEqual([s.kind, s.codebase, s.names, s.stateId, s.guarded], [l.kind, l.codebase, l.names, l.stateId, l.guarded ?? []]);
    const c = stepCommands(s, { project: PROJECT });
    assert.deepEqual(c.pre.map(line), l.pre, 'snapshot of revisions and of the scheduler unchanged');
    assert.deepEqual(c.post.map(line), l.post, 'scheduler check after the deploy unchanged');
    const smoke = local.steps.find((x) => x.kind === 'smoke' && x.stateId === s.stateId);
    assert.equal(line(c.smoke), `${smoke.commands[0]} --no-http`, 'the same smoke --since, only without HTTP');
    const ps = l.commands[0];
    assert.equal(c.deploy.args[c.deploy.args.indexOf('--only') + 1], /--only "([^"]+)"/.exec(ps)[1]);
    assert.equal(c.deploy.args[c.deploy.args.indexOf('--project') + 1], PROJECT);
    assert.equal(c.deploy.env.FUNCTIONS_DISCOVERY_TIMEOUT, /=(\d+);/.exec(ps)[1]);
  });
  // nothing of the local deploy is silently dropped: the only extra kinds are the fingerprints (a records job) and the SSR build (the job does it always)
  assert.deepEqual([...new Set(local.steps.filter((s) => !s.kind.startsWith('deploy-') && s.kind !== 'smoke').map((s) => s.kind))].sort().filter((k) => !['record', 'record-dry', 'build'].includes(k)), []);
});

test('critical one by one, batches <= 10, scheduled functions have the scheduler check', () => {
  const r = build('changed');
  for (const s of r.steps) {
    if (s.kind === 'deploy-critical') assert.equal(s.names.length, 1);
    assert.ok(s.names.length <= MAX_BATCH);
  }
  for (const n of adminNames.filter((x) => regOf.get(x).trigger === 'schedule')) assert.ok(r.guarded.includes(n), `${n} without the scheduler check`);
});

test('deploy argv: --non-interactive, --config without predeploy, a named --only, never --force or a shell; the project is required', () => {
  for (const s of build('changed').steps) {
    const d = stepCommands(s, { project: PROJECT }).deploy;
    assert.equal(d.cmd, 'firebase');
    assert.ok(d.args.includes('--non-interactive') && !d.args.includes('--force'));
    assert.equal(d.args[d.args.indexOf('--config') + 1], `firebase.deploy.${s.codebase}.json`);
    for (const part of d.args[d.args.indexOf('--only') + 1].split(',')) assert.match(part, /^functions:[a-z]+:[A-Za-z0-9_]+$/);
    assert.ok(!d.args.some((a) => /[;$`|&]/.test(a)), 'no shell metacharacters');
  }
  assert.throws(() => stepCommands(build('changed').steps[0], {}), /project id is required/);
  assert.match(build('changed').steps[0].title, /./);
  assert.equal(stepCommands(build('changed').steps[0], { project: PROJECT }).pre[0].args[0], DEFAULT_SCRIPTS.smoke);
});

test('render (dry run) prints every step and command', () => {
  const r = build('changed');
  const t = renderAdminSteps(r, { project: PROJECT });
  assert.match(t, new RegExp(`${adminNames.length} functions selected`));
  for (const s of r.steps) assert.ok(t.includes(`--since ${s.stateId}`));
});

test('checkAdminFunctionsInput (before the approval): changed / an admin function = fine; others are named errors', () => {
  const check = (raw, reg = registry) => checkAdminFunctionsInput(raw, { map, registry: reg });
  assert.deepEqual(check('changed'), []);
  assert.deepEqual(check(adminNames[0]), []);
  const e = check(nonAdmin[0]);
  assert.equal(e.length, 1);
  assert.equal(e[0], `${nonAdmin[0]}: not a wide-rights function (an account without wideRights) - this workflow does not deploy it, it belongs to the window`);
  assert.equal(check('neverHeardOfIt').length, 1);
  assert.deepEqual(checkAdminFunctionsInput(adminNames[0], { map, registry: { functions: [] }, registryFile: 'deploy/registry.json' }), [`${adminNames[0]}: not in deploy/registry.json`]);
  assert.equal(check('a b').length, 1);
  assert.equal(check('').length, 1);
  assert.equal(check(`${nonAdmin[0]},${nonAdmin[0]}`).length, 1, 'a duplicate = one check');
});

// ── runAdminSteps (the behaviour of the local --run) ──
const S = (n, names, guarded = []) => ({ n, kind: 'deploy-batch', codebase: 'default', names, stateId: `d${n * 2 - 1}`, guarded, title: `step ${n}` });
function harness(failOn = () => null, verdict = {}) {
  const calls = []; const state = {};
  const runCmd = (x) => { const l = `${x.cmd} ${x.args.join(' ')}`; calls.push(l); return failOn(l); };
  return { calls, state, deps: { runCmd, updateState: (id, p) => { state[id] = { ...state[id], ...p }; }, readState: (id) => ({ state: { ...state[id], verdict: verdict[id] } }), project: PROJECT } };
}

test('run: success -> all steps, deployed only the confirmed, rc 0 in the state', () => {
  const h = harness();
  const r = runAdminSteps([S(1, ['a', 'b'], ['b']), S(2, ['c'])], h.deps);
  assert.equal(r.ok, true);
  assert.deepEqual(r.deployed, { default: ['a', 'b', 'c'] });
  assert.equal(h.state.d1.deployRc, 0);
  assert.ok(h.calls.some((c) => c.includes('scheduler-check.mjs --snapshot d1 --only b')));
  assert.ok(h.calls.some((c) => c.includes('scheduler-check.mjs --verify d1')));
});

test('run: a preparation error (snapshot) -> the deploy does NOT start', () => {
  const h = harness((l) => (l.includes('--snapshot') ? { msg: 'exit 1', rc: 1 } : null));
  const r = runAdminSteps([S(1, ['a'])], h.deps);
  assert.equal(r.ok, false);
  assert.ok(!h.calls.some((c) => c.startsWith('firebase')));
  assert.deepEqual(r.deployed, {});
});

test('run: a deploy error -> rc recorded, the scheduler check STILL runs, no smoke, nothing for the records, no next step', () => {
  const h = harness((l) => (l.startsWith('firebase') ? { msg: 'exit 2', rc: 2 } : null));
  const r = runAdminSteps([S(1, ['a'], ['a']), S(2, ['c'])], h.deps);
  assert.equal(r.ok, false);
  assert.equal(h.state.d1.deployRc, 2);
  assert.ok(h.calls.some((c) => c.includes('--verify d1')));
  assert.ok(!h.calls.some((c) => c.includes('--since')) && !h.calls.some((c) => c.includes('--only c')));
  assert.deepEqual(r.deployed, {});
});

test('run: a scheduler change after the deploy (verify red) -> STOP without smoke and without records', () => {
  const h = harness((l) => (l.includes('--verify') ? { msg: 'exit 1', rc: 1 } : null));
  const r = runAdminSteps([S(1, ['a'], ['a'])], h.deps);
  assert.equal(r.ok, false);
  assert.match(r.failed.reason, /scheduler check/);
  assert.deepEqual(r.deployed, {});
});

test('run: a red smoke -> only okNames of the verdict for the records, STOP', () => {
  const h = harness((l) => (l.includes('--since d1') ? { msg: 'exit 1', rc: 1 } : null), { d1: { okNames: ['a'] } });
  const r = runAdminSteps([S(1, ['a', 'b']), S(2, ['c'])], h.deps);
  assert.equal(r.ok, false);
  assert.deepEqual(r.deployed, { default: ['a'] });
  assert.ok(!h.calls.some((c) => c.includes('--only c')));
});
