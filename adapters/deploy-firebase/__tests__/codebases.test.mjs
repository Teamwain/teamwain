// A codebase as a dimension of the deploy tools (C4c-1 upstream, T2g4a2): lib/codebases.mjs and lib/context.mjs over a SYNTHETIC repo in tmp
// (on purpose: a test over real files could be "fixed" by a cleanup and stop proving that the check sees the error). The tarball test of the upstream
// (vendor-core) is not part of this step. No network, no build process: the endpoint loader of context.mjs is a fake.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { listCodebases, scanAll, exportOwners, fingerprintInputs } from '../lib/codebases.mjs';
import { loadAndFingerprint, fingerprintPath, readBaseline } from '../lib/context.mjs';
import { checkRegistry } from '../lib/registry.mjs';
import { computeFingerprints, hashesOnly } from '../lib/fingerprint.mjs';
import { planDeploy, STATUS } from '../lib/plan.mjs';

let root;
const w = (rel, text) => { mkdirSync(join(root, rel, '..'), { recursive: true }); writeFileSync(join(root, rel), text); };
const ep = () => ({ trigger: 'callable', region: ['europe-west1'] });

function repo({ defaultExports, anExports }) {
  w('firebase.json', JSON.stringify({ functions: [{ source: 'functions', codebase: 'default' }, { source: 'extra-functions/an', codebase: 'an' }] }));
  for (const [dir, names] of [['functions', defaultExports], ['extra-functions/an', anExports]]) {
    w(`${dir}/package.json`, '{"name":"x"}');
    w(`${dir}/src/shared.ts`, 'export const s = 1;\n');
    for (const n of names) w(`${dir}/src/${n}.ts`, `import { s } from './shared';\nexport const ${n} = s;\n`);
    w(`${dir}/src/index.ts`, `${names.map((n) => `export { ${n} } from './${n}';`).join('\n')}\n`);
  }
}
const reg = (entries) => ({ functions: entries.map(([name, codebase]) => ({
  name, module: 'analytics', codebase, targetCodebase: 'analytics', class: 'normal', trigger: 'callable', secrets: [], secretsReachable: [],
})) });
const fpsOf = (codebase, names, registry = null) => hashesOnly(computeFingerprints({
  repoRoot: root, functionsDir: join(root, codebase === 'default' ? 'functions' : 'extra-functions/an'),
  endpoints: Object.fromEntries(names.map((n) => [n, ep()])), registry, codebase,
}));
const check = (r, owners) => checkRegistry({ reg: r, exportNames: [...owners.keys()], modules: ['analytics'], codebases: ['default', 'an'], owners });

beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'c4c-cb-')); });
afterEach(() => rmSync(root, { recursive: true, force: true }));

test('codebases from firebase.json including the path', () => {
  repo({ defaultExports: ['fnA'], anExports: ['fnX'] });
  assert.deepEqual(listCodebases(root).map((c) => [c.codebase, c.source]), [['default', 'functions'], ['an', 'extra-functions/an']]);
});

test('🔴 a function exported from TWO codebases -> an error with the function name', () => {
  repo({ defaultExports: ['fnA', 'fnX'], anExports: ['fnX'] });
  const owners = exportOwners(scanAll(root));
  assert.deepEqual(owners.get('fnX'), ['default', 'an']);
  const errors = check(reg([['fnA', 'default'], ['fnX', 'an']]), owners);
  assert.equal(errors.length, 1);
  assert.equal(errors[0].fn, 'fnX');
  assert.match(errors[0].msg, /default, an/);
});

test('🔴 the registry claims another codebase than the one that exports the function -> an error', () => {
  repo({ defaultExports: ['fnA'], anExports: ['fnX'] });
  const owners = exportOwners(scanAll(root));
  const errors = check(reg([['fnA', 'default'], ['fnX', 'default']]), owners);
  assert.deepEqual(errors.map((e) => e.fn), ['fnX']);
  assert.match(errors[0].msg, /'an'/);
});

test('correctly split codebases pass without an error', () => {
  repo({ defaultExports: ['fnA'], anExports: ['fnX'] });
  assert.deepEqual(check(reg([['fnA', 'default'], ['fnX', 'an']]), exportOwners(scanAll(root))), []);
});

test('a move: removing an export from default does NOT change the fingerprint of the other default functions', () => {
  repo({ defaultExports: ['fnA', 'fnX'], anExports: [] });
  const before = fpsOf('default', ['fnA', 'fnX']);
  repo({ defaultExports: ['fnA'], anExports: ['fnX'] });
  assert.equal(fpsOf('default', ['fnA']).fnA, before.fnA);
});

test('the plan: a function in another codebase than in the fingerprints = MOVED, its own step with the command into the new codebase', () => {
  const plan = planDeploy({
    current: { fnA: 'a1', fnX: 'x2' }, baseline: { fnA: 'a1', fnX: 'x1' },
    currentCodebase: { fnA: 'default', fnX: 'an' }, baselineCodebase: { fnA: 'default', fnX: 'default' }, registry: null,
    options: { projectId: 'acme-demo' },
  });
  assert.deepEqual(plan.rows.map((r) => [r.name, r.status]), [['fnA', STATUS.same], ['fnX', STATUS.moved]]);
  assert.equal(plan.rows[1].from, 'default');
  assert.equal(plan.steps.length, 1);
  assert.equal(plan.steps[0].kind, 'move');
  assert.match(plan.steps[0].command, /--only "functions:an:fnX"/);
  assert.equal(plan.summary[STATUS.moved], 1);
  assert.equal(plan.summary[STATUS.changed], undefined);
});

