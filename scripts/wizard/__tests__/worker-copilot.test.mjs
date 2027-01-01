// T71e1 (#666): Copilot relay of the Worker. No network: fake GitHub (own fetch wrapper around the harness one), own RSA key for the OIDC JWT.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { b64urlEncode } from '../../../worker/src/crypto.mjs';
import { OIDC_ISSUER, JWKS_URL } from '../../../worker/src/oidc.mjs';
import { COPILOT_ASSIGNEE } from '../../../worker/src/copilot.mjs';
import { createApp } from '../../../worker/src/app.mjs';
import { captureConsole, cookiePair, fakeKv, harness, makeEnv, ORIGIN, REPO_ID, setCookies, signIn } from './worker-harness.mjs';

const WIZARD = 'https://wizard.example.test/wizard/';
const AUD = 'https://api.example.test';
const enc = (o) => b64urlEncode(new TextEncoder().encode(JSON.stringify(o)));
const pair = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
const pub = { ...(await crypto.subtle.exportKey('jwk', pair.publicKey)), kid: 'k1' };
async function mint(over = {}) {
  const claims = { iss: OIDC_ISSUER, aud: AUD, exp: Date.now() / 1000 + 300, nbf: Date.now() / 1000 - 5, repository: 'alice/proj', repository_id: String(REPO_ID), ref: 'refs/heads/main', event_name: 'workflow_dispatch', ...over };
  const head = `${enc({ alg: 'RS256', kid: 'k1' })}.${enc(claims)}`;
  return `${head}.${b64urlEncode(new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, new TextEncoder().encode(head))))}`;
}
const reply = (s, d) => new Response(d === undefined ? null : JSON.stringify(d), { status: s, headers: { 'Content-Type': 'application/json' } });

/** Harness with the relay on and a GitHub that also knows JWKS, the refresh grant and the assignees call. `st` tweaks: expiresIn, refreshStatus, assignStatus. */
function relay(st = {}, gh = {}, env = { COPILOT_RELAY: 'on' }) {
  const h = harness({ gh, env });
  const base = h.github.fetch;
  const seen = { assign: [], refresh: [], n: 0 };
  const fetch = async (url, init = {}) => {
    const u = String(url);
    const body = init.body ? JSON.parse(init.body) : null;
    if (u === JWKS_URL) return reply(200, { keys: [pub] });
    if (u === 'https://github.com/login/oauth/access_token') {
      h.github.calls.push({ url: u, method: 'POST', body: init.body });
      if (body.grant_type === 'refresh_token') {
        if (st.refreshThrows) throw new Error('network down');
        if (st.refresh5xx) return reply(st.refresh5xx, {});
        const reused = st.strictRefresh && seen.refresh.includes(body.refresh_token);
        seen.refresh.push(body.refresh_token);
        if (st.refreshStatus || reused) return reply(200, { error: 'bad_refresh_token' });
        seen.n += 1;
        return reply(200, { access_token: `ghu_new${seen.n}`, expires_in: st.newExpiresIn ?? st.expiresIn ?? 28800, refresh_token: `ghr_new${seen.n}`, refresh_token_expires_in: 15811200 });
      }
      if (String(body.redirect_uri).endsWith('/api/callback')) return reply(200, { access_token: 'ghu_first', expires_in: 28800 }); // the sign-in to the wizard, not the relay: worker-stays.test.mjs
      return reply(200, { access_token: `ghu_first`, expires_in: st.expiresIn ?? 28800, ...(st.noRefresh ? {} : { refresh_token: 'ghr_first' }), refresh_token_expires_in: 15811200 });
    }
    if (/\/issues\/\d+\/assignees$/.test(u)) {
      h.github.calls.push({ url: u, method: init.method, body: init.body });
      seen.assign.push({ url: u, auth: init.headers.Authorization, body, record: h.kv.store.get(`copilot:${REPO_ID}`) });
      const forced = st.assignFor?.(init.headers.Authorization, seen.assign.length);
      if (forced) return new Response('{}', { status: forced });
      return st.assignStatus ? new Response('{}', { status: st.assignStatus, headers: st.assignHeaders ?? {} }) : reply(201, {});
    }
    return base(url, init);
  };
  const app = createApp({ fetch, kv: h.kv, sink: console, sleep: async () => {}, limits: { general: async () => true } });
  const req = (method, path, { body, token, cookie, origin = ORIGIN, bearer } = {}) => {
    const headers = { 'CF-Connecting-IP': '203.0.113.9' };
    if (origin) headers.Origin = origin;
    if (cookie) headers.Cookie = cookie;
    if (token || bearer) headers.Authorization = `Bearer ${token ?? bearer}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    return app(new Request(`https://api.example.test${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), h.env);
  };
  return { ...h, req, seen };
}

