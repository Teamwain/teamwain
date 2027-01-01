// T92n (#1042): the wizard lets in only invited people. The real migration and the real SQL on SQLite; GitHub and KV are the fakes of the harness.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { createApp, WITHOUT_INVITE } from '../../../worker/src/app.mjs';
import { captureConsole, harness, ORIGIN, signIn, USER_ID } from './worker-harness.mjs';

const { DatabaseSync } = await import('node:sqlite');
const MIGRATIONS = new URL('../../../worker/migrations/', import.meta.url);
const APP = readFileSync(new URL('../../../worker/src/app.mjs', import.meta.url), 'utf8');
const NOW = Date.UTC(2026, 11, 24, 18), DAY = 24 * 3600_000;
const iso = (ms) => new Date(ms).toISOString();
const newCode = () => randomBytes(32).toString('base64url');
const hash = (code) => createHash('sha256').update(code).digest('base64url');

function database() {
  const sqlite = new DatabaseSync(':memory:');
  for (const f of readdirSync(MIGRATIONS).sort()) sqlite.exec(readFileSync(new URL(f, MIGRATIONS), 'utf8'));
  const db = { asked: 0, down: false, prepare: (sql) => ({ bind: (...v) => {
    const go = (fn) => async () => { db.asked += 1; if (db.down) throw new Error('D1_ERROR: secret detail'); return fn(sqlite.prepare(sql)); };
    return { first: go((s) => s.get(...v) ?? null), run: go((s) => ({ meta: { changes: Number(s.run(...v).changes) } })) };
  } }) };
  const invite = ({ id = randomBytes(4).toString('hex'), code = newCode(), expires = NOW + 14 * DAY } = {}) => {
    sqlite.prepare('INSERT INTO invitations (id, email, code_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?)').run(id, `${id}@example.com`, hash(code), iso(NOW), iso(expires));
    return { id, code };
  };
  return { db, sqlite, invite, row: (id) => ({ ...sqlite.prepare('SELECT * FROM invitations WHERE id = ?').get(id) }), revoke: (id) => sqlite.prepare('UPDATE invitations SET revoked_at = ? WHERE id = ?').run(iso(NOW), id) };
}

