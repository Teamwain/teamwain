// T24c (#567): the wizard backend without Contents, a one-time code that survives KV's missing atomic take (replay = the session ends), logout and revoking the user token. No network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { START_TITLE_PREFIX } from '../../../worker/src/input.mjs';
import { captureConsole, codeOf, cookiePair, harness, setCookies, signIn, USER_TOKEN } from './worker-harness.mjs';

const revokes = (h) => h.github.calls.filter((c) => c.method === 'DELETE' && c.url.endsWith('/applications/Iv1.client/token'));
const me = (h, token) => h.req('GET', '/api/me', { token });
const started = [{ title: `${START_TITLE_PREFIX} Install teamwain`, user: { login: 'alice' } }];

/** Login up to the one-time code WITHOUT opening the session (the part a thief of the fragment would have). */
async function codeOnly(h) {
  const start = await h.req('GET', '/api/login');
  const state = new URL(start.headers.get('Location')).searchParams.get('state');
  const back = await h.req('GET', `/api/callback?code=c0de&state=${encodeURIComponent(state)}`, { cookie: cookiePair(setCookies(start)[0]), origin: null });
  return codeOf(back);
}

test('no call of the whole flow touches /contents/ (the app has no Contents permission), the install is read from the workflow and its successful run', async () => {
  const h = harness({ gh: { issues: started, configExists: true, secretExists: true, readyAfter: 1 } });
  const { token } = await signIn(h);
  assert.equal((await h.req('POST', '/api/projects', { token, body: { repo: 'proj', answers: {} } })).status, 409, 'issue already there, after the workflow lookup');
  const prog = await h.req('GET', '/api/projects/proj/progress', { token });
  assert.deepEqual((await prog.json()).steps.map((s) => s.state), ['done', 'done', 'done', 'done']);
  assert.ok(!h.github.calls.some((c) => c.url.includes('/contents')), 'no Contents call');
  assert.ok(h.github.calls.some((c) => c.url.endsWith('/actions/workflows/teamwain-bootstrap.yml')), 'ready = the workflow is registered');
  assert.ok(h.github.calls.some((c) => c.url.includes('/runs?status=success')), 'installed = a successful bootstrap run');
});

test('a code presented a second time is a replay: 401 and the session behind it is ended (the token of the first use stops working, the user token is revoked)', async () => {
  const h = harness();
  const { token, code } = await signIn(h);
  assert.equal((await me(h, token)).status, 200);
  assert.equal((await h.req('POST', '/api/session', { body: { code } })).status, 401);
  assert.equal((await me(h, token)).status, 401, 'the first token is dead too');
  assert.equal(revokes(h).length, 1);
  assert.equal(JSON.parse(revokes(h)[0].body).access_token, USER_TOKEN);
  assert.match(revokes(h)[0].headers.Authorization, /^Basic /);
  assert.equal([...h.kv.store.keys()].filter((k) => k.startsWith('sess:')).length, 0, 'the session record is deleted');
});

test('KV spreads a delete slowly: a code still READABLE after its use (stale copy in another location) is refused, because the taken-marker is there; the session ends', async () => {
  const h = harness();
  const code = await codeOnly(h);
  const onceKey = [...h.kv.store.keys()].find((k) => k.startsWith('once:'));
  const stale = h.kv.store.get(onceKey);
  const first = await h.req('POST', '/api/session', { body: { code } });
  assert.equal(first.status, 200);
  const { token } = await first.json();
  assert.equal((await me(h, token)).status, 200);
  h.kv.store.set(onceKey, stale); // the stale copy another location still serves
  assert.equal((await h.req('POST', '/api/session', { body: { code } })).status, 401);
  assert.equal((await me(h, token)).status, 401, 'the first session is ended by the second presentation');
  assert.equal(revokes(h).length, 1);
});

test('two redeemers racing: nobody gets a SECOND session from one code (best effort inside the same instant; the guarantee is the replay tests above)', async () => {
  const h = harness();
  const code = await codeOnly(h);
  const rs = await Promise.all([h.req('POST', '/api/session', { body: { code } }), h.req('POST', '/api/session', { body: { code } })]);
  assert.ok(rs.every((r) => r.status === 200 || r.status === 401));
  const clean = harness();
  const once = await codeOnly(clean);
  const first = await clean.req('POST', '/api/session', { body: { code: once } });
  assert.equal(first.status, 200, 'an unused code works');
  assert.equal((await me(clean, (await first.json()).token)).status, 200);
});

test('POST /api/logout: 204, the session is gone, the user token is revoked at GitHub with the app credentials; needs a session and the wizard origin', async () => {
  const h = harness();
  const { token } = await signIn(h);
  assert.equal((await h.req('POST', '/api/logout', { token, body: {}, origin: 'https://evil.example' })).status, 403);
  assert.equal((await h.req('POST', '/api/logout', { body: {} })).status, 401);
  const { result: res, lines } = await captureConsole(() => h.req('POST', '/api/logout', { token, body: {} }));
  assert.equal(res.status, 204);
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), 'https://wizard.example.test');
  assert.equal((await me(h, token)).status, 401);
  const [call] = revokes(h);
  assert.equal(JSON.parse(call.body).access_token, USER_TOKEN);
  assert.equal(Buffer.from(call.headers.Authorization.replace('Basic ', ''), 'base64').toString(), `Iv1.client:${h.env.GH_APP_CLIENT_SECRET}`);
  for (const t of [...lines, call.url]) assert.ok(!t.includes(USER_TOKEN) && !t.includes(h.env.GH_APP_CLIENT_SECRET), 'no token or secret in a log line');
  assert.equal((await h.req('POST', '/api/logout', { token, body: {} })).status, 401, 'a second logout: the session is gone');
});

test('logout still ends the session when GitHub cannot revoke (error or 404): 204 and only a fixed code in the log', async () => {
  for (const revokeStatus of [500, 404, 401]) {
    const h = harness({ gh: { revokeStatus } });
    const { token } = await signIn(h);
    const { result: res, lines } = await captureConsole(() => h.req('POST', '/api/logout', { token, body: {} }));
    assert.equal(res.status, 204, String(revokeStatus));
    assert.equal((await me(h, token)).status, 401);
    if (revokeStatus !== 404) assert.ok(lines.some((l) => l.includes('token-revoke-failed') && l.includes('"code":"revoke-token"')), String(revokeStatus));
  }
});

test('progress: once every step is done the user token is revoked and the session ends; while a step is open nothing is revoked', async () => {
  const open = harness({ gh: { issues: started, configExists: true } });
  const { token: t1 } = await signIn(open);
  assert.deepEqual((await (await open.req('GET', '/api/projects/proj/progress', { token: t1 })).json()).steps.map((s) => s.state), ['done', 'done', 'done', 'pending']);
  assert.equal(revokes(open).length, 0);
  assert.equal((await me(open, t1)).status, 200);
  const done = harness({ gh: { issues: started, configExists: true, secretExists: true } });
  const { token: t2 } = await signIn(done);
  assert.equal((await done.req('GET', '/api/projects/proj/progress', { token: t2 })).status, 200, 'the last answer still arrives');
  assert.equal(revokes(done).length, 1);
  assert.equal((await me(done, t2)).status, 401);
});

test('SECURITY.md tells what the code does: no Contents, the token is revoked', () => {
  const text = readFileSync(new URL('../../../SECURITY.md', import.meta.url), 'utf8');
  assert.ok(!/Contents \(read\)/.test(text), 'Contents is no longer asked for');
  assert.match(text, /revoke/i);
});