/** Full authorize round: POST -> GET ticket -> GET callback. Returns the Bearer token of the user. */
async function authorize(h, repo = 'alice/proj') {
  const { token } = await signIn(h);
  const start = await h.req('POST', '/api/copilot/authorize', { token, body: { repo } });
  if (start.status !== 200) return { token, start };
  const startText = await start.clone().text();
  const { url } = await start.json();
  const go = await h.req('GET', new URL(url).pathname + new URL(url).search, { origin: null });
  const state = new URL(go.headers.get('Location')).searchParams.get('state');
  const back = await h.req('GET', `/api/copilot/callback?code=c0de&state=${encodeURIComponent(state)}`, { cookie: cookiePair(setCookies(go)[0]), origin: null });
  return { token, start, startText, go, back };
}
const assignReq = async (h, over, issue = 7) => h.req('POST', '/api/copilot/assign', { bearer: await mint(over), body: { issue }, origin: null });

test('COPILOT_RELAY missing -> every /api/copilot/* is 404 like an unknown path', async () => {
  const h = relay({}, {}, {});
  for (const [m, p] of [['POST', '/api/copilot/assign'], ['POST', '/api/copilot/authorize'], ['GET', '/api/copilot/authorize'], ['GET', '/api/copilot/callback'], ['DELETE', '/api/copilot/authorize']]) {
    const res = await h.req(m, p, { body: m === 'GET' ? undefined : {}, bearer: await mint() });
    assert.equal(res.status, 404, `${m} ${p}`);
    assert.deepEqual(await res.json(), { error: 'not-found' });
  }
});

test('assign: OIDC with bad aud / iss / signature-less / missing repository_id -> 401, nothing sent to GitHub', async () => {
  const h = relay();
  await authorize(h);
  for (const over of [{ aud: 'https://x.example' }, { iss: 'https://evil.example' }, { exp: Date.now() / 1000 - 600 }, { repository_id: undefined }]) assert.equal((await assignReq(h, over)).status, 401);
  assert.equal((await h.req('POST', '/api/copilot/assign', { bearer: 'a.b.c', body: { issue: 7 }, origin: null })).status, 401);
  assert.equal(h.seen.assign.length, 0);
});

test('authorize round stores ONE encrypted record under copilot:<repository_id>; no token or refresh token readable in KV, answer carries no token', async () => {
  const h = relay();
  const a = await authorize(h);
  assert.equal(a.back.status, 302);
  assert.equal(a.back.headers.get('Location'), 'https://wizard.example.test/wizard/#copilot=ok');
  const raw = h.kv.store.get(`copilot:${REPO_ID}`);
  assert.ok(raw);
  for (const v of ['ghu_first', 'ghr_first']) assert.ok(!raw.includes(v));
  assert.ok(![...h.kv.store.values()].some((v) => v.includes('ghr_first')), 'the refresh token is kept only in the relay record, encrypted');
  assert.ok(!a.startText.includes('ghu_') && !a.startText.includes('ghr_'));
});

test('assign with a valid record: exactly one POST .../issues/7/assignees with copilot-swe-agent[bot]; a record of repo A is never used for repo B', async () => {
  const h = relay();
  await authorize(h);
  const ok = await assignReq(h);
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { ok: true });
  assert.equal(h.seen.assign.length, 1);
  assert.equal(h.seen.assign[0].url, 'https://api.github.com/repos/alice/proj/issues/7/assignees');
  assert.deepEqual(h.seen.assign[0].body, { assignees: ['copilot-swe-agent[bot]'] });
  assert.equal(h.seen.assign[0].auth, 'Bearer ghu_first');
  const other = await assignReq(h, { repository: 'bob/other', repository_id: '999' });
  assert.equal(other.status, 404);
  assert.deepEqual(await other.json(), { error: 'not-authorized' });
  assert.equal(h.seen.assign.length, 1);
});

