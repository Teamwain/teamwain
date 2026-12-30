// Wizard backend (worker/, T28d #468): sign-in, OAuth state (CSRF), one-time code -> Bearer session (no session cookie, review of #473), install link, config.
// No network: GitHub is faked (worker-harness.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { captureConsole, codeOf, cookiePair, harness, setCookies, signIn, USER_TOKEN } from './worker-harness.mjs';

async function startLogin(h) {
  const res = await h.req('GET', '/api/login');
  return { res, state: new URL(res.headers.get('Location')).searchParams.get('state'), cookie: cookiePair(setCookies(res)[0]) };
}

test('login redirects to GitHub with a random state and the fixed callback; the state cookie is HttpOnly, Secure, SameSite=Lax', async () => {
  const h = harness();
  const { res, state, cookie } = await startLogin(h);
  assert.equal(res.status, 302);
  const to = new URL(res.headers.get('Location'));
  assert.equal(to.origin + to.pathname, 'https://github.com/login/oauth/authorize');
  assert.equal(to.searchParams.get('redirect_uri'), 'https://api.example.test/api/callback');
  assert.ok(state.length >= 40);
  assert.notEqual(state, (await startLogin(h)).state);
  assert.match(setCookies(res)[0], /^__Host-tw_state=.+; Max-Age=600; Path=\/; Secure; HttpOnly; SameSite=Lax$/);
  assert.ok(cookie.includes(state), 'the cookie carries the state (signed)');
});

test('T92v: another account - GitHub asks which one, everything else is the same; no other word is taken', async () => {
  const h = harness(); const to = async (path) => new URL((await h.req('GET', path)).headers.get('Location')).searchParams;
  const [plain, other] = [await to('/api/login'), await to('/api/login?account=other')];
  assert.equal(plain.get('prompt'), null); assert.equal(other.get('prompt'), 'select_account');
  for (const p of [plain, other]) { p.delete('state'); p.delete('prompt'); } assert.equal(other.toString(), plain.toString());
  for (const word of ['', 'jana', 'other2', 'https://example.com']) { const res = await h.req('GET', `/api/login?account=${encodeURIComponent(word)}`); assert.deepEqual([res.status, await res.json()], [400, { error: 'account' }], word); }
});

test('callback with a wrong state = 400 and no session (no token exchange happens)', async () => {
  const h = harness();
  const { cookie } = await startLogin(h);
  const res = await h.req('GET', '/api/callback?code=c0de&state=forged', { cookie, origin: null });
  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), { error: 'bad-state' });
  assert.equal(res.headers.get('Location'), null);
  assert.equal(h.kv.store.size, 0, 'no session, no one-time code');
  assert.ok(!h.github.calls.some((c) => c.url.includes('access_token')));
});

// Flips the FIRST character of the signature: the last base64url character of a 32-byte HMAC carries 2 padding bits that decoding ignores,
// so changing it (A<->B) can leave the signature valid (a flaky CI failure on #473).
const tamperSignature = (pair) => { const at = pair.lastIndexOf('.') + 1; return pair.slice(0, at) + (pair[at] === 'x' ? 'y' : 'x') + pair.slice(at + 1); };

test('callback without the state cookie, with a tampered cookie or with an expired one = 400', async () => {
  const h = harness();
  const { state, cookie } = await startLogin(h);
  const q = `/api/callback?code=c0de&state=${encodeURIComponent(state)}`;
  assert.equal((await h.req('GET', q, { origin: null })).status, 400);
  assert.equal((await h.req('GET', q, { cookie: tamperSignature(cookie), origin: null })).status, 400);
  assert.equal((await h.req('GET', '/api/callback?code=c0de', { cookie, origin: null })).status, 400);
  const late = harness();
  const s = await startLogin(late);
  const realNow = Date.now;
  Date.now = () => realNow() + 601_000;
  try { assert.equal((await late.req('GET', `/api/callback?code=c0de&state=${encodeURIComponent(s.state)}`, { cookie: s.cookie, origin: null })).status, 400); } finally { Date.now = realNow; }
});

