// T29 (#469): the ChatGPT login kept in a secret - pure rules, no network. Synthetic credentials are assembled at run time (the secret scan reads the tree as text).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assertSerial, authFindings, findConcurrent, inspectAuth, isUsableAuth, planRestore, planWriteBack, redactAuth, secretValues, VALID_AUTH_JQ } from '../lib/auth-secret.mjs';
import { readOptions } from '../lib/options.mjs';
import { serialPlan } from '../lib/serial.mjs';

const RT = ['SYNTH', 'refresh', 'token', '0123456789abcdef'].join('_');
const AT = ['SYNTH', 'access', 'token', '0123456789abcdef'].join('_');
const auth = (over = {}) => JSON.stringify({ auth_mode: 'chatgpt', tokens: { access_token: AT, refresh_token: RT }, last_refresh: '2026-12-10T10:00:00Z', ...over });
const cfg = (o = {}) => ({ project: { repo: 'acme/app', defaultBranch: 'main' }, adapterOptions: { 'sessions-codex': { auth: 'chatgpt', runsOn: 'ubuntu-24.04', codexEnvironment: 'codex-session', ...o } } });

describe('inspect / restore', () => {
  test('a usable login = auth_mode chatgpt + a refresh token; the answer never carries a token', () => {
    const i = inspectAuth(auth());
    assert.deepEqual({ usable: i.usable, authMode: i.authMode, hasRefreshToken: i.hasRefreshToken, lastRefresh: i.lastRefresh }, { usable: true, authMode: 'chatgpt', hasRefreshToken: true, lastRefresh: '2026-12-10T10:00:00.000Z' });
    assert.equal(JSON.stringify(i).includes('SYNTH'), false);
  });
  test('refused: an API-key file, no refresh token, not JSON, empty; the reason never echoes the text', () => {
    assert.equal(isUsableAuth(auth({ auth_mode: 'apikey' })), false);
    assert.equal(isUsableAuth(auth({ tokens: { access_token: AT } })), false);
    assert.equal(isUsableAuth('not json ' + RT), false);
    for (const v of [undefined, '', '   ', 'not json ' + RT, auth({ auth_mode: 'apikey' })]) { const r = planRestore(v); assert.equal(r.ok, false); assert.equal(JSON.stringify(r).includes('SYNTH'), false); }
    assert.equal(planRestore(auth()).ok, true);
  });
  test('the jq predicate of the workflows is the same rule (one source of the predicate)', () => {
    for (const f of ['.github/workflows/teamwain-lib-codex-session.yml', '.github/workflows/teamwain-lib-codex-login.yml']) assert.ok(readFileSync(join(import.meta.dirname, '..', '..', '..', f), 'utf8').includes(VALID_AUTH_JQ), f);
  });
});

