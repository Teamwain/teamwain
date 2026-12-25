// Local deploy steps (T2g4a2): lib/local-steps.mjs over a synthetic registry, map and a real `planDeploy` plan. Ported from the upstream
// local-deploy test; the real PM registry is replaced by steps-fixture.mjs (accounts svc-web / svc-admin / svc-copy). No process, no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planDeploy } from '../lib/plan.mjs';
import { buildLocalSteps, schedulerCheckSet, recordCommandsFor, renderPrint, MAX_BATCH, DEFAULT_SCRIPTS } from '../lib/local-steps.mjs';
import { REGISTRY as BASE, MAP as BASE_MAP } from './steps-fixture.mjs';

const PROJECT = 'acme-demo';
const SSR = 'ssrPage';
const registry = { functions: [...BASE.functions, { name: SSR, codebase: 'default', class: 'critical', trigger: 'http', secrets: [], extraInputs: ['site/src'] }] };
const map = { ...BASE_MAP, functions: { ...BASE_MAP.functions, [SSR]: { current: 'svc-web', target: 'svc-web', wave: 'w1' } } };
const buildMigrated = new Set(registry.functions.map((f) => f.name));
const scheduler = { module: 'pipeline', known: ['adminJob'] };
const serverBundle = { webPrefix: 'site/', commands: [['npm', ['--prefix', 'site', 'run', 'build']], ['npm', ['--prefix', 'site', 'run', 'copy']]] };
const inPipeline = { ...registry, functions: registry.functions.map((f) => (f.name === 'adminJob' ? { ...f, module: 'pipeline' } : f)) };

const web = (n) => Array.from({ length: n }, (_, i) => `web${String(i).padStart(2, '0')}`);
const changed = [...web(12), 'crit0', 'crit1', SSR, 'adminJob', 'nightly'];

function makePlan(names = changed, reg = registry) {
  const current = {}; const baseline = {};
  for (const n of names) { current[n] = 'new-hash'; baseline[n] = 'old-hash'; }
  for (const f of reg.functions) if (!(f.name in current)) { current[f.name] = 'same'; baseline[f.name] = 'same'; }
  const cb = Object.fromEntries(reg.functions.map((f) => [f.name, f.codebase]));
  return planDeploy({ current, baseline, registry: reg, currentCodebase: cb, baselineCodebase: cb });
}
const run = (over = {}) => buildLocalSteps({ plan: makePlan(), registry: inPipeline, map, buildMigrated, project: PROJECT, hostingSites: { admin: 'acme-admin', web: 'acme-web' }, scheduler, serverBundle, ...over });

test('fixture is meaningful (otherwise the tests guard nothing)', () => {
  const r = run();
  assert.deepEqual(r.errors, []);
  assert.ok(r.deployCount > 3);
});

test('order: SSR bundle -> critical one by one (a smoke after each) -> batches <= 10', () => {
  const r = run();
  assert.equal(r.steps[0].kind, 'build');
  assert.deepEqual(r.steps[0].commands, ['npm --prefix site run build', 'npm --prefix site run copy']);
  assert.equal(run({ serverBundle: null }).steps[0].kind === 'build', false, 'no bundle configured = no build step');
  const deploys = r.steps.filter((s) => s.kind.startsWith('deploy-'));
  assert.ok(deploys.map((s) => s.kind).lastIndexOf('deploy-critical') < deploys.findIndex((s) => s.kind === 'deploy-batch'), 'critical before batches');
  const crit = deploys.filter((s) => s.kind === 'deploy-critical');
  assert.deepEqual(crit.flatMap((s) => s.names).sort(), ['crit0', 'crit1', SSR].sort());
  for (const s of crit) assert.equal(s.names.length, 1);
  r.steps.forEach((s, i) => {
    if (!s.kind.startsWith('deploy-')) return;
    assert.equal(r.steps[i + 1].kind, 'smoke');
    assert.equal(r.steps[i + 1].commands[0], `node ${DEFAULT_SCRIPTS.smoke} --since ${s.stateId} --only ${s.names.join(',')}`);
    assert.equal(r.steps[i + 1].stateId, s.stateId, 'the smoke reads the state of the same step');
  });
  for (const s of deploys) assert.ok(s.names.length <= MAX_BATCH);
  assert.ok(deploys.filter((s) => s.kind === 'deploy-batch').length >= 2, 'more than 10 functions give more batches');
  assert.deepEqual(r.steps.map((s) => s.n), r.steps.map((_, i) => i + 1));
});