test('assignee constant equals the one of the adapter', () => {
  const src = readFileSync(new URL('../../../adapters/sessions-github-copilot/lib/constants.mjs', import.meta.url), 'utf8');
  assert.equal(/COPILOT_ASSIGNEE = '([^']+)'/.exec(src)[1], COPILOT_ASSIGNEE);
});

test('refresh: expired access token -> refresh, the NEW refresh token is stored BEFORE the assignment, the new access token is used', async () => {
  const h = relay({ expiresIn: 100 });
  await authorize(h);
  const stored = h.kv.store.get(`copilot:${REPO_ID}`);
  const res = await assignReq(h);
  assert.equal(res.status, 200);
  assert.deepEqual(h.seen.refresh, ['ghr_first']);
  assert.equal(h.seen.assign[0].auth, 'Bearer ghu_new1');
  assert.notEqual(h.seen.assign[0].record, stored, 'the record with the new refresh token was already stored when the assignment ran');
  await assignReq(h);
  assert.deepEqual(h.seen.refresh, ['ghr_first', 'ghr_new1'], 'the second refresh uses the refresh token stored by the first');
});

test('refresh refused by GitHub -> { error: reauthorize }, no assignment, record kept (KV may be stale; authorize overwrites it)', async () => {
  const h = relay({ expiresIn: 100, refreshStatus: 400 });
  await authorize(h);
  const before = h.kv.store.get(`copilot:${REPO_ID}`);
  const res = await assignReq(h);
  assert.equal(res.status, 401);
  assert.deepEqual(await res.json(), { error: 'reauthorize' });
  assert.equal(h.kv.store.get(`copilot:${REPO_ID}`), before, 'never deleted');
  assert.equal(h.seen.assign.length, 0);
});

test('authorize without admin rights -> 403, nothing stored; app not installed -> 409', async () => {
  const h = relay({}, { admin: false });
  const a = await authorize(h);
  assert.equal(a.start.status, 403);
  assert.equal([...h.kv.store.keys()].filter((k) => k.startsWith('copilot:')).length, 0);
  const n = relay({}, { installed: false });
  assert.equal((await authorize(n)).start.status, 409);
});

test('callback with a wrong state or without the cookie = 302 #copilot=expired, nothing stored', async () => {
  const h = relay();
  const { token } = await signIn(h);
  const { url } = await (await h.req('POST', '/api/copilot/authorize', { token, body: { repo: 'alice/proj' } })).json();
  const go = await h.req('GET', new URL(url).pathname + new URL(url).search, { origin: null });
  for (const res of [await h.req('GET', '/api/copilot/callback?code=c0de&state=forged', { cookie: cookiePair(setCookies(go)[0]), origin: null }), await h.req('GET', '/api/copilot/callback?code=c0de&state=x', { origin: null })]) {
    assert.equal(res.status, 302);
    assert.equal(res.headers.get('Location'), `${WIZARD}#copilot=expired`);
  }
  assert.equal((await h.req('GET', '/api/copilot/authorize?ticket=forged', { origin: null })).status, 400);
  assert.equal(h.kv.store.has(`copilot:${REPO_ID}`), false);
});

test('DELETE removes the record and revokes the token at GitHub; a non-admin cannot', async () => {
  const h = relay();
  const { token } = await authorize(h);
  assert.equal((await h.req('DELETE', '/api/copilot/authorize', { token, body: { repo: 'alice/proj' } })).status, 204);
  assert.equal(h.kv.store.has(`copilot:${REPO_ID}`), false);
  assert.ok(h.github.calls.some((c) => c.method === 'DELETE' && c.url.endsWith('/applications/Iv1.client/token')));
  const n = relay({}, { admin: false });
  const s = await signIn(n);
  assert.equal((await n.req('DELETE', '/api/copilot/authorize', { token: s.token, body: { repo: 'alice/proj' } })).status, 403);
});

