// sessionsCheck (T3a2): readiness by the shape of the adapter's own options, for claude-routines and codex; values never reach a message.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { sessionsCheck } from '../dispatcher-context.mjs';
import { redactLine } from '../dispatcher-io.mjs';

const SECRET = 'ghp_SECRETVALUE1234567890abcd';
const VALID = { codexEnvironment: 'codex-session', codexHome: '/var/lib/teamwain-codex/home' };
const codexCfg = (opts) => ({ adapters: { sessions: 'codex' }, project: { repo: 'acme/demo' }, adapterOptions: { 'sessions-codex': { ...VALID, ...opts } } });
const routinesCfg = (opts) => ({ adapters: { sessions: 'claude-routines' }, project: { repo: 'acme/demo' }, adapterOptions: { 'sessions-claude-routines': opts } });

describe('sessionsCheck', () => {
  test('codex: the default token variable must exist; the value is never printed', async () => {
    const check = await sessionsCheck(codexCfg({}), {});
    assert.equal(check('implementator').error, 'missing environment variable: CODEX_DISPATCH_TOKEN');
    assert.ok(!check('implementator').error.includes(SECRET));
    const ready = await sessionsCheck(codexCfg({}), { CODEX_DISPATCH_TOKEN: SECRET });
    const r = ready('implementator');
    assert.equal(r.error, undefined);
    assert.ok(!JSON.stringify(r).includes(SECRET));
  });
  test('codex: a custom dispatchTokenEnv name is honoured; blank value = missing', async () => {
    assert.match((await sessionsCheck(codexCfg({ dispatchTokenEnv: 'MY_TOKEN' }), { CODEX_DISPATCH_TOKEN: SECRET }))('r').error, /MY_TOKEN/);
    assert.match((await sessionsCheck(codexCfg({ dispatchTokenEnv: 'MY_TOKEN' }), { MY_TOKEN: '   ' }))('r').error, /MY_TOKEN/);
    assert.equal((await sessionsCheck(codexCfg({ dispatchTokenEnv: 'MY_TOKEN' }), { MY_TOKEN: SECRET }))('r').error, undefined);
  });
  test('codex: invalid options are an error of the probe (readiness stays closed)', async () => {
    const check = await sessionsCheck(codexCfg({ dispatchTokenEnv: 'lower-case' }), { CODEX_DISPATCH_TOKEN: SECRET });
    assert.match(check('r').error, /dispatchTokenEnv/);
  });
  test('claude-routines: still checks id and token of the role', async () => {
    const cfg = routinesCfg({ routines: { implementator: 'R_IMPL' } });
    assert.match((await sessionsCheck(cfg, {}))('implementator').error, /R_IMPL/);
    assert.match((await sessionsCheck(cfg, {}))('other').error, /not in adapterOptions/);
  });
  test('none = nothing ready; an unknown or unsafe adapter name = cannot tell (undefined)', async () => {
    assert.match((await sessionsCheck({ adapters: { sessions: 'none' } }))('r').error, /nothing can be started/);
    assert.equal(await sessionsCheck({ adapters: { sessions: 'no-such-adapter' } }), undefined);
    assert.equal(await sessionsCheck({ adapters: { sessions: '../x' } }), undefined);
  });
});

describe('redactLine: OpenAI keys', () => {
  test('sk-…, sk-proj-… and sk-ant-… are redacted alongside GitHub tokens', () => {
    assert.equal(redactLine('a sk-abcDEF123 b sk-proj-Ab_c-123 c sk-ant-XYZ_1 d ghp_AB1 e github_pat_A_B'), 'a [redacted] b [redacted] c [redacted] d [redacted] e [redacted]');
  });
  test('words that merely contain "sk-" are left alone', () => assert.equal(redactLine('risk-based task-force'), 'risk-based task-force'));
});
