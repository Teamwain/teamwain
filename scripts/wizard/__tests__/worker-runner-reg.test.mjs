// T69b2a (#701): runner registration token of the Worker. No network: the harness fake GitHub + a wrapper that answers the registration-token call.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../../../worker/src/app.mjs';
import { captureConsole, harness, ORIGIN, signIn } from './worker-harness.mjs';

const SECRET = `AAAA${'R'.repeat(30)}`;
const PATH = '/api/runner/registration-token';
const reply = (s, d) => new Response(JSON.stringify(d), { status: s, headers: { 'Content-Type': 'application/json' } });

/** Harness with RUNNER_REG on (unless `env` says otherwise); `st.status` / `st.message` set the answer of GitHub to the registration-token call. */
function setup(st = {}, gh = {}, env = { RUNNER_REG: 'on' }) {
  const h = harness({ gh, env });
  const base = h.github.fetch;
  const seen = [];
  const fetch = async (url, init = {}) => {
    if (String(url).endsWith('/actions/runners/registration-token')) {
      seen.push({ url: String(url), method: init.method, auth: init.headers.Authorization });
      return st.status ? reply(st.status, { message: st.message ?? 'x' }) : reply(201, { token: SECRET, expires_at: '2099-01-01T01:00:00Z' });
    }
    if (st.repoStatus && /\/repos\/alice\/proj$/.test(String(url))) return reply(st.repoStatus, { message: 'x' });
    return base(url, init);
  };
  const kv = h.kv;
  const app = createApp({ fetch, kv, sink: console, sleep: async () => {}, limits: { general: async () => true } });
  const req = (method, path, { body, token, cookie, origin = ORIGIN } = {}) => {
    const headers = { 'CF-Connecting-IP': '203.0.113.9' };
    if (origin) headers.Origin = origin;
    if (cookie) headers.Cookie = cookie;
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    return app(new Request(`https://api.example.test${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), h.env);
  };
  return { ...h, req, seen };
}

const call = (h, token, body = { repo: 'alice/proj' }, over = {}) => h.req('POST', PATH, { token, body, ...over });

test('RUNNER_REG missing or off -> 404 even with a valid session', async () => {
  for (const env of [{}, { RUNNER_REG: 'off' }]) {
    const h = setup({}, {}, env);
    const { token } = await signIn(h);
    const res = await call(h, token);
    assert.equal(res.status, 404);
    assert.deepEqual(await res.json(), { error: 'not-found' });
    assert.equal(h.seen.length, 0);
  }
});

test('on: no session 401, foreign Origin 403, bad shape / extra key / foreign owner 400', async () => {
  const h = setup();
  const { token } = await signIn(h);
  assert.equal((await call(h, undefined)).status, 401);
  assert.equal((await call(h, token, undefined, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await call(h, token, { repo: 'nonsense' })).status, 400);
  assert.equal((await call(h, token, { repo: 'alice/proj', extra: 1 })).status, 400);
  assert.equal((await call(h, token, {})).status, 400);
  assert.equal((await call(h, token, { repo: 'bob/other' })).status, 400);
  assert.equal(h.seen.length, 0);
});

test('on: not an admin -> 403 forbidden and GitHub is not asked for a token', async () => {
  const h = setup({}, { admin: false });
  const { token } = await signIn(h);
  const res = await call(h, token);
  assert.equal(res.status, 403);
  assert.deepEqual(await res.json(), { error: 'forbidden' });
  assert.equal(h.seen.length, 0);
});

test('on: GitHub 403 "not accessible by integration" or 404 -> 409 app-permission; 5xx -> 502 github', async () => {
  for (const [status, message, want, error] of [[403, 'Resource not accessible by integration', 409, 'app-permission'], [404, 'Not Found', 409, 'app-permission'], [500, 'boom', 502, 'github'], [503, 'x', 502, 'github']]) {
    const h = setup({ status, message });
    const { token } = await signIn(h);
    const res = await call(h, token);
    assert.equal(res.status, want, String(status));
    assert.deepEqual(await res.json(), { error }, String(status));
  }
});

test('on: success -> 200 { token, expiresAt } with Cache-Control no-store, called with the session token via POST', async () => {
  const h = setup();
  const { token } = await signIn(h);
  const res = await call(h, token);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('Cache-Control'), 'no-store');
  assert.deepEqual(await res.json(), { token: SECRET, expiresAt: '2099-01-01T01:00:00Z' });
  assert.equal(h.seen.length, 1);
  assert.equal(h.seen[0].method, 'POST');
  assert.equal(h.seen[0].url, 'https://api.github.com/repos/alice/proj/actions/runners/registration-token');
  assert.match(h.seen[0].auth, /^Bearer ghu_/);
});

test('the registration token appears in no log record and in no KV value (also on error paths)', async () => {
  for (const st of [{}, { status: 403, message: SECRET }, { status: 500, message: SECRET }]) {
    const h = setup(st);
    const { token } = await signIn(h);
    const { lines } = await captureConsole(() => call(h, token));
    assert.ok(!lines.join('\n').includes(SECRET), 'log');
    assert.ok(![...h.kv.store.values()].some((v) => v.includes(SECRET)), 'kv');
  }
});

test('preflight for the route allows POST', async () => {
  const h = setup();
  const res = await h.req('OPTIONS', PATH);
  assert.equal(res.status, 204);
  assert.match(res.headers.get('Access-Control-Allow-Methods'), /POST/);
});

test('on: a failing repo read (403 rate limit / SSO) -> 502 github, not app-permission, and no token is asked for', async () => {
  const h = setup({ repoStatus: 403 });
  const { token } = await signIn(h);
  const res = await call(h, token);
  assert.equal(res.status, 502);
  assert.deepEqual(await res.json(), { error: 'github' });
  assert.equal(h.seen.length, 0);
});