test('scheduler check: snapshot BEFORE the deploy, rc and verify AFTER; only scheduled functions + the pinned list', () => {
  const r = run();
  const deploys = r.steps.filter((s) => s.kind.startsWith('deploy-'));
  for (const s of deploys) {
    assert.match(s.stateId, /^d\d+$/);
    assert.equal(s.pre[0], `node ${DEFAULT_SCRIPTS.smoke} --snapshot ${s.stateId} --only ${s.names.join(',')}`);
    assert.equal(s.markRc, `node ${DEFAULT_SCRIPTS.smoke} --mark-rc ${s.stateId} --rc $LASTEXITCODE`);
    if (s.guarded.length) {
      assert.equal(s.pre[1], `node ${DEFAULT_SCRIPTS.schedulerCheck} --snapshot ${s.stateId} --only ${s.guarded.join(',')}`);
      assert.deepEqual(s.post, [`node ${DEFAULT_SCRIPTS.schedulerCheck} --verify ${s.stateId}`]);
    } else { assert.equal(s.pre.length, 1); assert.deepEqual(s.post, []); }
  }
  assert.equal(new Set(deploys.map((s) => s.stateId)).size, deploys.length, 'unique state ids');
  assert.deepEqual(r.guarded, ['adminJob', 'nightly']);
  assert.match(r.warnings[0], /needs the scheduler check \(2\)/);
  const text = renderPrint(r);
  assert.match(text, /# 0 preflight[^\n]*\nnode adapters\/deploy-firebase\/bin\/preflight\.mjs/);
  const g = deploys.find((s) => s.guarded.length);
  const at = (needle) => text.indexOf(needle);
  assert.ok(at(g.pre[0]) < at(g.pre[1]) && at(g.pre[1]) < at(g.commands[0]) && at(g.commands[0]) < at(g.markRc) && at(g.markRc) < at(g.post[0]));
});

test('schedulerCheckSet: module-derived wide-rights functions + pinned list + every schedule trigger; no module = no derived part', () => {
  const n = schedulerCheckSet({ map, registry: inPipeline, module: 'pipeline', known: ['adminJob'] });
  assert.deepEqual(n.derived, ['adminJob']);
  assert.deepEqual(n.drift, { onlyDerived: [], onlyKnown: [] });
  assert.ok(n.names.has('nightly') && n.names.has('adminJob') && !n.names.has('adminApi'));
  const drift = schedulerCheckSet({ map, registry: inPipeline, module: 'pipeline', known: ['ghost'] });
  assert.deepEqual(drift.drift, { onlyDerived: ['adminJob'], onlyKnown: ['ghost'] });
  const none = schedulerCheckSet({ map, registry: inPipeline });
  assert.deepEqual(none.derived, []);
  assert.ok(none.names.has('nightly'));
  assert.equal(none.names.has('adminJob'), inPipeline.functions.find((f) => f.name === 'adminJob').trigger === 'schedule');
});

test('record: per codebase, only what was deployed, a dry run before the real one, --only matches the steps', () => {
  const r = run();
  const deployed = r.steps.filter((s) => s.kind.startsWith('deploy-') && s.codebase === 'default').flatMap((s) => s.names);
  const idxDry = r.steps.findIndex((s) => s.kind === 'record-dry');
  const idxReal = r.steps.findIndex((s) => s.kind === 'record');
  assert.ok(idxDry >= 0 && idxReal === idxDry + 1);
  assert.deepEqual(r.records.find((x) => x.codebase === 'default').names, deployed);
  assert.equal(r.steps[idxReal].commands[0], `node ${DEFAULT_SCRIPTS.record} --codebase=default --only ${deployed.join(',')}`);
  assert.equal(r.steps[idxDry].commands[0], `${r.steps[idxReal].commands[0]} --dry-run`);
  assert.ok(idxDry > Math.max(...r.steps.map((s, i) => (s.kind.startsWith('deploy-') ? i : -1))));
});

test('hosting: from the configured sites; none / a key / all; an unknown value is an error; no sites = no hosting steps', () => {
  const tail = (r) => r.steps.filter((s) => s.kind === 'hosting').map((s) => s.commands[0]);
  assert.deepEqual(tail(run()), [`firebase deploy --project ${PROJECT} --only hosting:acme-admin`, `firebase deploy --project ${PROJECT} --only hosting:acme-web`]);
  assert.equal(run().steps.at(-1).kind, 'hosting');
  assert.deepEqual(tail(run({ hosting: 'none' })), []);
  assert.deepEqual(tail(run({ hosting: 'admin' })), [`firebase deploy --project ${PROJECT} --only hosting:acme-admin`]);
  assert.match(run({ hosting: 'x' }).errors[0], /hosting: unknown value 'x'/);
  assert.deepEqual(tail(run({ hostingSites: {} })), []);
});

test('the deploy command is the named form functions:<cb>:<fn> with quotes and the discovery timeout; the project is required', () => {
  const first = run().steps.find((s) => s.kind === 'deploy-critical');
  assert.equal(first.commands[0], `$env:FUNCTIONS_DISCOVERY_TIMEOUT=300; firebase deploy --project ${PROJECT} --only "functions:default:${first.names[0]}"`);
  assert.match(run({ project: undefined }).errors.join(), /project id is required/);
});

test('STOP: a plan error, an unreadable build-account list, a missing class / account in the registry', () => {
  const bad = { ...makePlan(), errors: ['change in frozen (1): x'], exitCode: 1 };
  assert.match(buildLocalSteps({ plan: bad, registry, map, buildMigrated, project: PROJECT }).errors[0], /frozen/);
  assert.equal(buildLocalSteps({ plan: bad, registry, map, buildMigrated, project: PROJECT }).steps.length, 0);
  assert.match(run({ buildMigrated: null }).errors.join(), /build-account list cannot be read/);
  const noClass = { ...registry, functions: registry.functions.map((f) => (f.name === 'crit0' ? { ...f, class: undefined } : f)) };
  assert.match(run({ registry: noClass }).errors.join(), /critical \/ callable cannot be told reliably/);
  assert.match(run({ map: { ...map, functions: { ...map.functions, web01: undefined } } }).errors.join(), /missing in the runtime-account map/);
});

test('the build-account migration needs scripts.buildSa; a wide-rights function is never migrated', () => {
  const partial = new Set(buildMigrated); partial.delete('web03');
  assert.match(run({ buildMigrated: partial }).errors.join(), /scripts\.buildSa is not set/);
  const ok = run({ buildMigrated: partial, scripts: { buildSa: 'migrate-build-sa' } });
  assert.deepEqual(ok.errors, []);
  const mig = ok.steps.filter((s) => s.kind === 'migrate');
  assert.equal(mig.length, 1);
  assert.deepEqual(mig[0].names, ['web03']);
  assert.equal(mig[0].commands[0], 'migrate-build-sa -Migrate -Only "web03"');
  assert.ok(ok.steps.some((s) => s.kind === 'manual' && s.manual));
  const adminOut = new Set(buildMigrated); adminOut.delete('adminApi');
  assert.equal(run({ buildMigrated: adminOut, plan: makePlan(['adminApi']), scripts: {} }).steps.some((s) => s.kind === 'migrate'), false);
});

test('a big deploy: a warning and an estimate; an empty plan prints nothing', () => {
  const r = run();
  assert.equal(r.estimateMinutes, Math.round(r.deployCount * 2.5 + 8));
  const none = makePlan([]);
  const empty = buildLocalSteps({ plan: none, registry, map, buildMigrated, project: PROJECT, hosting: 'none' });
  assert.deepEqual([empty.errors, empty.steps, empty.records], [[], [], []]);
});

test('renderPrint and recordCommandsFor', () => {
  const text = renderPrint(run());
  assert.match(text, /^Local deploy - \d+ steps/);
  assert.match(text, /\n# 1\/\d+ SSR bundle of the web for /);
  assert.match(text, /Answer the CLI prompt about deleting functions NO\. Never --force\./);
  assert.deepEqual(recordCommandsFor({ default: ['a', 'b'], mail: [], tech: ['c'] }), [
    `node ${DEFAULT_SCRIPTS.record} --codebase=default --only a,b`, `node ${DEFAULT_SCRIPTS.record} --codebase=tech --only c`]);
  assert.deepEqual(recordCommandsFor({}), []);
  assert.deepEqual(recordCommandsFor({ x: ['a'] }, { record: 'my/record.mjs' }), ['node my/record.mjs --codebase=x --only a']);
});