test('GitHub errors: 4xx -> 502 { error: github, status }; 429 -> 429 with retryAfter', async () => {
  const a = relay({ assignStatus: 422 });
  await authorize(a);
  const r = await assignReq(a);
  assert.equal(r.status, 502);
  assert.deepEqual(await r.json(), { error: 'github', status: 422 });
  const b = relay({ assignStatus: 429, assignHeaders: { 'retry-after': '120' } });
  await authorize(b);
  const l = await assignReq(b);
  assert.equal(l.status, 429);
  assert.deepEqual(await l.json(), { error: 'rate-limited', retryAfter: 120 });
});

test('assign is limited to 30 per hour per repository_id', async () => {
  const h = relay();
  await authorize(h);
  for (let i = 0; i < 30; i++) assert.equal((await assignReq(h)).status, 200);
  assert.equal((await assignReq(h)).status, 429);
});

test('no token and no JWT in any log line', async () => {
  const h = relay({ expiresIn: 100 });
  const jwt = await mint();
  const { lines } = await captureConsole(async () => {
    await authorize(h);
    await h.req('POST', '/api/copilot/assign', { bearer: jwt, body: { issue: 7 }, origin: null });
    await assignReq(h, { aud: 'x' });
  });
  const all = lines.join('\n');
  assert.ok(lines.length > 0);
  for (const secret of ['ghu_', 'ghr_', jwt, jwt.split('.')[2]]) assert.ok(!all.includes(secret), secret.slice(0, 8));
});

test('refresh: network error / 5xx / 429 -> 502 or 429, the record is NOT deleted', async () => {
  for (const [st, status] of [[{ refreshThrows: true }, 502], [{ refresh5xx: 503 }, 502], [{ refresh5xx: 429 }, 429]]) {
    const h = relay({ expiresIn: 100, ...st });
    await authorize(h);
    const res = await assignReq(h);
    assert.equal(res.status, status, JSON.stringify(st));
    assert.ok(h.kv.store.has(`copilot:${REPO_ID}`), JSON.stringify(st));
    assert.equal(h.seen.assign.length, 0);
  }
});

test('refresh: a stale read of an already rotated record does not delete the fresh one', async () => {
  const h = relay({ expiresIn: 100, strictRefresh: true });
  await authorize(h);
  const stale = h.kv.store.get(`copilot:${REPO_ID}`);
  assert.equal((await assignReq(h)).status, 200); // rotates ghr_first -> ghr_new1
  const fresh = h.kv.store.get(`copilot:${REPO_ID}`);
  assert.notEqual(stale, fresh);
  const get = h.kv.get.bind(h.kv);
  let first = true;
  h.kv.get = async (k) => (first && k === `copilot:${REPO_ID}` ? ((first = false), stale) : get(k)); // delayed KV: the second call sees the old record
  const res = await assignReq(h);
  assert.equal(res.status, 200, 'the second call uses the rotated record instead of failing');
  assert.deepEqual(h.seen.refresh, ['ghr_first', 'ghr_first']);
  assert.ok(h.kv.store.has(`copilot:${REPO_ID}`), 'the fresh record survived');
  assert.equal(h.seen.assign[1].auth, 'Bearer ghu_new1');
});

test('refresh: both reads stale (rotation not yet visible) -> reauthorize, but the fresh record is NOT deleted', async () => {
  const h = relay({ expiresIn: 100, strictRefresh: true });
  await authorize(h);
  const stale = h.kv.store.get(`copilot:${REPO_ID}`);
  assert.equal((await assignReq(h)).status, 200); // rotates ghr_first -> ghr_new1
  const fresh = h.kv.store.get(`copilot:${REPO_ID}`);
  const get = h.kv.get.bind(h.kv);
  h.kv.get = async (k) => (k === `copilot:${REPO_ID}` ? stale : get(k)); // every read in this call is stale
  const res = await assignReq(h);
  assert.equal(res.status, 401);
  assert.equal(h.kv.store.get(`copilot:${REPO_ID}`), fresh, 'the rotated record survived');
  h.kv.get = get;
  assert.equal((await assignReq(h)).status, 200, 'once KV catches up the rotated record works again');
});

