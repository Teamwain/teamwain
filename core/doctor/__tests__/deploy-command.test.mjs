// T5d: doctor checks of the `command` deploy adapter (offline). The patch is applied AFTER schema validation (the checks must hold on what the schema lets through).
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { checkDeployCommand } from '../checks-deploy-command.mjs';
import { CHECKS } from '../run.mjs';
import { baseFacts, errorIds, ids } from './helpers.mjs';

const OPTS = { deployCommand: ['npx', 'vercel', 'deploy', '--prod'], tokenEnv: 'VERCEL_TOKEN', tokenSecret: 'VERCEL_TOKEN', environment: 'deploy-command', smokeUrl: 'https://example.com/', rollbackCommand: ['npx', 'vercel', 'rollback'] };
const facts = (opts = {}) => {
  const f = baseFacts({}, (c) => ({ ...c, adapters: { ...c.adapters, deploy: 'command' } }));
  const o = { ...OPTS, ...opts };
  for (const k of Object.keys(o)) if (o[k] === undefined) delete o[k];
  f.config = { ...f.config, adapterOptions: { ...f.config.adapterOptions, 'deploy-command': o } };
  return f;
};

describe('doctor: deploy command (offline)', () => {
  test('is registered; a healthy project and a project on another adapter have no finding', () => {
    assert.ok(CHECKS.some(([id]) => id === 'deploy-command'));
    assert.deepEqual(checkDeployCommand(facts()), []);
    assert.deepEqual(checkDeployCommand(baseFacts()), []);
  });
  test('missing deployCommand → error', () => {
    assert.deepEqual(errorIds(checkDeployCommand(facts({ deployCommand: undefined }))), ['deploy-command-missing']);
    assert.deepEqual(errorIds(checkDeployCommand(facts({ deployCommand: [] }))), ['deploy-command-missing', 'deploy-command-argv']);
  });
  test('shell metacharacters, a shell program and the init placeholder in an argv → error (every command is checked)', () => {
    for (const bad of [['vercel', 'a;b'], ['vercel', '$TOKEN'], ['vercel', 'a b'], ['sh', '-c', 'x'], ['SET-DEPLOY-PROGRAM'], 'npm run x']) assert.ok(errorIds(checkDeployCommand(facts({ deployCommand: bad }))).includes('deploy-command-argv'), JSON.stringify(bad));
    assert.ok(errorIds(checkDeployCommand(facts({ buildCommand: ['npm', 'run', 'a&&b'] }))).includes('deploy-command-argv'));
    assert.ok(errorIds(checkDeployCommand(facts({ rollbackCommand: ['bash', 'x'] }))).includes('deploy-command-argv'));
  });
  test('an empty environment → error (a real deploy would be refused)', () => {
    for (const e of ['', undefined]) assert.deepEqual(errorIds(checkDeployCommand(facts({ environment: e }))), ['deploy-command-environment']);
    assert.deepEqual(errorIds(checkDeployCommand(facts({ environment: 'a b' }))), ['deploy-command-environment']);
  });
  test('smoke without HTTPS → error; no smoke → warning', () => {
    for (const u of ['http://example.com', 'https://u:p@example.com/', 'ftp://x.example.com', 'nonsense']) assert.deepEqual(errorIds(checkDeployCommand(facts({ smokeUrl: u }))), ['deploy-command-smoke'], u);
    assert.deepEqual(ids(checkDeployCommand(facts({ smokeUrl: undefined }))), ['warn:deploy-command-smoke']);
  });
  test('no rollbackCommand → a warning that says rollback is not available', () => {
    const f = checkDeployCommand(facts({ rollbackCommand: undefined }));
    assert.deepEqual(ids(f), ['warn:deploy-command-rollback']);
    assert.match(f[0].message, /NOT available/);
  });
  test('token names: a pair is required; forbidden and placeholder variable names → error; none at all → warning', () => {
    assert.deepEqual(errorIds(checkDeployCommand(facts({ tokenSecret: undefined }))), ['deploy-command-token']);
    for (const n of ['GITHUB_TOKEN', 'PATH', 'lower', 'SET_TOKEN_VARIABLE']) assert.deepEqual(errorIds(checkDeployCommand(facts({ tokenEnv: n }))), ['deploy-command-token'], n);
    assert.deepEqual(ids(checkDeployCommand(facts({ tokenEnv: undefined, tokenSecret: undefined }))), ['warn:deploy-command-token']);
  });
  test('no finding carries a secret-looking value (keys only)', () => {
    const all = checkDeployCommand(facts({ deployCommand: ['vercel', 'tok_SECRET;x'], tokenSecret: 'bad name' }));
    assert.ok(all.length > 0);
    assert.ok(!JSON.stringify(all).includes('tok_SECRET'));
  });
});
