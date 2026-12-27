// Ported from <upstream> scripts/ops/__tests__/app-token.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md); adaptations (T2l1a): see docs/testy-parita-aliasy.json / docs/rozhodnuti/T2l1a-spousteni.md
// IDENTITA-AGENTU-1 (#1470): app-token.mjs — JWT, narrowest scope, no leaks, cache. node --test, no network, no stored key.
import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';
import {
  makeAppJwt, getInstallationToken, checkPermissions, clearTokenCache,
  ALLOWED_PERMISSIONS, FORBIDDEN_PERMISSIONS, DEFAULT_PERMISSIONS, JWT_MAX_TTL_SEC, REFRESH_MARGIN_MS,
} from '../app-token.mjs';

const REPO = 'demo-repo';
// Test key generated at runtime — the repo never holds a key.
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const PEM = privateKey.export({ type: 'pkcs1', format: 'pem' });
const APP_ID = 5833378;
const INST_ID = 183684506;
const FAKE_TOKEN = 'fake-installation-token-must-never-leak-0123456789'; // not GitHub-token shaped (secret-scan)
const NOW_SEC = 1_800_000_000;

const decode = (part) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));

/** Fake fetch: records every call, answers with `reply(call)`. */
function fakeFetch(reply) {
  const calls = [];
  const fn = async (url, init) => {
    const call = { url, init, body: init?.body ? JSON.parse(init.body) : undefined };
    calls.push(call);
    return reply(call, calls.length);
  };
  fn.calls = calls;
  return fn;
}
const okReply = (expiresAt, extra = {}) => () => ({
  ok: true, status: 201,
  json: async () => ({ token: FAKE_TOKEN, expires_at: expiresAt, permissions: { issues: 'write', pull_requests: 'write', metadata: 'read' }, ...extra }),
});

/** Captures every console channel during fn(). */
async function captureConsole(fn) {
  const out = [];
  const names = ['log', 'info', 'warn', 'error', 'debug', 'trace'];
  const saved = Object.fromEntries(names.map((n) => [n, console[n]]));
  for (const n of names) console[n] = (...a) => { out.push(a.map(String).join(' ')); };
  try { await fn(); } finally { for (const n of names) console[n] = saved[n]; }
  return out.join('\n');
}

beforeEach(() => clearTokenCache());

describe('(a) makeAppJwt', () => {
  test('iss = App ID, iat = now − 60 s, exp ≤ now + 9 min, RS256 signature verifies', () => {
    const jwt = makeAppJwt({ appId: APP_ID, privateKeyPem: PEM, nowSec: NOW_SEC });
    const [h, p, s] = jwt.split('.');
    assert.deepEqual(decode(h), { alg: 'RS256', typ: 'JWT' });
    const payload = decode(p);
    assert.equal(payload.iss, String(APP_ID));
    assert.equal(payload.iat, NOW_SEC - 60);
    assert.ok(payload.exp <= NOW_SEC + 9 * 60, 'exp must be at most 9 minutes ahead');
    assert.ok(payload.exp > NOW_SEC);
    assert.equal(JWT_MAX_TTL_SEC, 9 * 60);
    assert.ok(verify('sha256', Buffer.from(`${h}.${p}`), publicKey, Buffer.from(s, 'base64url')));
  });

  test('a different key does not verify (signature is real)', () => {
    const other = generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey;
    const [h, p, s] = makeAppJwt({ appId: APP_ID, privateKeyPem: PEM, nowSec: NOW_SEC }).split('.');
    assert.equal(verify('sha256', Buffer.from(`${h}.${p}`), other, Buffer.from(s, 'base64url')), false);
  });

  test('rejects bad appId and unusable keys without echoing the key', () => {
    assert.throws(() => makeAppJwt({ appId: 'abc', privateKeyPem: PEM, nowSec: NOW_SEC }), /appId/);
    const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' });
    for (const bad of [ec, 'not-a-key-SECRETMATERIAL']) {
      assert.throws(() => makeAppJwt({ appId: APP_ID, privateKeyPem: bad, nowSec: NOW_SEC }), (e) => {
        assert.ok(!e.message.includes(bad) && !e.message.includes('SECRETMATERIAL'));
        return /RS256/.test(e.message);
      });
    }
  });
});

