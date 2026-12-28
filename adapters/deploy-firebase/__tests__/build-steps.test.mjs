// buildSteps of the adapter (T2e2) - node --test. Steps are DATA (argv arrays); nothing is executed, no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertDeployAdapter, UNIT_STATUS } from '#core/adapters/contract.mjs';
import { parseProjectConfig } from '#core/config/index.mjs';
import adapter from '../index.mjs';
import { makeProject, CONFIG, REGISTRY, RUNTIME_SA, PREFIX, PROJECT_ID } from './fixture.mjs';

const WEB = `${PREFIX}web`;
const ctxOf = (root, config = CONFIG) => ({ root, config: parseProjectConfig(config) });
const planOf = (names) => ({ rows: names.map((name) => ({ name, status: UNIT_STATUS.changed, class: REGISTRY.functions.find((f) => f.name === name)?.class ?? 'normal', codebase: 'default' })), toDeploy: names, errors: [] });
const withMap = (patch) => ({ ...RUNTIME_SA, ...patch });

test('buildSteps: DeployStep[] (id, description, command argv) pro nasazované funkce; kontrakt platí', async () => {
  const ctx = ctxOf(makeProject());
  assertDeployAdapter(adapter, 'firebase');
  const steps = await adapter.buildSteps({ plan: planOf(['fnPublic', 'fnCallable']), ctx });
  assert.deepEqual(steps.errors, []);
  assert.equal(steps.length, 1);
  const [s] = steps;
  assert.match(s.id, /^deploy-001-/);
  assert.equal(typeof s.description, 'string');
  assert.deepEqual(s.command, ['firebase', 'deploy', '--project', PROJECT_ID, '--only', 'functions:default:fnCallable,functions:default:fnPublic']);
  assert.deepEqual(s.env, { FUNCTIONS_DISCOVERY_TIMEOUT: '300' });
  assert.equal(s.account, WEB);
  assert.deepEqual(s.names, ['fnCallable', 'fnPublic']);
});

test('buildSteps: dávky podle batchSize, critical samostatně (criticalBatchSize), event kanárek z adapterOptions', async () => {
  const fn = (name, over = {}) => ({ name, module: 'core', codebase: 'default', targetCodebase: 'core', class: 'normal', trigger: 'callable', secrets: [], secretsReachable: [], ...over });
  const fns = [fn('a1'), fn('a2'), fn('a3'), fn('ev', { trigger: 'firestore' }), fn('c1', { class: 'critical' }), fn('c2', { class: 'critical' })];
  const root = makeProject({
    'deploy/registry.json': { schemaVersion: 1, functions: fns },
    'deploy/service-accounts.json': { ...RUNTIME_SA, functions: Object.fromEntries(fns.map((f) => [f.name, { current: WEB, target: WEB, wave: 'web.1' }])) },
    'deploy/build-migrated.json': { functions: fns.map((f) => f.name) },
  });
  const config = { ...CONFIG, adapterOptions: { 'deploy-firebase': { ...CONFIG.adapterOptions['deploy-firebase'], batchSize: 2, criticalBatchSize: 1, eventCanary: 'ev' } } };
  const steps = await adapter.buildSteps({ plan: planOf(fns.map((f) => f.name)), ctx: ctxOf(root, config) });
  assert.deepEqual(steps.errors, []);
  assert.deepEqual(steps.map((s) => [s.phase, s.names]), [['event-canary', ['ev']], ['callable', ['a1', 'a2']], ['callable', ['a3']], ['critical', ['c1']], ['critical', ['c2']]]);
});