/** A ready app with the gate on; `st.now` moves the clock, `st.invite` = the limit of attempts, `st.uid` = the account GitHub says. */
function setup(env = {}, st = {}) {
  const d = database();
  const h = harness({ env: { INVITES: 'on', INVITES_DB: d.db, HANDOVER: 'on', DESK: 'on', RUNNER_REG: 'on', COPILOT_RELAY: 'on', ...env } });
  const state = { now: NOW, uid: USER_ID, keys: [], ...st };
  const fetch = async (url, init) => (new URL(url).pathname === '/user' ? new Response(JSON.stringify({ login: 'alice', id: state.uid }), { status: 200, headers: { 'Content-Type': 'application/json' } }) : h.github.fetch(url, init));
  const app = createApp({ fetch, kv: h.kv, sink: console, sleep: async () => {}, now: () => state.now, limits: { general: async () => true, desk: async () => true, invite: async (key) => { state.keys.push(key); return state.invite?.(key) ?? true; } } });
  const req = (method, path, { body, token, cookie, origin = ORIGIN } = {}) => app(new Request(`https://api.example.test${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body),
    headers: { 'CF-Connecting-IP': '203.0.113.9', ...(origin && { Origin: origin }), ...(cookie && { Cookie: cookie }), ...(token && { Authorization: `Bearer ${token}` }), ...(body !== undefined && { 'Content-Type': 'application/json' }) } }), h.env);
  return { ...h, ...d, app, req, state };
}
const answer = async (res) => [res.status, res.status === 204 ? null : await res.json()];
const accept = async (h, token, code) => answer(await h.req('POST', '/api/invite', { token, body: { code } }));
const NO = [403, { error: 'not-invited' }], BAD = [403, { error: 'invite-invalid' }], IN = [200, { invited: true }];

/** Every route with a session, by its id in app.mjs. A new route has to be added here, or the first test fails. */
const ROUTES = {
  invite: ['POST', '/api/invite', { code: 'x' }], me: ['GET', '/api/me'], mine: ['GET', '/api/mine'], logout: ['POST', '/api/logout', {}], projects: ['POST', '/api/projects', { repo: 'alice/proj', answers: {} }], make: ['POST', '/api/make', { repo: 'proj' }],
  handover: ['POST', '/api/projects/proj/handover', {}], 'handover-end': ['DELETE', '/api/projects/proj/handover', {}], progress: ['GET', '/api/projects/proj/progress'], lookup: ['GET', '/api/projects/proj/lookup'],
  'runner-reg': ['POST', '/api/runner/registration-token', {}], 'copilot-start': ['POST', '/api/copilot/authorize', {}], 'copilot-revoke': ['DELETE', '/api/copilot/authorize', {}], 'copilot-status': ['GET', '/api/copilot/status'],
  'desk-open': ['POST', '/api/desk/open', {}], 'desk-overview': ['GET', '/api/desk/overview'], 'desk-approve': ['POST', '/api/desk/approve', {}], 'desk-return': ['POST', '/api/desk/return', {}], 'desk-idea': ['POST', '/api/desk/idea', {}], 'desk-change': ['GET', '/api/desk/changes/7'],
};
/** Without a session: the sign-in itself, what GitHub comes back with, and a workflow with its own proof (OIDC). */
const NO_SESSION = ['login', 'install', 'callback', 'session', 'version', 'copilot-go', 'copilot-callback', 'copilot-assign'];

describe('invitations: the gate', () => {
  test('every route is known to this test, and an uninvited person gets nowhere but to the few open ones', async () => {
    const ids = new Set([...APP.matchAll(/\{ id: '([a-z-]+)'/g)].map((m) => m[1]));
    for (const id of ['progress', 'lookup']) ids.add(id); // `id: m[2]`
    assert.deepEqual([...ids].sort(), [...Object.keys(ROUTES), ...NO_SESSION].sort());
    const h = setup();
    for (const [id, [method, path, body]] of Object.entries(ROUTES)) {
      const { token } = await signIn(h); // a new one each time: `logout` ends it
      const before = h.github.calls.length;
      const got = await answer(await h.req(method, path, { token, body }));
      if (WITHOUT_INVITE.includes(id)) assert.notDeepEqual(got, NO, id);
      else { assert.deepEqual(got, NO, id); assert.equal(h.github.calls.length, before, `${id}: nothing was asked at GitHub`); }
    }
    assert.deepEqual([...WITHOUT_INVITE].sort(), ['copilot-revoke', 'handover-end', 'invite', 'logout', 'me'], 'only what takes access away or tells who you are');
  });

  test('off = as before: the route does not exist, the database is not asked, the answers are the same', async () => {
    for (const INVITES of [undefined, 'off']) {
      const h = setup({ INVITES }); const { token } = await signIn(h);
      assert.deepEqual(await answer(await h.req('GET', '/api/me', { token })), [200, { login: 'alice', uid: 1 }]);
      assert.equal((await h.req('GET', '/api/projects/proj/lookup', { token })).status, 200);
      assert.equal((await h.req('POST', '/api/invite', { token, body: { code: newCode() } })).status, 404);
      assert.equal(h.db.asked, 0);
    }
  });

  test('a typo in the switch closes, a missing or silent database closes too, and its message stays inside', async () => {
    for (const INVITES of ['On', 'true', '']) { const h = setup({ INVITES }); const { token } = await signIn(h); assert.deepEqual(await answer(await h.req('GET', '/api/projects/proj/lookup', { token })), NO, INVITES); }
    for (const broken of [(h) => { h.db.down = true; }, (h) => { delete h.env.INVITES_DB; }]) {
      const h = setup(); const { token } = await signIn(h); broken(h);
      for (const [method, path, body] of [ROUTES.lookup, ROUTES.me, ROUTES.invite, ROUTES['desk-overview']]) {
        const { result, lines } = await captureConsole(async () => answer(await h.req(method, path, { token, body })));
        assert.deepEqual(result, [503, { error: 'invites-unavailable' }], path);
        assert.doesNotMatch(lines.join('\n'), /secret detail/);
      }
    }
  });

  test('accepted: in with the next request and after the end of the invitation; taken back: out with the next request', async () => {
    const h = setup(); const { id, code } = h.invite(); const { token } = await signIn(h);
    assert.deepEqual(await answer(await h.req('GET', '/api/me', { token })), [200, { login: 'alice', uid: 1, invited: false }]);
    assert.deepEqual(await accept(h, token, code), IN);
    assert.deepEqual([h.row(id).github_id, h.row(id).redeemed_at], [USER_ID, iso(NOW)]);
    h.state.now = NOW + 4 * 3600_000;
    h.sqlite.prepare('UPDATE invitations SET expires_at = ?').run(iso(NOW - DAY));
    assert.deepEqual(await answer(await h.req('GET', '/api/me', { token })), [200, { login: 'alice', uid: 1, invited: true }]);
    assert.equal((await h.req('GET', '/api/projects/proj/lookup', { token })).status, 200);
    h.revoke(id);
    assert.deepEqual(await answer(await h.req('GET', '/api/projects/proj/lookup', { token })), NO);
    assert.deepEqual(await accept(h, token, code), BAD, 'the same link does not open it again');
  });

  test('the same name with another account number is another person', async () => {
    const h = setup(); const { code } = h.invite();
    await accept(h, (await signIn(h)).token, code);
    h.state.uid = 2;
    const { token } = await signIn(h);
    assert.deepEqual(await answer(await h.req('GET', '/api/projects/proj/lookup', { token })), NO);
  });
});

describe('invitations: accepting', () => {
  test('unknown, expired, withdrawn, used and badly shaped codes have one answer and change nothing', async () => {
    const h = setup(); const { token } = await signIn(h);
    const old = h.invite({ expires: NOW }), back = h.invite(), used = h.invite();
    h.revoke(back.id);
    h.sqlite.prepare('UPDATE invitations SET github_id = 9, redeemed_at = ? WHERE id = ?').run(iso(NOW), used.id);
    const before = h.sqlite.prepare('SELECT * FROM invitations').all();
    for (const code of [newCode(), old.code, back.code, used.code, '', 'x', hash(h.invite({ id: 'fresh' }).code), `${newCode()}a`]) assert.deepEqual(await accept(h, token, code), BAD);
    h.sqlite.prepare("DELETE FROM invitations WHERE id = 'fresh'").run();
    assert.deepEqual(h.sqlite.prepare('SELECT * FROM invitations').all(), before);
    for (const body of [{}, { code: 5 }, { code: newCode(), email: 'x' }]) assert.deepEqual(await answer(await h.req('POST', '/api/invite', { token, body })), [400, { error: 'code' }]);
  });

  test('of two people with one link exactly one gets in; one person with two links uses up one', async () => {
    const h = setup(); const { id, code } = h.invite();
    const first = await signIn(h); h.state.uid = 2; const second = await signIn(h);
    const got = await Promise.all([accept(h, first.token, code), accept(h, second.token, code)]);
    assert.deepEqual(got.map(([s]) => s).sort(), [200, 403]);
    assert.ok([1, 2].includes(h.row(id).github_id));
    const g = setup(); const a = g.invite(), b = g.invite(); const { token } = await signIn(g);
    assert.deepEqual(await Promise.all([accept(g, token, a.code), accept(g, token, b.code)]), [IN, IN]);
    assert.equal([a, b].filter((x) => g.row(x.id).github_id === null).length, 1, 'the other link stays for somebody else');
    assert.deepEqual(await accept(g, token, newCode()), IN, 'who is in stays in');
  });

  test('its own limit, per IP and per person, before the database is touched; needs the page of the wizard', async () => {
    for (const blocked of ['ip:203.0.113.9', `u:${USER_ID}`]) {
      const h = setup({}, { invite: (key) => key !== blocked }); const { id, code } = h.invite(); const { token } = await signIn(h);
      assert.deepEqual(await accept(h, token, code), [429, { error: 'rate-limited' }]);
      assert.equal(h.row(id).github_id, null);
    }
    const h = setup(); const { id, code } = h.invite(); const { token } = await signIn(h);
    assert.equal((await h.req('POST', '/api/invite', { token, body: { code }, origin: 'https://evil.example' })).status, 403);
    assert.equal((await h.req('POST', '/api/invite', { body: { code } })).status, 401);
    assert.equal(h.row(id).github_id, null);
  });

  test('nothing about the person or the code gets into the log', async () => {
    const h = setup(); const { code } = h.invite(); const bad = newCode(); const { token } = await signIn(h);
    const { lines } = await captureConsole(async () => { await accept(h, token, bad); await h.req('GET', '/api/projects/proj/lookup', { token }); await accept(h, token, code); });
    assert.deepEqual(lines.map((l) => JSON.parse(l).evt), ['invite-refused', 'not-invited', 'invite-accepted']);
    for (const secret of [bad, code, hash(code), 'alice', 'ida@example.com', 'proj', token]) assert.ok(!lines.join('\n').includes(secret), secret);
  });

  test('the table keeps its promises by itself', () => {
    const h = setup(); const a = h.invite(), b = h.invite();
    const set = (id, uid, at) => h.sqlite.prepare('UPDATE invitations SET github_id = ?, redeemed_at = ? WHERE id = ?').run(uid, at, id);
    assert.throws(() => set(a.id, 5, null), /CHECK/);
    set(a.id, 5, iso(NOW));
    assert.throws(() => set(b.id, 5, iso(NOW)), /UNIQUE/);
    h.revoke(a.id); set(b.id, 5, iso(NOW));
    assert.throws(() => h.sqlite.prepare("INSERT INTO invitations (id, email, code_hash, created_at, expires_at) VALUES ('p', 'e', 'plain code', 'x', 'x')").run(), /CHECK/);
  });
});