test('callback with the right state: no session cookie, redirect to the FIXED wizard address with a one-time code in the fragment; KV holds ciphertext only', async () => {
  const h = harness();
  const { state, cookie } = await startLogin(h);
  const res = await h.req('GET', `/api/callback?code=c0de&state=${encodeURIComponent(state)}&return_to=https://evil.example`, { cookie, origin: null });
  assert.equal(res.status, 302);
  const to = new URL(res.headers.get('Location'));
  assert.equal(to.origin + to.pathname + to.search, 'https://wizard.example.test/wizard/');
  const code = codeOf(res);
  assert.match(code, /^[A-Za-z0-9_-]{43}$/);
  assert.deepEqual(setCookies(res).map((c) => c.split('=')[0]), ['__Host-tw_state'], 'only the state cookie is cleared; no session cookie');
  assert.match(setCookies(res)[0], /Max-Age=0/);
  assert.equal(h.kv.store.size, 2, 'the session and the one-time code');
  for (const [k, v] of h.kv.store) {
    assert.ok(!k.includes(code) && !v.includes(code), 'the code is stored under its hash only');
    assert.ok(!v.includes(USER_TOKEN) && !v.includes('alice'), 'KV holds ciphertext only');
  }
});

test('POST /api/session: the code gives a Bearer token once; a second use, an expired, unknown or malformed code = 401 / 400', async () => {
  const h = harness();
  const { token, code, opened } = await signIn(h);
  assert.equal(opened.status, 200);
  assert.ok(token && !token.includes(code), 'the token is not the code');
  assert.equal(opened.headers.get('Access-Control-Allow-Origin'), 'https://wizard.example.test');
  assert.equal(opened.headers.get('Access-Control-Allow-Credentials'), null);
  assert.equal(opened.headers.get('Cache-Control'), 'no-store');
  assert.equal((await h.req('POST', '/api/session', { body: { code } })).status, 401, 'a code works once');
  assert.equal((await h.req('POST', '/api/session', { body: { code: 'A'.repeat(43) } })).status, 401);
  for (const b of [{ code: 'short' }, { code: 42 }, {}, { code, extra: 1 }]) assert.equal((await h.req('POST', '/api/session', { body: b })).status, 400);
  assert.equal((await h.req('POST', '/api/session', { body: { code }, origin: 'https://evil.example' })).status, 403, 'only from the wizard page');
  const late = harness();
  const s = await startLogin(late);
  const back = await late.req('GET', `/api/callback?code=c0de&state=${encodeURIComponent(s.state)}`, { cookie: s.cookie, origin: null });
  const realNow = Date.now;
  Date.now = () => realNow() + 61_000;
  try { assert.equal((await late.req('POST', '/api/session', { body: { code: codeOf(back) } })).status, 401, 'an expired code'); } finally { Date.now = realNow; }
});

test('the one-time code shows up only in the fragment of the redirect: in no log line, no other response, no header and no request to GitHub', async () => {
  const h = harness();
  const { result, lines } = await captureConsole(async () => {
    const r = await signIn(h);
    const me = await h.req('GET', '/api/me', { token: r.token });
    return { ...r, me };
  });
  const { code, opened, me } = result;
  const texts = [lines.join('\n'), await opened.clone().text(), await me.text(), ...[opened, me].flatMap((r) => [...r.headers.values()]), ...h.github.calls.map((c) => `${c.url} ${c.body ?? ''} ${JSON.stringify(c.headers)}`)];
  for (const t of texts) assert.ok(!t.includes(code), 'code leaked');
});

test('GET /api/me: 401 without a Bearer, with a forged one, one of another SESSION_KEY or a cookie; {login} with a valid one', async () => {
  const h = harness();
  assert.equal((await h.req('GET', '/api/me')).status, 401);
  const { token } = await signIn(h);
  const ok = await h.req('GET', '/api/me', { token });
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { login: 'alice', uid: 1 });
  assert.equal(ok.headers.get('Access-Control-Allow-Origin'), 'https://wizard.example.test');
  assert.equal(ok.headers.get('Access-Control-Allow-Credentials'), null, 'no credentials mode: the session is a header');
  assert.equal((await h.req('GET', '/api/me', { token: token.replace(/^(.)/, (c) => (c === 'x' ? 'y' : 'x')) })).status, 401);
  assert.equal((await h.req('GET', '/api/me', { token: `${token.split('.')[0]}.AAAA` })).status, 401);
  assert.equal((await h.req('GET', '/api/me', { cookie: `__Host-tw_s=${token}` })).status, 401, 'a cookie is not a session');
  const other = harness();
  assert.equal((await other.req('GET', '/api/me', { token })).status, 401, 'a token signed with another SESSION_KEY');
});