test('the plan: a frozen move without permission = an error (D40 upstream holds for a move too)', () => {
  const plan = planDeploy({
    current: { fnX: 'x' }, baseline: { fnX: 'x' }, currentCodebase: { fnX: 'an' }, baselineCodebase: { fnX: 'default' },
    registry: { functions: [{ name: 'fnX', class: 'frozen' }] }, options: { projectId: 'acme-demo' },
  });
  assert.equal(plan.exitCode, 1);
});

test('SEC-ENV-GUARD: a change of firebase.json (ignore, predeploy) does NOT change the fingerprint of any function', () => {
  repo({ defaultExports: ['fnA', 'fnB'], anExports: ['fnX'] });
  const before = { d: fpsOf('default', ['fnA', 'fnB']), a: fpsOf('an', ['fnX']) };
  w('firebase.json', JSON.stringify({ functions: [
    { source: 'functions', codebase: 'default', ignore: ['node_modules', '.env', '.env.*'], predeploy: ['node check.mjs --codebase=default'] },
    { source: 'extra-functions/an', codebase: 'an', ignore: ['.env', '.env.*'] },
  ] }));
  assert.deepEqual({ d: fpsOf('default', ['fnA', 'fnB']), a: fpsOf('an', ['fnX']) }, before);
});

test('fingerprintInputs: the inputs of a codebase relative to the root', () => {
  repo({ defaultExports: ['fnA'], anExports: ['fnX'] });
  const an = listCodebases(root)[1];
  assert.deepEqual(fingerprintInputs(root, an), ['extra-functions/an/src', 'extra-functions/an/package.json', 'extra-functions/an/package-lock.json', 'extra-functions/an/tsconfig.json', 'extra-functions/an/vendor']);
});

// ── context.mjs: the shared load over all codebases (the endpoint loader is injected; the registry / paths come from the config) ──
const ctxOf = (registry) => {
  w('deploy/registry.json', JSON.stringify(registry));
  return { root, config: { files: { functionsRegistry: 'deploy/registry.json', fingerprintsDir: 'deploy/fingerprints' }, adapterOptions: { 'deploy-firebase': { projectId: 'acme-demo', region: 'europe-west3', extraCodebases: ['an'] } } } };
};
const fakeEndpoints = (dir) => (dir.endsWith('an') ? { fnX: ep() } : { fnA: ep() });

test('loadAndFingerprint: all codebases, fingerprints per function, currentCodebase, no registry error', () => {
  repo({ defaultExports: ['fnA'], anExports: ['fnX'] });
  const r = loadAndFingerprint({ ctx: ctxOf(reg([['fnA', 'default'], ['fnX', 'an']])), loadEndpoints: fakeEndpoints });
  assert.deepEqual(r.regErrors, []);
  assert.deepEqual(Object.keys(r.fingerprints).sort(), ['fnA', 'fnX']);
  assert.deepEqual(r.currentCodebase, { fnA: 'default', fnX: 'an' });
  assert.deepEqual(r.scans.map((s) => s.codebase), ['default', 'an']);
});

test('loadAndFingerprint: a wrong codebase in the registry is reported (regErrors), not thrown', () => {
  repo({ defaultExports: ['fnA'], anExports: ['fnX'] });
  const r = loadAndFingerprint({ ctx: ctxOf(reg([['fnA', 'default'], ['fnX', 'default']])), loadEndpoints: fakeEndpoints });
  assert.deepEqual(r.regErrors.map((e) => e.fn), ['fnX']);
});

test('loadAndFingerprint: the build loader must be injected; the registry must be configured (fail closed)', () => {
  repo({ defaultExports: ['fnA'], anExports: ['fnX'] });
  assert.throws(() => loadAndFingerprint({ ctx: ctxOf(reg([['fnA', 'default']])) }), /loadEndpoints was not injected/);
  assert.throws(() => loadAndFingerprint({ ctx: { root, config: { files: {}, adapterOptions: { 'deploy-firebase': { projectId: 'acme-demo', region: 'europe-west3' } } } }, loadEndpoints: fakeEndpoints }), /files\.functionsRegistry is not configured/);
});

test('fingerprintPath: from files.fingerprintsDir, a valid codebase name only; readBaseline: null for a missing file', () => {
  const ctx = ctxOf({ functions: [] });
  assert.equal(fingerprintPath(ctx, 'an'), join(root, 'deploy/fingerprints/an.json'));
  assert.throws(() => fingerprintPath(ctx, '../x'), /not a valid codebase name/);
  assert.throws(() => fingerprintPath({ root, config: { files: {} } }, 'an'), /files\.fingerprintsDir is not configured/);
  assert.equal(readBaseline(join(root, 'nope.json')), null);
  w('b.json', '{"fnA":"h"}');
  assert.deepEqual(readBaseline(join(root, 'b.json')), { fnA: 'h' });
});
