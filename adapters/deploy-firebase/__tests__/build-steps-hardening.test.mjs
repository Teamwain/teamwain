// Review of PR #41 (Opus attacker): project data reaches argv, so names/codebases/accounts/statuses are checked; build-account check,
// batch limits and check kinds are fail closed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { UNIT_STATUS } from '#core/adapters/contract.mjs';
import { parseProjectConfig } from '#core/config/index.mjs';
import adapter from '../index.mjs';
import { buildDeploySteps } from '../lib/build-steps.mjs';
import { loadHttpChecks } from '../lib/http-checks.mjs';
import { resolveOptions } from '../lib/options.mjs';
import { makeProject, CONFIG } from './fixture.mjs';
import { REGISTRY, MAP } from './steps-fixture.mjs';

const opts = { projectId: 'acme-demo', batchSize: 10, criticalBatchSize: 6, eventCanary: null, discoveryTimeout: 300 };
const row = (name, over = {}) => ({ name, class: 'normal', codebase: 'default', status: UNIT_STATUS.changed, ...over });
const build = (rows, { registry = REGISTRY, map = MAP, toDeploy = rows.map((r) => r?.name) } = {}) => buildDeploySteps({ plan: { rows, toDeploy, errors: [] }, registry, map, opts });
const withOpts = (over) => ({ ...CONFIG, adapterOptions: { 'deploy-firebase': { ...CONFIG.adapterOptions['deploy-firebase'], ...over } } });

test('codebase z plánu se nesmí lišit od registru ani pašovat další --only', () => {
  const smuggle = build([row('web00', { codebase: 'default:x,functions:default' })]);
  assert.deepEqual([...smuggle], []);
  assert.match(smuggle.errors.join(), /not a codebase name/);
  const other = build([row('web00', { codebase: 'mail' })]);
  assert.match(other.errors.join(), /differs from the registry/);
});

test('duplicitní řádek, neznámý status a toDeploy mimo nasaditelné řádky = žádný krok a chyba', () => {
  assert.match(build([row('web00'), row('web00')]).errors.join(), /twice in the plan/);
  for (const status of ['CHANGED', undefined, 'deleted']) {
    const r = build([row('web00', { status })]);
    assert.deepEqual([...r], []);
    assert.match(r.errors.join(), /unknown status/, String(status));
  }
  assert.match(build([row('web00')], { toDeploy: ['web01'] }).errors.join(), /in toDeploy but not/);
});

test('účet s neplatným jménem v mapě = chyba', () => {
  const map = { ...MAP, functions: { ...MAP.functions, web00: { current: 'svc-web', target: 'svc-web,x', wave: 'w1' } } };
  assert.match(build([row('web00')], { map }).errors.join(), /not an account name/);
});

test('files.buildMigrated chybí → žádný krok, dokud se kontrola výslovně nevypne', async () => {
  const root = makeProject();
  const plan = { rows: [{ name: 'fnPublic', status: UNIT_STATUS.changed, class: 'normal', codebase: 'default' }], toDeploy: ['fnPublic'], errors: [] };
  const { buildMigrated, ...files } = CONFIG.files; void buildMigrated;
  const off = await adapter.buildSteps({ plan, ctx: { root, config: parseProjectConfig({ ...CONFIG, files }) } });
  assert.deepEqual([...off], []);
  assert.match(off.errors[0], /buildMigrated is not configured/);
  const explicit = await adapter.buildSteps({ plan, ctx: { root, config: parseProjectConfig({ ...withOpts({ buildAccountCheck: false }), files }) } });
  assert.equal(explicit.length, 1, explicit.errors.join());
});

test('batchSize 1–10, criticalBatchSize 1–6 a nejvýš batchSize', () => {
  for (const [k, v] of [['batchSize', 11], ['batchSize', 0], ['criticalBatchSize', 7], ['criticalBatchSize', 0]]) {
    assert.throws(() => resolveOptions({ config: withOpts({ [k]: v }) }), new RegExp(k), `${k}=${v}`);
  }
  assert.throws(() => resolveOptions({ config: withOpts({ batchSize: 3, criticalBatchSize: 4 }) }), /at most batchSize/);
  assert.ok(resolveOptions({ config: withOpts({ batchSize: 10, criticalBatchSize: 6 }) }));
});

test('kind HTTP kontroly mimo JSON/HTML/pong/callable je chyba (překlep nesmí oslabit kontrolu)', () => {
  const o = resolveOptions({ config: CONFIG });
  for (const kind of ['json', 'Callable', 'x']) {
    assert.throws(() => loadHttpChecks({ checks: [{ function: 'fn', url: 'https://acme.example/x', expectStatus: 200, kind }] }, o), /kind must be one of/, kind);
  }
  assert.equal(loadHttpChecks({ checks: [{ function: 'fn', url: 'https://acme.example/x', expectStatus: 401, kind: 'callable' }] }, o)[0][3], 'callable');
});

// Verifier of PR #41.
test('jméno dvakrát v registru, toDeploy neúplné a current účet s novým řádkem = chyba', () => {
  const dup = { functions: [...REGISTRY.functions, { ...REGISTRY.functions[0], codebase: 'mail' }] };
  assert.match(build([row('web00')], { registry: dup }).errors.join(), /in the registry twice/);
  assert.match(build([row('web00'), row('web01')], { toDeploy: ['web00'] }).errors.join(), /missing from toDeploy/);
  const map = { ...MAP, functions: { ...MAP.functions, web00: { current: 'a\n✅ deployed', target: 'svc-web', wave: 'w1' } } };
  assert.match(build([row('web00')], { map }).errors.join(), /current account/);
});

test('schéma vynucuje hranice čísel; batchSize 5 bez criticalBatchSize projde (critical = min(6, batchSize))', () => {
  assert.throws(() => parseProjectConfig(withOpts({ batchSize: 11 })), /batchSize: must be at most 10/);
  assert.throws(() => parseProjectConfig(withOpts({ discoveryTimeout: 0 })), /must be at least 1/);
  assert.equal(resolveOptions({ config: withOpts({ batchSize: 5 }) }).criticalBatchSize, 5);
});