test('GitHub 401 on assignment (token revoked before accessExp) -> one refresh and one retry; still 401 -> reauthorize', async () => {
  const a = relay({ assignFor: (auth) => (auth === 'Bearer ghu_first' ? 401 : 0) });
  await authorize(a);
  assert.equal((await assignReq(a)).status, 200);
  assert.deepEqual(a.seen.refresh, ['ghr_first']);
  assert.equal(a.seen.assign.length, 2);
  assert.equal(a.seen.assign[1].auth, 'Bearer ghu_new1');
  const b = relay({ assignFor: () => 401 });
  await authorize(b);
  const res = await assignReq(b);
  assert.equal(res.status, 401);
  assert.deepEqual(await res.json(), { error: 'reauthorize' });
  assert.equal(b.seen.assign.length, 2, 'exactly one retry');
});

test('assign only from the default branch recorded at authorize and never from pull_request events -> else 403', async () => {
  const h = relay();
  await authorize(h);
  for (const over of [{ ref: 'refs/heads/feature' }, { ref: 'refs/pull/5/merge' }, { event_name: 'pull_request' }, { event_name: 'pull_request_target' }, { ref: undefined }, { event_name: undefined }]) {
    const res = await assignReq(h, over);
    assert.equal(res.status, 403, JSON.stringify(over));
  }
  assert.equal(h.seen.assign.length, 0);
  assert.equal((await assignReq(h, { event_name: 'issues' })).status, 200);
  const d = relay({}, { branch: 'trunk' });
  await authorize(d);
  assert.equal((await assignReq(d)).status, 403, 'main is not the default branch of this repo');
  assert.equal((await assignReq(d, { ref: 'refs/heads/trunk' })).status, 200);
});

test('an unauthorized call (no record) does not spend the hourly quota', async () => {
  const h = relay();
  for (let i = 0; i < 40; i++) assert.equal((await assignReq(h)).status, 404);
  assert.equal([...h.kv.store.keys()].filter((k) => k.startsWith('copilot-rate:')).length, 0);
});

test('ticket works once; a session or state value cannot be used as a ticket', async () => {
  const h = relay();
  const { token } = await signIn(h);
  const { url } = await (await h.req('POST', '/api/copilot/authorize', { token, body: { repo: 'alice/proj' } })).json();
  const path = new URL(url).pathname + new URL(url).search;
  assert.equal((await h.req('GET', path, { origin: null })).status, 302);
  assert.equal((await h.req('GET', path, { origin: null })).status, 400, 'second use refused');
  assert.equal((await h.req('GET', `/api/copilot/authorize?ticket=${encodeURIComponent(token)}`, { origin: null })).status, 400);
});

test('exchange without refresh_token (App without expiring user tokens) -> 302 #copilot=off, nothing stored', async () => {
  const h = relay({ noRefresh: true });
  const a = await authorize(h);
  assert.equal(a.back.status, 302);
  assert.equal(a.back.headers.get('Location'), `${WIZARD}#copilot=off`);
  assert.equal(h.kv.store.has(`copilot:${REPO_ID}`), false);
});

test('preflight allows DELETE only for /api/copilot/* with the relay on', async () => {
  const on = relay();
  const off = relay({}, {}, {});
  const pre = (h, path) => h.req('OPTIONS', path, {});
  assert.match((await pre(on, '/api/copilot/authorize')).headers.get('Access-Control-Allow-Methods'), /DELETE/);
  assert.doesNotMatch((await pre(on, '/api/projects')).headers.get('Access-Control-Allow-Methods'), /DELETE/);
  assert.doesNotMatch((await pre(off, '/api/copilot/authorize')).headers.get('Access-Control-Allow-Methods'), /DELETE/);
});

