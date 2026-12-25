// Ported from <upstream> scripts/ops/__tests__/dispatch-identity.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md); adaptations (T2l1a): see docs/testy-parita-aliasy.json / docs/rozhodnuti/T2l1a-spousteni.md
// IDENTITA-AGENTU-2 (#1694): Dispatcher write identity — App only for the body of the state issue, everything else PAT.
// No network: fake fetch, fake fs, RSA key generated in memory.
import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { APP_KINDS, APP_PERMISSIONS, APP_REQUIRED, APP_UNAVAILABLE, identityOf, readKey, stateIssueOnly, writerFor } from '../dispatch-identity.mjs';
import { clearTokenCache } from '../app-token.mjs';

const pem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' });
const UID = 1234;
const KEY_ENV = 'TEAMWAIN_APP_KEY_FILE';
const ENV = { [KEY_ENV]: '/etc/demo/app-key.pem' };
const APP = { mode: 'app', appId: 5833378, installationId: 183684506, keyFileEnv: KEY_ENV };
const cfgOf = (identity = APP) => ({ repo: 'demo-org/demo-repo', stateIssue: { number: 1210 }, identity });
const keyFs = (mode = 0o100600, uid = UID) => ({ statSync: () => ({ mode, uid }), readFileSync: () => pem });

/** Fake GitHub: records every request with its token; access_tokens answers with an App token. */
function fakeGh({ tokenStatus = 200, perms = { issues: 'write', metadata: 'read' } } = {}) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const auth = init.headers.Authorization;
    calls.push({ url, method: init.method, auth, body: init.body ? JSON.parse(init.body) : null });
    if (url.endsWith('/access_tokens')) {
      return { ok: tokenStatus === 200, status: tokenStatus, json: async () => ({ token: 'ghs_apptoken', expires_at: new Date(Date.now() + 3600_000).toISOString(), permissions: perms }) };
    }
    return { ok: true, status: 200, headers: new Map(), text: async () => '{}' };
  };
  return { calls, fetchImpl };
}
const patClient = () => {
  const calls = [];
  return { calls, via: undefined, call: async (m, p, b) => { calls.push({ m, p, b }); return {}; }, paginate: async () => [], raw: async () => ({}) };
};

beforeEach(() => clearTokenCache());

describe('identityOf', () => {
  test('default and anything but exact "app" with valid ids = pat', () => {
    assert.deepEqual(identityOf({}, ENV), { mode: 'pat' });
    assert.deepEqual(identityOf(cfgOf({ ...APP, mode: 'pat' }), ENV), { mode: 'pat' });
    assert.deepEqual(identityOf(cfgOf({ ...APP, mode: 'APP' }), ENV), { mode: 'pat' });
    assert.deepEqual(identityOf(cfgOf({ ...APP, appId: '5833378' }), ENV), { mode: 'pat' });
    assert.deepEqual(identityOf(cfgOf({ ...APP, keyFileEnv: undefined }), ENV), { mode: 'pat' });
    assert.deepEqual(identityOf(cfgOf({ ...APP, keyFileEnv: 'lower' }), ENV), { mode: 'pat' });
    assert.deepEqual(identityOf(cfgOf({ ...APP, keyFile: '/etc/demo/app-key.pem', keyFileEnv: undefined }), ENV), { mode: 'app', appId: 5833378, installationId: 183684506, keyFile: '/etc/demo/app-key.pem' }, 'T94m: the older notation is read, not skipped');
    assert.deepEqual(identityOf(cfgOf({ ...APP, keyFile: 'app-key.pem', keyFileEnv: undefined }), ENV), { mode: 'pat' }, 'only an absolute path');
    assert.deepEqual(identityOf(cfgOf(), { [KEY_ENV]: 'relative.pem' }), { mode: 'pat' });
    assert.deepEqual(identityOf(cfgOf(), {}), { mode: 'pat' }, 'variable not set');
    assert.deepEqual(identityOf(cfgOf(), ENV), { mode: 'app', appId: 5833378, installationId: 183684506, keyFile: '/etc/demo/app-key.pem' });
  });
  test('only the state-issue kind may ever use the App, with Issues: write only', () => {
    assert.deepEqual([...APP_KINDS], ['state-issue']);
    assert.deepEqual({ ...APP_PERMISSIONS }, { issues: 'write' });
  });
});