test('a session expires with the user token (8 h at most)', async () => {
  const h = harness();
  const { token } = await signIn(h);
  const realNow = Date.now;
  Date.now = () => realNow() + 8 * 3600_000 + 5000;
  try { assert.equal((await h.req('GET', '/api/me', { token })).status, 401); } finally { Date.now = realNow; }
});

test('GET /api/install: the install page of the app with the account and ONE repository preselected and our state; the callback accepts that state', async () => {
  const h = harness();
  const res = await h.req('GET', '/api/install?target=1&repo=4242', { origin: null });
  assert.equal(res.status, 302);
  const to = new URL(res.headers.get('Location'));
  assert.equal(to.origin + to.pathname, 'https://github.com/apps/teamwain-wizard/installations/new/permissions');
  assert.equal(to.searchParams.get('suggested_target_id'), '1');
  assert.deepEqual(to.searchParams.getAll('repository_ids[]'), ['4242']);
  const state = to.searchParams.get('state');
  assert.ok(state.length >= 40);
  const back = await h.req('GET', `/api/callback?code=c0de&installation_id=77&setup_action=install&state=${encodeURIComponent(state)}`, { cookie: cookiePair(setCookies(res)[0]), origin: null });
  assert.equal(back.status, 302);
  assert.ok(codeOf(back));
  for (const q of ['?repo=4242', '?target=', '?target=x', '?target=x&repo=1', '?target=1&repo=0', '?target=1&repo=', '?target=1&repo=x', '?target=1&repo=1%26repository_ids[]%3D2']) assert.equal((await h.req('GET', `/api/install${q}`, { origin: null })).status, 400, q);
  const noState = await h.req('GET', '/api/callback?code=c0de&installation_id=77&setup_action=install', { origin: null });
  assert.equal(noState.status, 400, 'an install callback without our state is refused like any other');
});

test('callback of an UPDATED installation without our state: back to the fixed wizard page, no code exchange, no session; any other action stays refused', async () => {
  const h = harness();
  const res = await h.req('GET', '/api/callback?code=c0de&installation_id=77&setup_action=update&return_to=https://evil.example', { origin: null });
  assert.equal(res.status, 302);
  const wizard = res.headers.get('Location');
  assert.equal(new URL(wizard).origin, 'https://wizard.example.test');
  assert.ok(!wizard.includes('#') && !wizard.includes('code') && !wizard.includes('evil'), 'no one-time code and nothing of the query');
  assert.equal(h.github.calls.length, 0, 'GitHub is not called: the code is ignored');
  assert.ok(setCookies(res).length === 1, 'the state cookie is cleared');
  // with our state: without a code = back to the wizard; with a code = an ordinary sign-in
  for (const [code, signedIn] of [['', false], ['&code=c0de', true]]) {
    const start = await h.req('GET', '/api/install?target=1', { origin: null });
    const state = encodeURIComponent(new URL(start.headers.get('Location')).searchParams.get('state'));
    const back = await h.req('GET', `/api/callback?setup_action=update&state=${state}${code}`, { cookie: cookiePair(setCookies(start)[0]), origin: null });
    assert.equal(back.status, 302);
    assert.equal(back.headers.get('Location').includes('#code='), signedIn);
  }
  for (const a of ['', '&setup_action=install', '&setup_action=updated', '&setup_action=request']) assert.equal((await h.req('GET', `/api/callback?code=c0de${a}`, { origin: null })).status, 400, a);
});

test('GET /api/install without `repo` (T43, a private repository the app cannot see yet): the account preselected, NO repository_ids[] (the person picks it on GitHub), our state; the callback accepts it', async () => {
  const h = harness();
  const res = await h.req('GET', '/api/install?target=1', { origin: null });
  assert.equal(res.status, 302);
  const to = new URL(res.headers.get('Location'));
  assert.equal(to.origin + to.pathname, 'https://github.com/apps/teamwain-wizard/installations/new/permissions');
  assert.equal(to.searchParams.get('suggested_target_id'), '1');
  assert.deepEqual(to.searchParams.getAll('repository_ids[]'), []);
  assert.deepEqual([...to.searchParams.keys()].sort(), ['state', 'suggested_target_id']);
  const back = await h.req('GET', `/api/callback?code=c0de&installation_id=77&setup_action=install&state=${encodeURIComponent(to.searchParams.get('state'))}`, { cookie: cookiePair(setCookies(res)[0]), origin: null });
  assert.equal(back.status, 302);
  assert.ok(codeOf(back));
});