describe('(b) narrowest scope', () => {
  test('allow-list is exactly contents, pull_requests, issues', () => {
    assert.deepEqual([...ALLOWED_PERMISSIONS].sort(), ['contents', 'issues', 'pull_requests']);
    assert.deepEqual({ ...DEFAULT_PERMISSIONS }, { pull_requests: 'write', issues: 'write' });
  });

  test('request body holds only the repository and the requested permissions', async () => {
    const f = fakeFetch(okReply('2030-01-01T00:00:00Z'));
    await getInstallationToken({ appId: APP_ID, installationId: INST_ID, repository: REPO, readKey: () => PEM, fetchImpl: f, nowMs: () => NOW_SEC * 1000 });
    assert.equal(f.calls.length, 1);
    const { url, init, body } = f.calls[0];
    assert.equal(url, `https://api.github.com/app/installations/${INST_ID}/access_tokens`);
    assert.equal(init.method, 'POST');
    assert.deepEqual(Object.keys(body).sort(), ['permissions', 'repositories']);
    assert.deepEqual(body.repositories, [REPO]);
    assert.deepEqual(body.permissions, { issues: 'write', pull_requests: 'write' });
    assert.match(init.headers.Authorization, /^Bearer [\w-]+\.[\w-]+\.[\w-]+$/);
  });

  test('contents only when asked; read level passes through', async () => {
    const f = fakeFetch(okReply('2030-01-01T00:00:00Z', { permissions: { contents: 'read' } }));
    await getInstallationToken({ appId: APP_ID, installationId: INST_ID, repository: REPO, readKey: () => PEM, fetchImpl: f, permissions: { contents: 'read' }, nowMs: () => NOW_SEC * 1000 });
    assert.deepEqual(f.calls[0].body.permissions, { contents: 'read' });
  });

  for (const k of ['statuses', 'workflows', 'administration', 'actions', 'secrets', 'variables']) {
    test(`refuses "${k}" before any network call or key read`, async () => {
      assert.ok(FORBIDDEN_PERMISSIONS.includes(k));
      assert.throws(() => checkPermissions({ [k]: 'write' }), /forbidden/);
      assert.throws(() => checkPermissions({ issues: 'write', [k]: 'read' }), /forbidden/);
      let keyRead = false;
      const f = fakeFetch(okReply('2030-01-01T00:00:00Z'));
      await assert.rejects(getInstallationToken({
        appId: APP_ID, installationId: INST_ID, repository: REPO, readKey: () => { keyRead = true; return PEM; }, fetchImpl: f, permissions: { [k]: 'read' },
      }), /forbidden/);
      assert.equal(f.calls.length, 0);
      assert.equal(keyRead, false);
    });
  }

  test('refuses unknown permissions, bad levels and empty requests', () => {
    assert.throws(() => checkPermissions({ deployments: 'write' }), /not allowed/);
    assert.throws(() => checkPermissions({ issues: 'admin' }), /read or write/);
    assert.throws(() => checkPermissions({}), /empty/);
    assert.throws(() => checkPermissions(['issues']), /object/);
  });

  test('refuses a token GitHub scoped wider than requested', async () => {
    const f = fakeFetch(okReply('2030-01-01T00:00:00Z', { permissions: { issues: 'write', statuses: 'write' } }));
    await assert.rejects(getInstallationToken({ appId: APP_ID, installationId: INST_ID, repository: REPO, readKey: () => PEM, fetchImpl: f, nowMs: () => NOW_SEC * 1000 }), /more permissions/);
  });
});

describe('(c) token and key never leak', () => {
  const leaks = (text) => text.includes(FAKE_TOKEN) || text.includes(PEM) || text.includes(PEM.split('\n')[1]);

  test('HTTP error: message has status only, never the body', async () => {
    const f = fakeFetch(() => ({ ok: false, status: 422, json: async () => ({ token: FAKE_TOKEN, message: PEM }), text: async () => `${FAKE_TOKEN} ${PEM}` }));
    let msg = '';
    const out = await captureConsole(async () => {
      try { await getInstallationToken({ appId: APP_ID, installationId: INST_ID, repository: REPO, readKey: () => PEM, fetchImpl: f }); } catch (e) { msg = `${e.message}\n${e.stack}`; }
    });
    assert.match(msg, /HTTP 422/);
    assert.ok(!leaks(msg) && !leaks(out));
  });

  test('broken JSON, failed fetch and failing readKey do not leak', async () => {
    const cases = [
      fakeFetch(() => ({ ok: true, status: 201, json: async () => JSON.parse(`{"token":"${FAKE_TOKEN}",`) })),
      fakeFetch(() => { throw new Error(`socket closed ${FAKE_TOKEN}`); }),
    ];
    for (const f of cases) {
      let msg = '';
      const out = await captureConsole(async () => {
        try { await getInstallationToken({ appId: APP_ID, installationId: INST_ID, repository: REPO, readKey: () => PEM, fetchImpl: f }); } catch (e) { msg = `${e.message}\n${e.stack}`; }
      });
      assert.ok(msg, 'must throw');
      assert.ok(!leaks(msg) && !leaks(out));
    }
    let msg = '';
    try { await getInstallationToken({ appId: APP_ID, installationId: INST_ID, repository: REPO, readKey: () => { throw new Error(PEM); }, fetchImpl: cases[0] }); } catch (e) { msg = `${e.message}\n${e.stack}`; }
    assert.match(msg, /readKey failed/);
    assert.ok(!leaks(msg));
  });

  test('success path: nothing on console, key not in request, result is only token + expiresAt', async () => {
    const f = fakeFetch(okReply('2030-01-01T00:00:00Z'));
    let res;
    const out = await captureConsole(async () => { res = await getInstallationToken({ appId: APP_ID, installationId: INST_ID, repository: REPO, readKey: () => PEM, fetchImpl: f }); });
    assert.equal(out, '');
    assert.deepEqual(Object.keys(res).sort(), ['expiresAt', 'token']);
    assert.ok(!JSON.stringify(f.calls).includes(PEM.split('\n')[1]));
  });
});