describe('readKey', () => {
  test('mode 600 + owner = content', () => assert.equal(readKey('/k', { uid: UID, fs: keyFs() }), pem));
  test('wrong mode or owner throws without content', () => {
    for (const fs of [keyFs(0o100644), keyFs(0o100600, 999)]) {
      assert.throws(() => readKey('/k', { uid: UID, fs }), (e) => !e.message.includes('PRIVATE') && !e.message.includes(pem.slice(40, 80)));
    }
  });
});

describe('stateIssueOnly', () => {
  test('PATCH /issues/1210 { body } passes, everything else throws before a request', async () => {
    const inner = patClient();
    const c = stateIssueOnly(inner, 1210);
    await c.call('PATCH', '/issues/1210', { body: 'x' });
    const bad = [
      ['POST', '/statuses/abc', { state: 'success', context: 'release-train/recenzent-b' }],
      ['POST', '/issues/1210/comments', { body: 'x' }],
      ['POST', '/issues/5/labels', { labels: ['ready-to-ship'] }],
      ['PATCH', '/issues/1210', { body: 'x', state: 'closed' }],
      ['PATCH', '/issues/1210', { title: 'x' }],
      ['PATCH', '/issues/1211', { body: 'x' }],
      ['PUT', '/pulls/5/merge', {}],
      ['GET', '/issues/1210', undefined],
    ];
    for (const [m, p, b] of bad) await assert.rejects(c.call(m, p, b), /App may not/);
    assert.deepEqual(inner.calls, [{ m: 'PATCH', p: '/issues/1210', b: { body: 'x' } }]);
    assert.equal(c.paginate, undefined);
    assert.equal(c.raw, undefined);
  });
});

describe('writerFor', () => {
  test('mode pat → PAT for every kind, no token request', async () => {
    const gh = fakeGh();
    const pat = patClient();
    for (const kind of ['state-issue', 'status', 'label', 'comment', 'ready-to-ship']) {
      const w = await writerFor(kind, cfgOf({ ...APP, mode: 'pat' }), { pat, uid: UID, fs: keyFs(), fetchImpl: gh.fetchImpl, env: ENV });
      assert.equal(w.client, pat); assert.equal(w.via, 'pat'); assert.equal(w.line, null);
    }
    assert.equal(gh.calls.length, 0);
  });
  test('mode app → status / label / comment / ready-to-ship still PAT (mutation guard)', async () => {
    const gh = fakeGh();
    const pat = patClient();
    for (const kind of ['status', 'label', 'comment', 'ready-to-ship', 'merge', 'unknown']) {
      const w = await writerFor(kind, cfgOf(), { pat, uid: UID, fs: keyFs(), fetchImpl: gh.fetchImpl, env: ENV });
      assert.equal(w.client, pat, kind); assert.equal(w.via, 'pat'); assert.equal(w.line, null);
    }
    assert.equal(gh.calls.length, 0);
  });
  test('mode app → state-issue via App token scoped to Issues: write on the repo of the config', async () => {
    const gh = fakeGh();
    const w = await writerFor('state-issue', cfgOf(), { pat: patClient(), uid: UID, fs: keyFs(), fetchImpl: gh.fetchImpl, env: ENV });
    assert.equal(w.via, 'app'); assert.equal(w.line, null);
    await w.client.call('PATCH', '/issues/1210', { body: 'stav' });
    const [tok, patch] = gh.calls;
    assert.match(tok.url, /\/app\/installations\/183684506\/access_tokens$/);
    assert.deepEqual(tok.body, { repositories: ['demo-repo'], permissions: { issues: 'write' } });
    assert.equal(patch.url, 'https://api.github.com/repos/demo-org/demo-repo/issues/1210');
    assert.equal(patch.method, 'PATCH'); assert.equal(patch.auth, 'Bearer ghs_apptoken');
    assert.deepEqual(patch.body, { body: 'stav' });
  });
  test('missing key / wrong mode / token error / wider token → PAT + one line, never throws', async () => {
    const cases = [
      { fs: { statSync: () => { throw Object.assign(new Error('ENOENT /etc/demo/app-key.pem'), { code: 'ENOENT' }); }, readFileSync: () => '' } },
      { fs: keyFs(0o100644) },
      { fs: keyFs(0o100600, 999) },
      { fs: keyFs(), gh: fakeGh({ tokenStatus: 500 }) },
      { fs: keyFs(), gh: fakeGh({ perms: { issues: 'write', statuses: 'write' } }) },
      { fs: { statSync: () => ({ mode: 0o100600, uid: UID }), readFileSync: () => 'not a key' } },
    ];
    for (const c of cases) {
      clearTokenCache();
      const pat = patClient();
      const gh = c.gh ?? fakeGh();
      const w = await writerFor('state-issue', cfgOf(), { pat, uid: UID, fs: c.fs, fetchImpl: gh.fetchImpl, env: ENV });
      assert.equal(w.client, pat); assert.equal(w.via, 'pat'); assert.equal(w.line, APP_UNAVAILABLE);
      assert.equal(gh.calls.filter((x) => !x.url.endsWith('/access_tokens')).length, 0);
    }
  });
  test('no state issue configured → PAT + line', async () => {
    const pat = patClient();
    const w = await writerFor('state-issue', { ...cfgOf(), stateIssue: { number: null } }, { pat, uid: UID, fs: keyFs(), fetchImpl: fakeGh().fetchImpl, env: ENV });
    assert.equal(w.client, pat); assert.equal(w.line, APP_UNAVAILABLE);
  });
});