test('CORS: only the wizard origin gets the headers; a preflight from elsewhere = 403', async () => {
  const h = harness();
  const pre = await h.req('OPTIONS', '/api/projects');
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get('Access-Control-Allow-Origin'), 'https://wizard.example.test');
  assert.equal(pre.headers.get('Access-Control-Allow-Headers'), 'Authorization, Content-Type');
  assert.equal(pre.headers.get('Access-Control-Allow-Credentials'), null);
  assert.equal((await h.req('OPTIONS', '/api/projects', { origin: 'https://evil.example' })).status, 403);
  const me = await h.req('GET', '/api/me', { origin: 'https://evil.example' });
  assert.equal(me.headers.get('Access-Control-Allow-Origin'), null);
});

test('limit per IP: a refused limiter = 429 before any route runs', async () => {
  const h = harness({ limits: { general: false } });
  const res = await h.req('GET', '/api/login');
  assert.equal(res.status, 429);
  assert.equal(h.github.calls.length, 0);
});

test('missing or placeholder config = 500; the log names the variables, never a value', async () => {
  const h = harness({ env: { SESSION_KEY: '', GH_APP_ID: 'SET_GH_APP_ID' } });
  const { result, lines } = await captureConsole(() => h.req('GET', '/api/me'));
  assert.equal(result.status, 500);
  assert.match(lines.join('\n'), /"missing":\["GH_APP_ID","SESSION_KEY"\]/);
  assert.ok(!lines.join('\n').includes(h.env.GH_APP_CLIENT_SECRET));
});

test('a short SESSION_KEY is refused (500 session-key), not used', async () => {
  const h = harness({ env: { SESSION_KEY: Buffer.from('short').toString('base64') } });
  const res = await h.req('GET', '/api/login');
  assert.equal(res.status, 500);
  assert.deepEqual(await res.json(), { error: 'session-key' });
});

test('the logger prints only the allow-listed fields (event, route, status, code, config names)', async () => {
  const { makeLog } = await import('../../../worker/src/log.mjs');
  const lines = [];
  const log = makeLog({ log: (l) => lines.push(l) }, 'secret');
  log('secret-written', { status: 204, token: 'VALUE-1', body: { token: 'VALUE-2' }, code: 'has a space VALUE-3', missing: ['SESSION_KEY', 'value VALUE-4'] });
  log('Bad Event VALUE-5', { status: '204 VALUE-6' });
  assert.deepEqual(lines.map((l) => JSON.parse(l)), [{ evt: 'secret-written', route: 'secret', status: 204, missing: ['SESSION_KEY'] }, { evt: 'event', route: 'secret' }]);
  assert.ok(!lines.join('').includes('VALUE'));
});

test('the person refuses on GitHub (or no code comes): back to the FIXED wizard address with one of two fixed words, nothing of the query, no session', async () => {
  for (const [query, word] of [['error=access_denied&error_description=The+user+has+denied', 'denied'], ['error=application_suspended', 'failed'], ['error=%3Cscript%3E&return_to=https://evil.example', 'failed'], ['', 'failed'], [`code=${'x'.repeat(201)}`, 'failed']]) {
    const h = harness();
    const { state, cookie } = await startLogin(h);
    const { result: res, lines } = await captureConsole(() => h.req('GET', `/api/callback?${query}&state=${encodeURIComponent(state)}`, { cookie, origin: null }));
    assert.equal(res.status, 302, query);
    assert.equal(res.headers.get('Location'), `https://wizard.example.test/wizard/#signin=${word}`);
    assert.match(setCookies(res)[0], /^__Host-tw_state=; Max-Age=0/, 'the state is used up');
    assert.equal(h.kv.store.size, 0);
    assert.ok(!h.github.calls.some((c) => c.url.includes('access_token')));
    assert.doesNotMatch(lines.join(), /script|evil|application_suspended|user/);
  }
});

test('a refusal without our state stays a 400: nobody else can send a person to the wizard with a message', async () => {
  const h = harness();
  const res = await h.req('GET', '/api/callback?error=access_denied&state=forged', { origin: null });
  assert.deepEqual([res.status, res.headers.get('Location')], [400, null]);
});