test('the three checks of the workflows really refuse a file that is empty, cut, doubled or has rubbish behind it, with whatever jq is there', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'auth-jq-')), file = join(dir, 'auth.json'); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const checks = ['codex-session', 'codex-login'].flatMap((n) => [...readFileSync(join(import.meta.dirname, '..', '..', '..', `.github/workflows/teamwain-lib-${n}.yml`), 'utf8').matchAll(/\[ "\$\((?:\/usr\/bin\/)?jq -s [^\n]*? = true \]/g)].map((m) => m[0].replace('/usr/bin/jq', 'jq')));
  assert.equal(checks.length, 3);
  for (const check of checks) {
    const passes = (text) => { writeFileSync(file, text); return spawnSync('bash', ['-c', `f="$1"; home="$2"; ${check}`, 'x', file, dir]).status === 0; };
    assert.equal(passes(auth()), true); assert.equal(passes(`${auth()}\n`), true);
    for (const bad of ['', ' \n', 'null', '{}', auth().slice(0, -5), `${auth()}}`, `${auth()} xyz`, auth() + auth(), `[${auth()}]`, auth({ auth_mode: 'apikey' }), auth({ tokens: { access_token: AT } })]) assert.equal(passes(bad), false, bad.slice(-12));
  }
});

describe('write back: the renewed file is stored, never the seed, never a broken file', () => {
  const seed = auth();
  test('renewed (newer last_refresh) -> write', () => assert.deepEqual(planWriteBack({ seed, current: auth({ last_refresh: '2026-12-17T10:00:00Z' }) }), { action: 'write', reason: 'renewed', lastRefresh: '2026-12-17T10:00:00.000Z' }));
  test('unchanged -> skip (the secret is not rewritten)', () => assert.equal(planWriteBack({ seed, current: seed }).action, 'skip'));
  test('missing / unusable / older than the seed -> refuse (the secret stays as it is)', () => {
    assert.deepEqual(planWriteBack({ seed, current: '' }), { action: 'refuse', reason: 'missing' });
    assert.equal(planWriteBack({ seed, current: auth({ tokens: {} , last_refresh: '2026-12-17T10:00:00Z' }) }).action, 'refuse');
    assert.deepEqual(planWriteBack({ seed, current: auth({ last_refresh: '2026-12-01T10:00:00Z' }) }), { action: 'refuse', reason: 'older-than-seed' });
  });
  test('a renewal whose tokens differ but last_refresh is equal is still written (Codex rotated the tokens)', () => assert.equal(planWriteBack({ seed, current: auth({ tokens: { refresh_token: RT + 'x' } }) }).action, 'write'));
});

describe('no value in a log', () => {
  test('redactAuth removes every credential value (access, refresh) from any text', () => {
    const logs = `failed with ${AT} and Bearer ${RT} while reading`;
    const out = redactAuth(logs, auth());
    assert.equal(out.includes(AT) || out.includes(RT), false);
    assert.deepEqual(new Set(secretValues(auth())), new Set([AT, RT]));
  });
  test('the pure rules return only booleans, dates and reasons for every input (no token leaks through any result)', () => {
    const results = [inspectAuth(auth()), planRestore(auth()), planWriteBack({ seed: auth(), current: auth({ last_refresh: '2026-12-17T10:00:00Z' }) }), planWriteBack({ seed: auth(), current: 'garbage ' + RT })];
    for (const r of results) assert.equal(JSON.stringify(r).includes('SYNTH'), false);
  });
  test('the workflows print no auth.json (no cat / echo of the file, no jq that prints a token value except the masking loop)', () => {
    for (const f of ['.github/workflows/teamwain-lib-codex-session.yml', '.github/workflows/teamwain-lib-codex-login.yml']) {
      const text = readFileSync(join(import.meta.dirname, '..', '..', '..', f), 'utf8').split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
      assert.doesNotMatch(text, /cat "?\$?\{?[A-Za-z_]*(home|f)\}?\/?auth\.json|echo "\$CODEX_AUTH_JSON|set -x|--debug/, f);
      assert.doesNotMatch(text, /jq -r '\.tokens/, f);
    }
  });
});

describe('concurrency: one login = one serial stream', () => {
  const runs = [{ id: 1, status: 'in_progress', path: '.github/workflows/codex-session.yml' }, { id: 2, status: 'completed', path: '.github/workflows/codex-session.yml' }, { id: 3, status: 'queued', path: '.github/workflows/codex-login.yml@refs/heads/main' }, { id: 4, status: 'in_progress', path: '.github/workflows/ci.yml' }, { id: 9, status: 'in_progress', path: '.github/workflows/codex-session.yml' }];
  const files = ['codex-session.yml', 'codex-login.yml'];
  test('another active run of either Codex workflow is found; itself, finished runs and other workflows are not', () => assert.deepEqual(findConcurrent(runs, 9, files), [1, 3]));
  test('a concurrent run is REFUSED (throws), a lone run passes', () => {
    assert.throws(() => assertSerial(runs, 9, files), /same Codex login/);
    assert.doesNotThrow(() => assertSerial(runs.filter((r) => r.id === 9 || r.status === 'completed'), 9, files));
    assert.doesNotThrow(() => assertSerial(undefined, 9, files));
  });
  test('the callers share ONE group named like the constant', () => {
    const t = (f) => readFileSync(join(import.meta.dirname, '..', '..', '..', 'templates', 'workflows', f), 'utf8');
    assert.match(t('codex-login.yml'), /group: codex-auth\b/);
    assert.match(t('codex-session.yml'), /'codex-auth'/);
  });
});

describe('options: the two stores of a ChatGPT login', () => {
  test('hosted runner and no codexHome = store `secret`; self-hosted + codexHome = `home`; api-key / mention = `none`', () => {
    assert.equal(readOptions({ config: cfg() }).authStore, 'secret');
    assert.equal(readOptions({ config: cfg({ runsOn: ['self-hosted', 'Linux'], codexHome: '/var/lib/teamwain-codex/home' }) }).authStore, 'home');
    assert.equal(readOptions({ config: cfg({ auth: 'api-key' }) }).authStore, 'none');
    assert.equal(readOptions({ config: cfg({ mode: 'mention', runsOn: undefined }) }).authStore, 'none');
  });
  test('refused: hosted + codexHome, mixed labels, labels of neither kind, self-hosted without codexHome', () => {
    assert.throws(() => readOptions({ config: cfg({ codexHome: '/var/lib/x' }) }), /must be empty/);
    assert.throws(() => readOptions({ config: cfg({ runsOn: ['self-hosted', 'ubuntu-24.04'], codexHome: '/var/lib/x' }) }), /not both/);
    assert.throws(() => readOptions({ config: cfg({ runsOn: ['gpu-box'] }) }), /not both/);
    assert.throws(() => readOptions({ config: cfg({ runsOn: ['self-hosted', 'Linux'] }) }), /codexHome/);
  });
});

describe('Dispatcher: one running session with the secret store', () => {
  test('secret store: the second session waits (reason + key for the dashboard); the first is allowed', () => {
    assert.deepEqual(serialPlan(cfg(), 0), { limit: 1, allowed: true, reason: null, key: null });
    const p = serialPlan(cfg(), 1);
    assert.equal(p.allowed, false); assert.equal(p.limit, 1); assert.equal(p.key, 'codex.serial.wait'); assert.match(p.reason, /one Codex session at a time/);
    assert.equal(serialPlan(cfg(), 5).allowed, false);
  });
  test('no limit from this rule for the self-hosted home store, api-key, or an invalid config', () => {
    assert.equal(serialPlan(cfg({ runsOn: ['self-hosted', 'Linux'], codexHome: '/var/lib/x/h' }), 3).limit, null);
    assert.equal(serialPlan(cfg({ auth: 'api-key' }), 3).allowed, true);
    assert.equal(serialPlan({}, 3).allowed, true);
  });
});

describe('doctor facts', () => {
  const o = readOptions({ config: cfg() });
  const now = new Date('2026-12-17T12:00:00Z');
  const ids = (x) => x.map((f) => f.id);
  test('no CODEX_AUTH_JSON -> error naming the environment; the write token missing -> warning', () => {
    const f = authFindings({ options: o, secretNames: [], now });
    assert.deepEqual(ids(f), ['sessions-codex-auth-missing', 'sessions-codex-auth-token-missing']);
    assert.equal(f[0].level, 'error'); assert.equal(f[0].params.env, 'codex-session');
  });
  test('login older than the limit without a renewal -> warning; recent -> nothing; unknown age -> a hint', () => {
    const names = ['CODEX_AUTH_JSON', 'CODEX_SECRETS_TOKEN'];
    assert.deepEqual(authFindings({ options: o, secretNames: names, authLastRefresh: '2026-12-15T00:00:00Z', now }), []);
    const stale = authFindings({ options: o, secretNames: names, authLastRefresh: '2026-11-01T00:00:00Z', now });
    assert.deepEqual(ids(stale), ['sessions-codex-auth-stale']); assert.equal(stale[0].level, 'warn'); assert.equal(stale[0].params.days, 46);
    assert.deepEqual(ids(authFindings({ options: o, secretNames: names, now })), ['sessions-codex-auth-age-unknown']);
  });
  test('only the secret store is checked (home store, api-key: nothing)', () => {
    assert.deepEqual(authFindings({ options: readOptions({ config: cfg({ auth: 'api-key' }) }), secretNames: [], now }), []);
    assert.deepEqual(authFindings({ options: readOptions({ config: cfg({ runsOn: ['self-hosted', 'Linux'], codexHome: '/var/lib/x/h' }) }), secretNames: [], now }), []);
  });
});
