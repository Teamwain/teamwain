// T8i (issue #229): the wiring of accounts around the tick — readiness per account (adapter + NAME of the variable), `fireVia` hands only the name on, one adapter per distinct account adapter, `main` still runs.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../dispatcher.mjs';
import { fireVia, readinessOf } from '../dispatcher-io.mjs';
import { loadDispatcherContext, loadLoopAdapters, sessionsCheck } from '../dispatcher-context.mjs';
import { ghClient } from '#core/github/gh.mjs';
import { fakeGithub } from '#core/fixtures/fake-github.mjs';
import { FIXTURE_PROJECT } from '#core/fixtures/project.mjs';
import { repair, wq } from './work-helpers.mjs';

const SECRET = ['gh', 'p'].join('') + '_SYNTHETICsecret1234567890abcd';
const codexCfg = { adapters: { sessions: 'claude-routines' }, project: { repo: 'acme/demo', defaultBranch: 'main' }, adapterOptions: { 'sessions-codex': { codexHome: '/var/lib/teamwain-codex/home' }, 'sessions-claude-routines': { routines: { implementator: 'R_IMPL' } } } };

describe('readiness of an account', () => {
  test('an account names its own adapter and variable: codex with TEAM_CODEX_TOKEN, independent of the default variable', async () => {
    const acc = { adapter: 'codex', secretEnv: 'TEAM_CODEX_TOKEN' };
    const missing = await sessionsCheck(codexCfg, { CODEX_DISPATCH_TOKEN: SECRET }, acc);
    assert.equal(missing('implementator').error, 'missing environment variable: TEAM_CODEX_TOKEN');
    const ready = await sessionsCheck(codexCfg, { TEAM_CODEX_TOKEN: SECRET }, acc);
    assert.equal(ready('implementator').error, undefined);
    assert.equal(JSON.stringify(ready('implementator')).includes('SYNTHETIC'), false);
  });
  test('claude-routines: the account key is read from its variable (the routine id stays per role)', async () => {
    const key = ['sk', 'ant', 'SYNTHETICkey0123'].join('-');
    const acc = { adapter: 'claude-routines', secretEnv: 'TEAM_CLAUDE_KEY' };
    const check = await sessionsCheck(codexCfg, { R_IMPL: 'trig_SYNTHETIC0123', TEAM_CLAUDE_KEY: key }, acc);
    assert.equal(check('implementator').error, undefined);
    assert.match((await sessionsCheck(codexCfg, { R_IMPL: 'trig_SYNTHETIC0123' }, acc))('implementator').error, /TEAM_CLAUDE_KEY/);
  });
  test('without an account the probe is the old one (the adapter of adapters.sessions, its own variable)', async () => {
    const check = await sessionsCheck(codexCfg, { R_IMPL: 'trig_SYNTHETIC0123', CLAUDE_ROUTINE_TOKEN: ['sk', 'ant', 'SYNTHETICkey0123'].join('-') });
    assert.equal(check('implementator').error, undefined);
  });
  test('readinessOf hands the account to the probe', () => {
    const seen = [];
    readinessOf((routine, account) => { seen.push([routine, account?.id]); return { ok: true }; })('implementator', { id: 'a' });
    assert.deepEqual(seen, [['implementator', 'a']]);
  });
});

describe('fireVia', () => {
  test('secretEnv (a NAME) goes to the adapter only when given; the old call is unchanged', async () => {
    const seen = [];
    const sessions = { fire: async (a, ctx) => { seen.push([a, ctx]); return { fired: true, http: 200, id: 's1', tokens: 4200 }; } };
    const withAcc = await fireVia(sessions, 'implementator', 7, { secretEnv: 'TEAM_CODEX_TOKEN' });
    await fireVia(sessions, 'implementator', 7, {});
    assert.deepEqual(seen[0], [{ routine: 'implementator', payload: '#7' }, { secretEnv: 'TEAM_CODEX_TOKEN' }]);
    assert.deepEqual(seen[1], [{ routine: 'implementator', payload: '#7' }, undefined]);
    assert.equal(withAcc.tokeny, 4200);
  });
  test('tokens only when the adapter knows them: absent / 0 / not a number = no field (never a made-up 0)', async () => {
    for (const tokens of [undefined, 0, -1, 'many', 1.5]) {
      const r = await fireVia({ fire: async () => ({ fired: true, http: 200, tokens }) }, 'implementator', 7);
      assert.equal('tokeny' in r, false, String(tokens));
    }
  });
});

describe('adapters of the accounts', () => {
  test('one adapter per distinct account adapter is loaded next to the default one', async () => {
    const config = { adapters: { sessions: 'none', notify: 'console' }, project: { repo: 'acme/demo', defaultBranch: 'main' }, adapterOptions: { 'sessions-codex': { codexHome: '/var/lib/teamwain-codex/home' } } };
    const a = await loadLoopAdapters(config, { accounts: [{ id: 'x', adapter: 'codex', secretEnv: 'A_TOKEN' }, { id: 'y', adapter: 'codex', secretEnv: 'B_TOKEN' }] });
    assert.deepEqual(Object.keys(a.sessionsBy).sort(), ['codex', 'none']);
    assert.equal(a.sessions, a.sessionsBy.none);
    assert.equal(a.sessionsBy.codex.name, 'codex');
    const plain = await loadLoopAdapters(config);
    assert.deepEqual(Object.keys(plain.sessionsBy), ['none']);
  });
  test('an unknown account adapter fails closed at load', async () => {
    await assert.rejects(loadLoopAdapters({ adapters: { sessions: 'none' }, project: { repo: 'a/b' } }, { accounts: [{ id: 'x', adapter: 'nope-adapter', secretEnv: 'A_TOKEN' }] }));
  });
});

describe('main with accounts', () => {
  const ctxIn = (dir, over) => {
    const c = loadDispatcherContext(FIXTURE_PROJECT, { repair });
    for (const k of Object.keys(c.files)) c.files[k] = join(dir, `${k}.json`);
    c.cfg = { ...c.cfg, ...over };
    return c;
  };
  test('`stav` with accounts runs read-only (exit 0, no start, no secret in the output); the account probes come from `deps.accountCheck`', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dispatch-acc-'));
    const out = [];
    const log = [];
    const probes = [];
    const accounts = [{ id: 'claude-api', adapter: 'claude-routines', secretEnv: 'TEAM_CLAUDE_KEY' }];
    const code = await main(['stav', '--ledger', join(dir, 'l.jsonl')], { root: FIXTURE_PROJECT, write: (s) => out.push(s), env: {}, deps: {
      ctx: ctxIn(dir, { accounts }), adapters: { notify: { send: async () => ({ sent: true }) }, sessions: { fire: async (a) => { log.push(a); return { fired: true, http: 200 }; } } },
      check: () => ({ ok: true }), accountCheck: (a) => { probes.push(a.id); return () => ({ ok: true }); }, daemon: null,
      makeClient: () => ghClient({ token: 't', repo: 'acme/proj', fetchImpl: fakeGithub({}).fetchImpl, retries: 0 }),
    } });
    rmSync(dir, { recursive: true, force: true });
    assert.equal(code, 0, out.join('\n'));
    assert.deepEqual(probes, ['claude-api']);
    assert.equal(log.length, 0);
    assert.equal(out.join('\n').includes('SYNTHETIC'), false);
  });
  test('the work queue limits are untouched by accounts (a cap per person is data of the queue)', () => assert.equal(wq.limits.perPerson, undefined));
});