describe('port: the key path is never in the config', () => {
  test('without the environment variable writerFor falls back to PAT without touching the network', async () => {
    const pat = patClient(); const gh = fakeGh();
    const w = await writerFor('state-issue', cfgOf(), { pat, uid: UID, fs: keyFs(), fetchImpl: gh.fetchImpl, env: {} });
    assert.equal(w.via, 'pat'); assert.equal(w.client, pat); assert.equal(gh.calls.length, 0);
  });
  test('the key file path from the environment is what is read (and no other)', async () => {
    const seen = [];
    const fs = { statSync: (f) => { seen.push(f); return { mode: 0o100600, uid: UID }; }, readFileSync: (f) => { seen.push(f); return pem; } };
    await writerFor('state-issue', cfgOf(), { pat: patClient(), uid: UID, fs, fetchImpl: fakeGh().fetchImpl, env: { [KEY_ENV]: '/run/secrets/k.pem' } });
    assert.deepEqual([...new Set(seen)], ['/run/secrets/k.pem']);
  });
  test('no key material or file path in the fallback line', async () => {
    const w = await writerFor('state-issue', cfgOf(), { pat: patClient(), uid: UID, fs: keyFs(0o100644), fetchImpl: fakeGh().fetchImpl, env: ENV });
    assert.equal(w.line, APP_UNAVAILABLE);
    assert.ok(!w.line.includes('/etc/demo'));
  });
});

describe('T94m (#968): the PAT stands in only when it is allowed', () => {
  const NO_KEY = { env: {} };
  const OLD = { mode: 'app', appId: 5833378, installationId: 183684506, keyFile: '/etc/demo/app-key.pem' };
  const broken = keyFs(0o100644);
  const run = (identity, over = {}) => { const pat = patClient(); const gh = fakeGh(); return writerFor('state-issue', cfgOf(identity), { pat, uid: UID, fs: broken, fetchImpl: gh.fetchImpl, env: ENV, ...over }).then((w) => ({ w, pat, gh })); };
  test('not set + the notation used so far = the PAT as before, and now with a line even when the variable is missing', async () => {
    for (const over of [{}, NO_KEY]) { const { w, pat } = await run(APP, over); assert.equal(w.client, pat); assert.equal(w.line, APP_UNAVAILABLE); }
  });
  test('false, or not set with the older notation = no write at all', async () => {
    for (const [identity, over] of [[{ ...APP, patFallback: false }, {}], [{ ...APP, patFallback: false }, NO_KEY], [OLD, {}], [{ ...OLD, patFallback: 'yes' }, {}]]) {
      const { w, pat, gh } = await run(identity, over);
      assert.equal(w.via, 'none'); assert.equal(w.line, APP_REQUIRED);
      await assert.rejects(w.client.call('PATCH', '/issues/1210', { body: 'x' }), /PAT not allowed/);
      assert.equal(pat.calls.length + gh.calls.length, 0);
    }
  });
  test('true = the PAT, in both notations; other kinds always use the PAT', async () => {
    for (const identity of [{ ...APP, patFallback: true }, { ...OLD, patFallback: true }]) { const { w, pat } = await run(identity); assert.equal(w.client, pat); }
    const pat = patClient();
    assert.equal((await writerFor('status', cfgOf({ ...APP, patFallback: false }), { pat, env: {} })).client, pat);
  });
  test('the older notation writes through the App', async () => {
    const { w } = await run(OLD, { fs: keyFs(), env: {} });
    assert.equal(w.via, 'app');
  });
});
