// CH56 (live trial 1. 1. 2027, Filip: the sign-in has to last longer than 8 hours): the server renews the access to GitHub, and neither the end of the installation nor the building of the app signs the person out.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../../../worker/src/app.mjs';
import { REFUSED_MS, RENEW_SEC, SESSION_MAX_SEC, STAY_SEC } from '../../../worker/src/session.mjs';
import { STEP_MARK } from '../../../worker/src/github.mjs';
import { makeEnv, ORIGIN } from './worker-harness.mjs';
import { wiz } from './helpers.mjs';

const T0 = Date.parse('2027-01-01T12:00:00Z'), DAY = 86400, reply = (status, data) => new Response(data === undefined ? null : JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
function world(o = {}) {
  const store = new Map(), w = { at: T0, used: [], gone: [], made: 0, live: '', refresh: '', answer: null, lines: [], writes: 0, after: [], failPut: 0, onPut: null, onGet: null, strict: false, tick: 0, last: new Map() };
  const kv = { async get(k) { const r = store.get(k), v = r && r.till > w.at ? r.v : null; await w.onGet?.(k); return v; }, async put(k, v, { expirationTtl = 1e9 } = {}) { if (k.startsWith('sess:') && w.failPut > 0) { w.failPut -= 1; throw new Error('kv'); } await w.onPut?.(k); if (w.strict && w.last.get(k) === w.tick) throw new Error('429'); w.last.set(k, w.tick); w.writes += 1; store.set(k, { v, till: w.at + expirationTtl * 1000 }); }, async delete(k) { store.delete(k); }, async list() { return { keys: [], list_complete: true }; } };
  const fresh = () => { w.made += 1; w.live = `ghu_${w.made}`; w.refresh = `ghr_${w.made}`; return reply(200, { access_token: w.live, expires_in: SESSION_MAX_SEC, ...(o.none ? {} : { refresh_token: w.refresh, refresh_token_expires_in: 15897600 }) }); };
  const fetch = async (url, init = {}) => {
    const u = new URL(url);
    if (u.pathname === '/login/oauth/access_token') {
      const b = JSON.parse(init.body); if (b.grant_type !== 'refresh_token') return fresh();
      w.used.push(b.refresh_token); if (w.answer) return w.answer(b);
      return b.refresh_token === w.refresh ? fresh() : reply(200, { error: 'bad_refresh_token' });
    }
    if (init.method === 'DELETE') { w.gone.push(JSON.parse(init.body).access_token); return reply(204); }
    const mine = (init.headers?.Authorization ?? '').endsWith(w.live);
    if (u.pathname === '/user') return mine ? reply(200, { login: 'alice', id: 1 }) : reply(401, {});
    if (u.pathname === '/user/installations') return mine ? reply(200, { installations: [] }) : reply(401, {});
    return reply(404, {});
  };
  const ok = async () => true, make = () => createApp({ fetch, kv, limits: { general: ok, desk: ok, invite: ok }, now: () => w.at, sleep: async (ms) => { if (ms >= 1000) w.tick += 1; await new Promise((go) => { setImmediate(go); }); await o.slept?.(w, store); }, waitUntil: (work) => w.after.push(work), sink: { log: (l) => w.lines.push(String(l)) } });
  const env = makeEnv(), app = make(), call = (path, init = {}, by = app) => by(new Request(`https://api.example.test${path}`, { ...init, headers: { Origin: ORIGIN, 'CF-Connecting-IP': '1.2.3.4', ...init.headers } }), env);
  const signIn = async () => {
    const go = await call('/api/login'), cookie = go.headers.get('Set-Cookie').split(';')[0], state = new URL(go.headers.get('Location')).searchParams.get('state');
    const back = await call(`/api/callback?code=abc&state=${state}`, { headers: { Cookie: cookie } }), code = new URL(back.headers.get('Location')).hash.slice('#code='.length);
    const r = await (await call('/api/session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) })).json(); w.token = r.token; return r;
  };
  const ask = (path, by) => call(path, { headers: { Authorization: `Bearer ${w.token}` } }, by);
  return Object.assign(w, { store, signIn, ask, make, call });
}

describe('the sign-in stays', () => {
  test('for 30 days, with a new access every 8 hours, and not a day longer however much it is used', async () => {
    const w = world(), r = await w.signIn(); assert.equal(r.expiresIn, STAY_SEC); assert.equal(STAY_SEC, 30 * DAY);
    for (let h = 7; h < 30 * 24; h += 7) { w.at = T0 + h * 3600_000; assert.equal((await w.ask('/api/mine')).status, 200, `${h} h`); }
    assert.ok(w.used.length > 40); w.at = T0 + STAY_SEC * 1000 + 1000; assert.equal((await w.ask('/api/me')).status, 401);
  });
  test('several questions at once use the refresh token once', async () => {
    const w = world(); await w.signIn(); w.at = T0 + (SESSION_MAX_SEC - RENEW_SEC + 1) * 1000;
    assert.deepEqual((await Promise.all([1, 2, 3, 4].map(() => w.ask('/api/mine')))).map((x) => x.status), [200, 200, 200, 200]); assert.deepEqual(w.used, ['ghr_1']);
  });
  test('a question that read the old record before the renewal and goes on after it does not use the refresh token again; after a sign-out it is signed out', async () => {
    for (const [end, status] of [['/api/mine', 200], ['/api/logout', 401]]) {
      const w = world(); await w.signIn(); w.at = T0 + (SESSION_MAX_SEC - RENEW_SEC + 1) * 1000; let go, here, first = true; const held = new Promise((r) => { go = r; }), reading = new Promise((r) => { here = r; });
      w.onGet = (k) => { if (first && k.startsWith('sess:')) { first = false; here(); return held; } return null; };
      const slow = w.ask('/api/mine'); await reading; assert.equal((await w.ask('/api/mine')).status, 200); if (end === '/api/logout') assert.equal((await w.call(end, { method: 'POST', headers: { Authorization: `Bearer ${w.token}`, 'Content-Type': 'application/json' }, body: '{}' })).status, 204);
      go(); assert.equal((await slow).status, status, end); assert.deepEqual(w.used, ['ghr_1']);
    }
  });
  test('before the access ends nothing is renewed and nothing is written', async () => { const w = world(); await w.signIn(); const n = w.writes; w.at = T0 + 7 * 3600_000; await w.ask('/api/mine'); assert.deepEqual([w.used, w.writes], [[], n]); });
  test('another running Worker was faster: its record is used once it is there', async () => {
    let theirs = null; const w = world({ slept: (x, store) => { if (theirs) { for (const [k, v] of theirs) store.set(k, v); theirs = null; } } }); await w.signIn();
    const before = new Map(w.store); w.at = T0 + SESSION_MAX_SEC * 1000; assert.equal((await w.ask('/api/mine', w.make())).status, 200); theirs = new Map(w.store); for (const [k, v] of before) w.store.set(k, v);
    assert.equal((await w.ask('/api/mine')).status, 200); assert.deepEqual(w.used, ['ghr_1', 'ghr_1']);
  });
  test('a trouble at GitHub signs nobody out; a refusal does', async () => {
    const w = world(); await w.signIn(); w.at = T0 + (SESSION_MAX_SEC - 60) * 1000; w.answer = () => reply(502, {}); assert.equal((await w.ask('/api/mine')).status, 200, 'the old access still lives');
    w.at = T0 + (SESSION_MAX_SEC + 60) * 1000; assert.equal((await w.ask('/api/mine')).status, 502); w.answer = null; assert.equal((await w.ask('/api/mine')).status, 200, 'and the next question goes on');
    w.at += SESSION_MAX_SEC * 1000; w.answer = () => reply(200, { error: 'bad_refresh_token' });
    assert.equal((await w.ask('/api/me')).status, 502, 'somebody elsewhere may have been faster, KV shows it after a minute'); assert.equal(w.store.size > 0, true);
    w.at += 12 * 3600_000; assert.ok(12 * 3600_000 > REFUSED_MS); assert.equal((await w.ask('/api/me')).status, 401, 'also for a person who comes back the next morning'); assert.deepEqual([...w.store.keys()].filter((k) => k.startsWith('sess:')), [], 'nothing of it stays');
  });
  test('a request that was cut off holds nobody: the others look only into the store and get an answer', async () => {
    const w = world(); await w.signIn(); w.at = T0 + (SESSION_MAX_SEC - 60) * 1000; w.answer = () => new Promise(() => {}); const lost = w.ask('/api/mine'); void lost;
    while (!w.used.length) await new Promise((go) => { setImmediate(go); });
    assert.equal((await w.ask('/api/mine')).status, 502, 'ask again'); w.answer = null; w.at += 17_000; assert.equal((await w.ask('/api/mine')).status, 200, 'and after a while another one renews it'); assert.ok(w.after.length >= 2, 'the work goes on without the page');
  });
  test('the store refuses the write: tried again; and this request goes on with the new access', async () => {
    const w = world(); await w.signIn(); w.at = T0 + SESSION_MAX_SEC * 1000; w.failPut = 2; assert.equal((await w.ask('/api/mine')).status, 200); assert.equal((await w.ask('/api/mine')).status, 200); assert.deepEqual(w.used, ['ghr_1']);
    w.at += SESSION_MAX_SEC * 1000; w.failPut = 3; assert.equal((await w.ask('/api/mine')).status, 200); assert.ok(w.lines.some((l) => l.includes('session-renew-unsaved')));
  });
  const out = (w) => w.call('/api/logout', { method: 'POST', headers: { Authorization: `Bearer ${w.token}`, 'Content-Type': 'application/json' }, body: '{}' });
  test('the sign-out needs no new access: it ends the record also while GitHub is down', async () => {
    const w = world(); await w.signIn(); w.at = T0 + (SESSION_MAX_SEC + 60) * 1000; w.answer = () => reply(502, {}); assert.equal((await out(w)).status, 204); assert.deepEqual([w.used, w.gone], [[], ['ghu_1']]); w.answer = null; assert.equal((await w.ask('/api/me')).status, 401);
  });
  test('a sign-out during a renewal: the renewal does not bring the sign-in back, its new access is revoked', async () => {
    const w = world(); await w.signIn(); w.at = T0 + SESSION_MAX_SEC * 1000; w.strict = true; w.tick = 9; let once = true; // as KV: one write of a key a second
    w.onPut = async (k) => { if (k.startsWith('sess:') && once) { once = false; assert.equal((await out(w)).status, 204); } };
    assert.equal((await w.ask('/api/me')).status, 401); assert.deepEqual(w.gone, ['ghu_1', 'ghu_2']); assert.equal((await w.ask('/api/me')).status, 401); assert.equal(w.used.length, 1);
  });
  test('an App that gives no refresh token: 8 hours as before', async () => { const w = world({ none: true }), r = await w.signIn(); assert.equal(r.expiresIn, SESSION_MAX_SEC); w.at = T0 + SESSION_MAX_SEC * 1000 + 1; assert.equal((await w.ask('/api/me')).status, 401); });
  test('no token is in the log or readable in the store', async () => { const w = world(); await w.signIn(); w.at = T0 + SESSION_MAX_SEC * 1000; await w.ask('/api/mine'); assert.doesNotMatch(JSON.stringify([w.lines, [...w.store]]), /gh[ur]_\d/); });
});
test('CH57: the server and the page know a step by the same mark', () => { assert.equal(STEP_MARK, wiz('steps').SOURCE); });

describe('CH56: the page and its tabs', () => {
  const A = wiz('api'), area = (all = new Map()) => ({ all, getItem: (k) => all.get(k) ?? null, setItem: (k, v) => { all.set(k, String(v)); }, removeItem: (k) => { all.delete(k); } });
  const tab = (local, hostname = 'start.example.test') => { const heard = []; return { localStorage: local, sessionStorage: area(), loads: 0, location: { hostname, reload() { this.loads = (this.loads ?? 0) + 1; } }, addEventListener: (_, f) => heard.push(f), hear: (key) => heard.forEach((f) => f({ key })) }; };
  const server = (o = {}) => { const asked = []; return { asked, fetch: async (url, init) => { const path = new URL(url).pathname; asked.push(path); if (path === '/api/session') return reply(200, { token: JSON.parse(init.body).code }); if (o.down) throw new TypeError('down'); return o.gone ? reply(401, { error: 'unauthorized' }) : reply(204); } }; };
  const on = async (win, s, code) => { const api = A.createApi({ base: 'https://api.example.test', win, fetch: s.fetch }); if (code) await api.exchangeCode(code); return api; };
  test('one sign-in for all tabs; an old tab never takes away the sign-in of somebody else', async () => {
    const local = area(), one = tab(local), a = await on(one, server(), 'A'); assert.equal((await on(tab(local), server())).hasSession(), true);
    await on(tab(local), server(), 'B'); one.hear(A.SESSION_KEY); assert.equal(one.location.loads, 1, 'the old tab starts again'); await a.signOut(); assert.equal(local.getItem(A.SESSION_KEY), 'B');
  });
  test('a sign-out reaches the other tabs; a tab where nobody is signed in is left alone', async () => {
    const local = area(), one = tab(local), two = tab(local), none = tab(local); await on(none, server()); const a = await on(one, server(), 'A'); await on(two, server()); two.hear(A.SESSION_KEY); assert.equal(two.location.loads, undefined);
    await a.signOut(); for (const w of [two, none]) w.hear(A.SESSION_KEY); assert.deepEqual([two.location.loads, none.location.loads], [1, undefined]);
  });
  test('the server does not answer: asked twice, and the browser forgets it', async () => { const local = area(), s = server({ down: true }), a = await on(tab(local), s, 'A'); await a.signOut(); assert.deepEqual([s.asked.filter((p) => p === '/api/logout').length, a.hasSession(), local.all.size], [2, false, 0]); });
  test('on github.io, where the storage is shared with other sites, it stays in its tab', async () => { const local = area(), win = tab(local, 'owner.github.io'); await on(win, server(), 'A'); assert.deepEqual([local.all.size, win.sessionStorage.getItem(A.SESSION_KEY)], [0, 'A']); });
  test('a new sign-in ends the one before; a tab of the same person goes on with the new one, a tab of another person starts again', async () => {
    const uid = { A: 1, A2: 1, B: 2 }, ended = [], fetch = async (url, init) => { const path = new URL(url).pathname, by = init.headers.Authorization?.slice(7); if (path === '/api/session') return reply(200, { token: JSON.parse(init.body).code }); if (path === '/api/logout') { ended.push(by); return reply(204); } return reply(200, { login: `u${uid[by]}`, uid: uid[by] }); };
    const local = area(), one = tab(local), a = await on(one, { fetch }, 'A'); await a.me(); const wait = () => new Promise((go) => { setTimeout(go, 20); });
    await on(tab(local), { fetch }, 'A2'); one.hear(A.SESSION_KEY); await wait(); assert.deepEqual([one.location.loads, ended], [undefined, ['A']]); await a.signOut(); assert.deepEqual([ended, local.all.size], [['A', 'A2'], 0]);
    await a.exchangeCode('A'); await a.me(); await on(tab(local), { fetch }, 'B'); one.hear(A.SESSION_KEY); await wait(); assert.equal(one.location.loads, 1);
  });
  test('the demo can sign out too', async () => { await A.createDemoApi({}).signOut(); });
});