// ---- T71g (#695): the callback never answers JSON; the status route for the original tab ----
const stateOf = async (h, repo = 'alice/proj') => {
  const { token } = await signIn(h);
  const { url } = await (await h.req('POST', '/api/copilot/authorize', { token, body: { repo } })).json();
  const go = await h.req('GET', new URL(url).pathname + new URL(url).search, { origin: null });
  return { token, state: new URL(go.headers.get('Location')).searchParams.get('state'), cookie: cookiePair(setCookies(go)[0]) };
};
const callbackOf = (h, s, query = `code=c0de&state=${encodeURIComponent(s.state)}`) => h.req('GET', `/api/copilot/callback?${query}`, { cookie: s.cookie, origin: null });

test('callback: every path is a 302 to #copilot=<value> with the state cookie cleared, never JSON, nothing of the request in the Location', async () => {
  const paths = {
    ok: async () => { const h = relay(); return callbackOf(h, await stateOf(h)); },
    denied: async () => { const gh = {}; const h = relay({}, gh); const s = await stateOf(h); gh.admin = false; return callbackOf(h, s); }, // admin lost between the ticket and the callback
    off: async () => { const h = relay({ noRefresh: true }); return callbackOf(h, await stateOf(h)); },
    expired: async () => { const h = relay(); return callbackOf(h, await stateOf(h), 'code=c0de&state=forged'); },
    'expired (no code)': async () => { const h = relay(); const s = await stateOf(h); return callbackOf(h, s, `state=${encodeURIComponent(s.state)}`); },
  };
  for (const [name, run] of Object.entries(paths)) {
    const res = await run();
    const value = name.split(' ')[0];
    assert.equal(res.status, 302, name);
    assert.equal(res.headers.get('Location'), `${WIZARD}#copilot=${value}`, name);
    assert.doesNotMatch(res.headers.get('content-type') ?? '', /json/, name);
    assert.match(setCookies(res).join(';'), /Max-Age=0/i, `${name}: cookie cleared`);
    assert.doesNotMatch(res.headers.get('Location'), /alice|c0de|proj|ghu_/, name);
  }
});

test('callback: the exchange failing (network) = 302 #copilot=failed, logged with a fixed code only', async () => {
  const h = relay();
  const s = await stateOf(h);
  const broken = createApp({ fetch: async (url) => { if (String(url).includes('/login/oauth/access_token')) throw new Error('boom ghu_secret'); return new Response('{}', { status: 500 }); }, kv: h.kv, sink: console, sleep: async () => {}, limits: { general: async () => true } });
  const { result: res, lines } = await captureConsole(async () => broken(new Request(`https://api.example.test/api/copilot/callback?code=c0de&state=${encodeURIComponent(s.state)}`, { headers: { Cookie: s.cookie, 'CF-Connecting-IP': '203.0.113.9' } }), h.env));
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('Location'), `${WIZARD}#copilot=failed`);
  assert.doesNotMatch(res.headers.get('content-type') ?? '', /json/);
  assert.doesNotMatch(lines.join('\n'), /ghu_secret|boom/);
  assert.match(setCookies(res).join(';'), /Max-Age=0/i);
});

test('status: record exists -> {authorized:true}; none -> false; foreign repo 403; no session 401; relay off 404; no secrets in the answer', async () => {
  const h = relay();
  const { token } = await signIn(h);
  const ask = (t, repo = 'alice/proj') => h.req('GET', `/api/copilot/status?repo=${encodeURIComponent(repo)}`, { token: t });
  const none = await ask(token);
  assert.equal(none.status, 200);
  assert.deepEqual(await none.json(), { authorized: false });
  await authorize(h);
  const yes = await ask(token);
  assert.equal(yes.status, 200);
  const text = await yes.text();
  assert.deepEqual(JSON.parse(text), { authorized: true });
  assert.doesNotMatch(text, /ghu_|ghr_|alice/);
  assert.equal((await ask(token, 'mallory/proj')).status, 403);
  assert.equal((await ask(token, 'not a repo')).status, 400);
  assert.equal((await h.req('GET', '/api/copilot/status?repo=alice%2Fproj', {})).status, 401);
  const off = relay({}, {}, {});
  assert.equal((await off.req('GET', '/api/copilot/status?repo=alice%2Fproj', { token })).status, 404);
});
