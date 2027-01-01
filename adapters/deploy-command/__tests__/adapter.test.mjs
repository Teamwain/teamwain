// T5d: the deploy adapter `command` - contract, options (argv without a shell, HTTPS smoke, token names), plan and window plan. No network, no process.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { assertDeployAdapter, probeDeployAdapter } from '#core/adapters/contract.mjs';
import { loadAdapters } from '#core/adapters/load.mjs';
import adapter from '../index.mjs';
import { resolveOptions, validateArgv, validateSmokeUrl } from '../lib/options.mjs';

const cfg = (o = {}) => ({ config: { adapterOptions: { 'deploy-command': { deployCommand: ['npx', 'vercel', 'deploy', '--prod'], tokenEnv: 'VERCEL_TOKEN', tokenSecret: 'VERCEL_TOKEN', environment: 'deploy-command', ...o } } } });

describe('contract', () => {
  test('passes the structure and the probe check', async () => {
    assertDeployAdapter(adapter, 'command');
    await probeDeployAdapter(adapter);
  });
  test('loadAdapters finds it as adapters/deploy-command', async () => {
    const all = await loadAdapters({ adapters: { deploy: 'command', approve: 'none', notify: 'console', sessions: 'none' } });
    assert.equal(all.deploy.name, 'command');
  });
});

describe('options: argv without a shell', () => {
  test('plain words pass', () => assert.deepEqual(validateArgv(['npx', 'wrangler', 'pages', 'deploy', 'dist', '--project-name=my-site'], 'k'), ['npx', 'wrangler', 'pages', 'deploy', 'dist', '--project-name=my-site']));
  for (const bad of [['npm run build'], ['sh', '-c', 'x'], ['bash'], ['/usr/bin/env', 'x'], ['env', 'A=b', 'x'], ['vercel', '$TOKEN'], ['vercel', 'a;b'], ['vercel', '`x`'], ['vercel', 'a|b'], ['vercel', '../x'], ['vercel', '/abs'], ['-x'], [], 'npm run x', [1], ['a', 'b>c'], ['a', 'b&c'], ['a\nb']]) {
    test(`refused: ${JSON.stringify(bad)}`, () => assert.throws(() => validateArgv(bad, 'deployCommand'), /deployCommand/));
  }
  test('null / undefined = not configured', () => { assert.equal(validateArgv(null, 'k'), null); assert.equal(validateArgv(undefined, 'k'), null); });
});

describe('options: smoke URL, token, environment, env', () => {
  test('https only, no credentials, no fragment, a public host', () => {
    assert.equal(validateSmokeUrl('https://example.com/health'), 'https://example.com/health');
    assert.equal(validateSmokeUrl(''), null);
    for (const bad of ['http://example.com', 'https://u:p@example.com', 'https://example.com/#x', 'https://localhost/', 'https://127.0.0.1/', 'ftp://example.com', 'not a url']) assert.throws(() => validateSmokeUrl(bad), /smokeUrl/, bad);
  });
  test('tokenEnv and tokenSecret go together; forbidden variable names are refused', () => {
    assert.throws(() => resolveOptions(cfg({ tokenSecret: null })), /go together/);
    for (const name of ['GITHUB_TOKEN', 'PATH', 'NODE_OPTIONS', 'LD_PRELOAD', 'TEAMWAIN_DEPLOY_TOKEN', 'lower']) assert.throws(() => resolveOptions(cfg({ tokenEnv: name })), /tokenEnv/, name);
    assert.throws(() => resolveOptions(cfg({ tokenSecret: 'GITHUB_TOKEN' })), /tokenSecret/);
    assert.equal(resolveOptions(cfg({ tokenEnv: null, tokenSecret: null })).tokenEnv, null);
  });
  test('env: plain values only; no token variable, no forbidden names', () => {
    assert.deepEqual(resolveOptions(cfg({ env: { CLOUDFLARE_ACCOUNT_ID: 'abc123' } })).env, { CLOUDFLARE_ACCOUNT_ID: 'abc123' });
    assert.throws(() => resolveOptions(cfg({ env: { PATH: '/x' } })), /not an allowed variable name/);
    assert.throws(() => resolveOptions(cfg({ env: { A: 'a b' } })), /plain value/);
    assert.throws(() => resolveOptions(cfg({ env: { VERCEL_TOKEN: 'x' } })), /token variable/);
  });
  test('deployCommand is required with a config; unitName and environment are validated', () => {
    assert.throws(() => resolveOptions({ config: { adapterOptions: {} } }), /deployCommand is required/);
    assert.throws(() => resolveOptions(cfg({ unitName: 'Bad Name' })), /unitName/);
    assert.throws(() => resolveOptions(cfg({ environment: 'a b' })), /environment/);
  });
});