describe('(d) cache until expires_at − 5 min', () => {
  test('reuses token before the margin, requests a new one (and reads the key again) after it', async () => {
    const expMs = NOW_SEC * 1000 + 60 * 60_000;
    let reads = 0;
    const f = fakeFetch((_c, n) => ({ ok: true, status: 201, json: async () => ({ token: `${FAKE_TOKEN}-${n}`, expires_at: new Date(expMs + (n - 1) * 3_600_000).toISOString() }) }));
    let clock = NOW_SEC * 1000;
    const get = () => getInstallationToken({ appId: APP_ID, installationId: INST_ID, repository: REPO, readKey: () => { reads += 1; return PEM; }, fetchImpl: f, nowMs: () => clock });
    assert.equal((await get()).token, `${FAKE_TOKEN}-1`);
    clock = expMs - REFRESH_MARGIN_MS - 1;
    assert.equal((await get()).token, `${FAKE_TOKEN}-1`);
    assert.equal(f.calls.length, 1);
    assert.equal(reads, 1);
    clock = expMs - REFRESH_MARGIN_MS;
    assert.equal((await get()).token, `${FAKE_TOKEN}-2`);
    assert.equal(f.calls.length, 2);
    assert.equal(reads, 2);
    assert.equal(REFRESH_MARGIN_MS, 5 * 60_000);
  });

  test('different scope is a different cache entry; failures are not cached', async () => {
    const f = fakeFetch(okReply('2030-01-01T00:00:00Z', { permissions: {} }));
    const base = { appId: APP_ID, installationId: INST_ID, repository: REPO, readKey: () => PEM, fetchImpl: f, nowMs: () => NOW_SEC * 1000 };
    await getInstallationToken(base);
    await getInstallationToken({ ...base, permissions: { issues: 'read' } });
    assert.equal(f.calls.length, 2);
    const bad = fakeFetch(() => ({ ok: false, status: 500, json: async () => ({}) }));
    clearTokenCache();
    await assert.rejects(getInstallationToken({ ...base, fetchImpl: bad }));
    await assert.rejects(getInstallationToken({ ...base, fetchImpl: bad }));
    assert.equal(bad.calls.length, 2);
  });
});

describe('repository (port: a required parameter, no default)', () => {
  test('missing / malformed repository is refused before the key is read or any request is made', async () => {
    for (const repository of [undefined, '', 'a/b', '../x', '..', '.', 'x y', 5]) {
      let keyRead = false;
      const f = fakeFetch(okReply('2030-01-01T00:00:00Z'));
      await assert.rejects(getInstallationToken({ appId: APP_ID, installationId: INST_ID, repository, readKey: () => { keyRead = true; return PEM; }, fetchImpl: f }), /repository must be a repository name/, String(repository));
      assert.equal(keyRead, false); assert.equal(f.calls.length, 0);
    }
  });
  test('the repository is part of the cache key', async () => {
    const f = fakeFetch(okReply('2030-01-01T00:00:00Z', { permissions: {} }));
    const base = { appId: APP_ID, installationId: INST_ID, readKey: () => PEM, fetchImpl: f, nowMs: () => NOW_SEC * 1000 };
    await getInstallationToken({ ...base, repository: 'one' });
    await getInstallationToken({ ...base, repository: 'two' });
    assert.deepEqual(f.calls.map((c) => c.body.repositories[0]), ['one', 'two']);
  });
});