test('blokace účtu: první přesun, široká práva, chybějící actAs → žádný krok a chyba (fail closed)', async () => {
  for (const [label, account, re] of [
    ['move', { current: 'compute', target: WEB, wave: 'web.2' }, /first move of the runtime account/],
    ['wide rights', null, /wide rights/],
    ['no actAs', null, /no actAs/],
  ]) {
    const sa = withMap({});
    if (label === 'move') sa.functions = { ...sa.functions, fnCallable: account };
    if (label === 'wide rights') sa.accounts = { ...sa.accounts, [WEB]: { ...sa.accounts[WEB], wideRights: true } };
    if (label === 'no actAs') sa.accounts = { ...sa.accounts, [WEB]: { ...sa.accounts[WEB], deployerActAs: false } };
    const ctx = ctxOf(makeProject({ 'deploy/service-accounts.json': sa }));
    const steps = await adapter.buildSteps({ plan: planOf(['fnCallable', 'fnPublic']), ctx });
    assert.deepEqual([...steps], [], label);
    assert.match(steps.errors.join('\n'), re, label);
  }
});

test('blokace: funkce mimo seznam build účtů (files.buildMigrated) je chyba; bez seznamu se nekontroluje', async () => {
  const config = { ...CONFIG, files: { ...CONFIG.files, buildMigrated: 'deploy/build-migrated.json' } };
  const root = makeProject({ 'teamwain.config.json': config, 'deploy/build-migrated.json': { functions: ['fnPublic'] } });
  const steps = await adapter.buildSteps({ plan: planOf(['fnCallable', 'fnPublic']), ctx: ctxOf(root, config) });
  assert.deepEqual([...steps], []);
  assert.match(steps.errors.join(), /fnCallable: new function/);
  const ok = await adapter.buildSteps({ plan: planOf(['fnPublic']), ctx: ctxOf(root, config) });
  assert.equal(ok.length, 1);
});

test('buildSteps: plán s chybou, zamčená funkce, chybějící data → žádný krok', async () => {
  const ctx = ctxOf(makeProject());
  const bad = await adapter.buildSteps({ plan: { ...planOf(['fnPublic']), errors: ['frozen function changed'] }, ctx });
  assert.deepEqual([...bad], []);
  assert.deepEqual(bad.errors, ['frozen function changed']);
  const frozen = await adapter.buildSteps({ plan: planOf(['fnFrozen']), ctx });
  assert.deepEqual([...frozen], []);
  assert.ok(frozen.errors.length);
  const noData = await adapter.buildSteps({ plan: planOf(['fnPublic']), ctx: { root: makeProject(), config: parseProjectConfig({ ...CONFIG, files: {} }) } });
  assert.deepEqual([...noData], []);
  assert.match(noData.errors[0], /fail closed/);
  assert.deepEqual([...await adapter.buildSteps({ plan: planOf([]), ctx })], []);   // nothing to deploy -> nothing, no error
});

test('argv bez shellu: projekt je samostatný prvek; jméno s metaznaky, `,`, `:` nebo novým řádkem se odmítne (review PR #41)', async () => {
  const fn = (name) => ({ name, module: 'core', codebase: 'default', targetCodebase: 'core', class: 'normal', trigger: 'callable', secrets: [], secretsReachable: [] });
  const ctxWith = (name) => ctxOf(makeProject({
    'deploy/registry.json': { schemaVersion: 1, functions: [fn(name)] },
    'deploy/service-accounts.json': withMap({ functions: { [name]: { current: WEB, target: WEB, wave: 'web.1' } } }),
    'deploy/build-migrated.json': { functions: [name] },
  }));
  const ok = await adapter.buildSteps({ plan: planOf(['okName']), ctx: ctxWith('okName') });
  assert.equal(ok.length, 1, ok.errors.join());
  assert.ok(ok[0].command.every((a) => typeof a === 'string'));
  assert.deepEqual(ok[0].command.slice(2), ['--project', PROJECT_ID, '--only', 'functions:default:okName']);
  for (const evil of ['a;rm$(id)`x`|&>y', 'a,functions:default:adminRecover', 'a\n--force', 'a b', 'a:b']) {
    const r = await adapter.buildSteps({ plan: planOf([evil]), ctx: ctxWith(evil) });
    assert.deepEqual([...r], [], evil);
    assert.match(r.errors.join(), /not a function name/, evil);
  }
});