describe('plan', () => {
  const ctx = cfg({ buildCommand: ['npm', 'run', 'build'], rollbackCommand: ['npx', 'vercel', 'rollback'], smokeUrl: 'https://example.com/' });
  test('one unit, always changed; build + deploy steps as argv', async () => {
    const units = await adapter.inventory(ctx);
    assert.deepEqual(units, [{ name: 'app', class: 'normal' }]);
    const plan = await adapter.planWindow({ units, ctx });
    assert.deepEqual(plan, { rows: [{ name: 'app', status: 'changed', class: 'normal' }], toDeploy: ['app'], errors: [] });
    const steps = await adapter.buildSteps({ plan, ctx });
    assert.deepEqual(steps.map((s) => s.id), ['build', 'deploy']);
    assert.deepEqual(steps[1].command, ['npx', 'vercel', 'deploy', '--prod']);
    assert.deepEqual((await adapter.buildSteps({ plan: { toDeploy: [] }, ctx })), []);
  });
  test('windowPlan: go with the one unit, no manual item, no deferral', async () => {
    const plan = await adapter.planWindow({ units: await adapter.inventory(ctx), ctx });
    const wp = await adapter.windowPlan({ plan, ctx, budgetMin: 1 });
    assert.equal(wp.go, true); assert.deepEqual(wp.only, ['app']); assert.deepEqual(wp.manual, []); assert.deepEqual(wp.errors, []); assert.equal(wp.deferredSteps, 0);
  });
  test('windowPlan fails closed: a plan error or a broken config is a STOP, never a throw', async () => {
    assert.equal((await adapter.windowPlan({ plan: { toDeploy: ['app'], errors: ['x'] }, ctx })).go, false);
    const bad = await adapter.windowPlan({ plan: { toDeploy: ['app'], errors: [] }, ctx: cfg({ deployCommand: ['sh', '-c', 'x'] }) });
    assert.equal(bad.go, false); assert.match(bad.errors[0], /shell/);
    assert.equal((await adapter.windowPlan({ plan: { toDeploy: [], errors: [] }, ctx })).go, false);
  });
  test('httpChecks: the smoke URL or nothing; unitProblems: only the one unit', async () => {
    assert.deepEqual(await adapter.httpChecks({ ctx }), [{ name: 'app', url: 'https://example.com/', expectStatus: 200 }]);
    assert.deepEqual(await adapter.httpChecks({ ctx: cfg() }), []);
    assert.deepEqual(await adapter.unitProblems({ names: ['app'], ctx }), []);
    assert.equal((await adapter.unitProblems({ names: ['other'], ctx })).length, 1);
  });
  test('rollbackAvailable: only with a rollbackCommand', () => {
    assert.equal(adapter.rollbackAvailable(ctx), true);
    assert.equal(adapter.rollbackAvailable(cfg()), false);
    assert.equal(adapter.rollbackAvailable({}), false);
  });
  test('the other contract parts are inert (no records, no drift, no rules, nothing to scan)', async () => {
    assert.equal(adapter.recordsBranchPrefix(ctx), '');
    assert.equal((await adapter.mergeRecords({})).status, 'none');
    assert.equal((await adapter.endpointScan(ctx)).applicable, false);
    assert.deepEqual(await adapter.secretsUsed(ctx), []);
  });
});
