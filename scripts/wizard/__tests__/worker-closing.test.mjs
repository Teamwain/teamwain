// T157 (#1357): once Claude is connected the sign-in waits for the plan, for an hour at most, for one project and only what the page needs; then the token is revoked with no page open. No network.
import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { AI_CONNECTED_MARK, START_TITLE_PREFIX } from '../../../worker/src/input.mjs';
import { INSTALLS_CALLS } from '../../../worker/src/owner-view.mjs';
import { CLOSE_CALLS, RUN_EVERY_SEC } from '../../../worker/src/session-cron.mjs';
import { CLOSING_ROUTES, SESSION_MAX_SEC } from '../../../worker/src/session.mjs';
import { STEPS_CALLS } from '../../../worker/src/steps-cron.mjs';
import { SUBREQUEST_BUDGET } from '../../../worker/src/tick-cron.mjs';
import { ROOT } from './helpers.mjs';
import { codeOf, cookiePair, fakeGitHub, fakeKv, makeEnv, ORIGIN, REPO_ID, setCookies, USER_TOKEN } from './worker-harness.mjs';

const SRC = join(ROOT, 'worker', 'src'), made = [];
after(() => { for (const dir of made) rmSync(dir, { recursive: true, force: true }); });
/** The Worker, or a copy of it with one protection switched off. */
async function worker(file, from, to) {
  let dir = SRC;
  if (file) {
    dir = mkdtempSync(join(tmpdir(), 'tw-closing-')); made.push(dir); cpSync(SRC, dir, { recursive: true });
    const src = readFileSync(join(dir, file), 'utf8'); assert.equal(src.split(from).length, 2, `anchor in ${file}: ${from}`); writeFileSync(join(dir, file), src.replace(from, to));
  }
  const load = (name) => import(pathToFileURL(join(dir, name)).href);
  return { createApp: (await load('app.mjs')).createApp, endClosing: (await load('session-cron.mjs')).endClosing, runTickCron: (await load('tick-cron.mjs')).runTickCron };
}

const T0 = Date.parse('2026-12-28T10:00:00Z'), MIN = 60_000, LENT = `ghu_${'L'.repeat(36)}`, OTHER_ID = 777, silent = { log: () => {} };
const install = (chat) => [{ number: 1, title: `${START_TITLE_PREFIX} Install teamwain`, user: { login: 'alice' }, body: chat ? '### AI mode\n\nchat-task\n' : '' }];
const mark = [{ user: { login: 'alice' }, body: AI_CONNECTED_MARK }];
const json = (status, data) => new Response(data === undefined ? null : JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

/** A person who has just signed in. `h.at` = the time, `h.revoked` = the tokens taken back, `h.revokes` = what GitHub answers to that, `h.refuse(token)` = it never takes this one back, `h.mint()` = the token of the next sign-in, `h.ends(key)` = when KV forgets it. */
async function person(w, { chat = true, env = { HANDOVER: 'on' }, comments = mark } = {}) {
  const gh = fakeGitHub({ issues: install(chat), comments, configExists: true, secretExists: true }), kv = fakeKv(), e = makeEnv(env);
  const h = { at: T0, revoked: [], revokes: 204, id: REPO_ID, kv, env: e };
  const { put } = kv, ends = new Map(), gone = (k) => { if (ends.get(k) <= h.at) kv.store.delete(k); }; // KV forgets by itself, as the real one
  kv.put = async (k, v, o) => { assert.ok(!(o?.expirationTtl < 60), 'KV refuses a life under a minute'); await put(k, v); if (o?.expirationTtl) ends.set(k, h.at + o.expirationTtl * 1000); else ends.delete(k); };
  const { get, list } = kv; kv.get = async (k) => { gone(k); return get(k); }; kv.list = async (o) => { [...kv.store.keys()].forEach(gone); return list(o); };
  h.fetch = async (url, init = {}) => {
    const { pathname } = new URL(url), method = init.method ?? 'GET';
    if (h.mint && pathname === '/login/oauth/access_token') return json(200, { access_token: h.mint(), expires_in: SESSION_MAX_SEC, token_type: 'bearer' });
    if (method === 'DELETE' && pathname === '/applications/Iv1.client/token') { if (h.refuse?.(JSON.parse(init.body).access_token)) return json(422, {}); if (h.revokes === 204) h.revoked.push(JSON.parse(init.body).access_token); return json(h.revokes, h.revokes === 204 ? undefined : {}); }
    if (pathname === '/applications/Iv1.client/token/scoped') return json(200, { token: LENT, installation: { repository_selection: 'selected', permissions: { issues: 'write', metadata: 'read' } } });
    if (pathname === '/user/installations/77/repositories') return json(200, { total_count: 1, repositories: [{ id: h.id }] });
    const answer = await gh.fetch(url, init);
    return h.id !== REPO_ID && method === 'GET' && /^\/repos\/[^/]+\/[^/]+$/.test(pathname) ? json(200, { ...await answer.json(), id: h.id }) : answer;
  };
  const app = w.createApp({ fetch: h.fetch, kv, sink: silent, now: () => h.at, sleep: async () => {}, limits: { general: async () => true, desk: async () => true, invite: async () => true } });
  h.req = (method, path, { body, token, cookie } = {}) => app(new Request(`https://api.example.test${path}`, { method, body: body && JSON.stringify(body), headers: { Origin: ORIGIN, ...(cookie && { Cookie: cookie }), ...(token && { Authorization: `Bearer ${token}` }), ...(body && { 'Content-Type': 'application/json' }) } }), e);
  h.signIn = async () => {
    const start = await h.req('GET', '/api/login'), state = new URL(start.headers.get('Location')).searchParams.get('state');
    const back = await h.req('GET', `/api/callback?code=c0de&state=${encodeURIComponent(state)}`, { cookie: cookiePair(setCookies(start)[0]) });
    return (await (await h.req('POST', '/api/session', { body: { code: codeOf(back) } })).json()).token;
  };
  h.token = await h.signIn();
  h.progress = (name = 'proj') => h.req('GET', `/api/projects/${name}/progress`, { token: h.token });
  h.lend = (name = 'proj') => h.req('POST', `/api/projects/${name}/handover`, { token: h.token, body: {} });
  h.cron = () => w.endClosing({ env: e, kv, fetch: h.fetch, now: h.at, sink: silent });
  h.ends = (k) => ends.get(k);
  h.sessions = () => [...kv.store.keys()].filter((k) => /^(?:sess|closing):/.test(k));
  return h;
}

/** The hour: the session goes on, asking again does not make it longer, and the regular run ends it with no page open. */
async function hour(w) {
  const h = await person(w), first = await (await h.progress()).json();
  assert.deepEqual([first.steps.every((s) => s.state === 'done'), first.expiresIn, h.revoked], [true, 3600, []]);
  h.at = T0 + 20 * MIN; await h.cron(); assert.equal((await (await h.progress()).json()).expiresIn, 2400, 'asked again: not longer'); assert.equal((await h.lend()).status, 201);
  for (h.at = T0 + 30 * MIN; h.at <= T0 + 60 * MIN; h.at += 15 * MIN) await h.cron(); // nobody asks our server for anything any more
  assert.deepEqual(h.revoked, [USER_TOKEN], 'revoked at GitHub within the hour'); assert.deepEqual(h.sessions(), [], 'nothing of it is left'); assert.equal((await h.progress()).status, 401);
}
/** Without the regular run (it stands still during the emergency stop): refused after the hour, and the first run after it still has the token to revoke. */
async function late(w) {
  const h = await person(w); await h.progress(); h.at = T0 + 30 * MIN; await h.progress(); h.at = T0 + 59 * MIN; assert.equal((await h.lend()).status, 201);
  h.at = T0 + 60 * MIN; assert.equal((await h.lend()).status, 401); assert.equal((await h.progress()).status, 401); assert.deepEqual(h.revoked, []);
  h.at = T0 + 180 * MIN; await h.cron(); assert.deepEqual([h.revoked, h.sessions()], [[USER_TOKEN], []]);
}
/** Who is refused: every other route of a signed-in person, and another project under any name. */
const OTHERS = [['GET', '/api/me'], ['GET', '/api/projects/proj/lookup'], ['POST', '/api/projects'], ['POST', '/api/make'], ['POST', '/api/desk/open'], ['GET', '/api/desk/overview'], ['POST', '/api/desk/idea'], ['POST', '/api/runner/registration-token'], ['POST', '/api/copilot/authorize'], ['GET', '/api/copilot/status?repo=alice/proj'], ['DELETE', '/api/copilot/authorize']];
async function narrow(w) {
  const h = await person(w, { env: { HANDOVER: 'on', DESK: 'on', RUNNER_REG: 'on', COPILOT_RELAY: 'on' } }); await h.progress();
  for (const [method, path] of OTHERS) { const r = await h.req(method, path, { token: h.token, ...(method !== 'GET' && { body: {} }) }); assert.deepEqual([path, r.status, (await r.json()).error], [path, 401, 'session-closing']); }
  assert.equal((await h.lend('other')).status, 401); assert.equal((await h.progress('other')).status, 401);
  assert.equal((await h.lend('Proj')).status, 201, 'GitHub does not tell big letters from small ones');
  h.id = OTHER_ID; assert.equal((await h.lend()).status, 401, 'another project that took over the name'); h.id = REPO_ID;
  assert.equal((await h.req('DELETE', '/api/projects/proj/handover', { token: h.token, body: { token: LENT } })).status, 204); assert.deepEqual(h.revoked, [LENT]);
  assert.equal((await h.req('POST', '/api/logout', { token: h.token, body: {} })).status, 204); assert.deepEqual([h.revoked, h.sessions()], [[LENT, USER_TOKEN], []]);
}
/** The other ways end at once: an AI with a key, and a server that lends no access (the page could not read the plan). */
async function others(w) {
  for (const o of [{ chat: false }, { env: {} }, { env: { HANDOVER: 'off' } }]) { const h = await person(w, o), r = await (await h.progress()).json(); assert.ok(r.steps.every((s) => s.state === 'done')); assert.deepEqual(['expiresIn' in r, h.revoked, h.sessions()], [false, [USER_TOKEN], []]); assert.equal((await h.progress()).status, 401); }
}
async function neverLonger(w) {
  const h = await person(w); h.at = T0 + (SESSION_MAX_SEC - 600) * 1000; assert.equal((await (await h.progress()).json()).expiresIn, 600, 'near its end the sign-in is not made longer'); h.at += 601_000; assert.equal((await h.progress()).status, 401);
}
/** GitHub does not take the token back: the next run tries again; nobody else is stopped by it. */
async function stubborn(w) {
  const h = await person(w); await h.progress(); h.at = T0 + 50 * MIN; h.revokes = 502; assert.equal(await h.cron(), 1); assert.equal(h.sessions().length, 2);
  h.at = T0 + 65 * MIN; h.revokes = 204; await h.cron(); assert.deepEqual([h.revoked, h.sessions()], [[USER_TOKEN], []]);
}
/** One run takes at most CLOSE_CALLS and goes on next time. */
async function many(w) {
  const h = await person(w); for (let i = 0; i < CLOSE_CALLS + 3; i += 1) { h.token = await h.signIn(); await h.progress(); }
  h.kv.page = 4; h.at = T0 + 50 * MIN; assert.equal(await h.cron(), CLOSE_CALLS); assert.equal(await h.cron(), 3); assert.equal(h.revoked.length, CLOSE_CALLS + 3); assert.equal(h.sessions().length, 1, 'the first sign-in was never finished, so it lives as before');
}

/** Signed out while GitHub refuses: over for the person at once, the regular run finishes it, and nothing is kept past the end of the original sign-in. */
async function signedOut(w) {
  const h = await person(w), end = T0 + SESSION_MAX_SEC * 1000; await h.progress(); h.at = T0 + 5 * MIN; h.revokes = 502;
  assert.equal((await h.req('POST', '/api/logout', { token: h.token, body: {} })).status, 204); assert.equal((await h.progress()).status, 401, 'over for the person'); assert.equal((await h.lend()).status, 401);
  assert.equal(h.sessions().length, 2, 'the token waits for the regular run'); for (const k of h.sessions()) assert.equal(h.ends(k), end, 'not a second longer than the sign-in');
  h.at = T0 + 15 * MIN; assert.equal(await h.cron(), 1, 'due at once'); for (const k of h.sessions()) assert.equal(h.ends(k), end); assert.deepEqual(h.revoked, []);
  h.at = T0 + 30 * MIN; h.revokes = 204; await h.cron(); assert.deepEqual([h.revoked, h.sessions()], [[USER_TOKEN], []]);
  const last = await person(w); last.at = end - 30_000; assert.equal((await (await last.progress()).json()).expiresIn, 30); last.revokes = 502;
  assert.equal((await last.req('POST', '/api/logout', { token: last.token, body: {} })).status, 204, 'under a minute left'); assert.deepEqual(last.sessions(), [], 'nothing is written again, the token ends by itself');
}
/** As many tokens as one run takes are refused for good: the one behind them gets its turn in the next run, and so does one that comes due only then. */
async function blocked(w) {
  const h = await person(w), bad = (t) => t.startsWith('ghu_bad'); let n = 0; h.refuse = bad;
  h.mint = () => { n += 1; return n <= CLOSE_CALLS ? `ghu_bad${n}` : `ghu_good${n}`; };
  for (let i = 0; i < CLOSE_CALLS; i += 1) { h.token = await h.signIn(); await h.progress(); }
  h.at = T0 + 1 * MIN; h.token = await h.signIn(); await h.progress(); h.at = T0 + 10 * MIN; h.token = await h.signIn(); await h.progress();
  h.at = T0 + 50 * MIN; assert.equal(await h.cron(), CLOSE_CALLS); assert.deepEqual(h.revoked, []);
  h.at = T0 + 65 * MIN; assert.equal(await h.cron(), CLOSE_CALLS); assert.deepEqual(h.revoked, [`ghu_good${CLOSE_CALLS + 1}`, `ghu_good${CLOSE_CALLS + 2}`]);
  h.at = T0 + 80 * MIN; assert.equal(await h.cron(), CLOSE_CALLS, 'the refused ones are tried on');
}

const ALL = { hour, late, narrow, others, neverLonger, stubborn, many, signedOut, blocked };
describe('T157: the sign-in waits for the plan', () => {
  for (const [name, check] of Object.entries(ALL)) test(name, async () => check(await worker()));
  test('the token is only in the record it has always been in; the list of what is to end holds a time', async () => {
    const h = await person(await worker()), before = h.kv.store.size; await h.progress(); assert.equal(h.kv.store.size, before + 1);
    const [name, value] = [...h.kv.store].find(([k]) => k.startsWith('closing:')); assert.match(name, /^closing:[\w-]{40,}$/); assert.equal(Number(value), T0 / 1000 + 3600); for (const v of h.kv.store.values()) assert.ok(!v.includes(USER_TOKEN));
  });
  test('only what the page needs is allowed, and all jobs of one run fit in the calls of Cloudflare', async () => {
    assert.deepEqual([...CLOSING_ROUTES].sort(), ['handover', 'handover-end', 'logout', 'progress']);
    assert.ok(readFileSync(join(ROOT, 'worker', 'wrangler.toml'), 'utf8').includes(`\ncrons = ["*/${RUN_EVERY_SEC / 60} * * * *", `), 'the cron runs as often as session-cron.mjs counts with');
    assert.ok(CLOSE_CALLS < SUBREQUEST_BUDGET && SUBREQUEST_BUDGET + STEPS_CALLS + INSTALLS_CALLS <= 50);
  });
  /** The tick has only what is left of the budget. */
  const shares = async (w) => {
    let calls = 0; const { GH_APP_ID, GH_APP_PRIVATE_KEY } = makeEnv();
    const fetch = async (url) => { calls += 1; const { pathname } = new URL(url); return pathname === '/app/installations' ? json(200, Array.from({ length: 60 }, (_, i) => ({ id: i + 1, account: { login: `o${i}` } }))) : pathname.endsWith('/access_tokens') ? json(201, { token: 't' }) : pathname === '/installation/repositories' ? json(200, { repositories: [] }) : json(404, {}); };
    await w.runTickCron({ fetch, kv: fakeKv(), env: { GH_APP_ID, GH_APP_PRIVATE_KEY }, now: T0, sink: silent, spent: CLOSE_CALLS }); assert.ok(calls > 0 && calls <= SUBREQUEST_BUDGET - CLOSE_CALLS, String(calls));
  };
  test('the calls spent on ending are taken from the tick', async () => shares(await worker()));
  test('the regular run of the Worker ends them, first of all jobs', async () => {
    const h = await person(await worker()); await h.progress(); const real = { fetch: globalThis.fetch, now: Date.now, log: console.log }, work = [];
    try { globalThis.fetch = h.fetch; Date.now = () => T0 + 50 * MIN; console.log = () => {}; const { default: entry } = await import('../../../worker/src/index.mjs'); await entry.scheduled({ cron: '*/15 * * * *' }, { ...h.env, SESSIONS: h.kv }, { waitUntil: (p) => work.push(p) }); await Promise.all(work); } finally { globalThis.fetch = real.fetch; Date.now = real.now; console.log = real.log; }
    assert.deepEqual(h.revoked, [USER_TOKEN]);
  });
  for (const [what, check, file, from, to] of [
    ['longer than an hour', hour, 'session.mjs', 'CLOSING_MAX_SEC = 3600', 'CLOSING_MAX_SEC = 7200'],
    ['a second question shortens the record the regular run needs', late, 'session.mjs', 'if (session.only) return session.exp - nowSec;', ''],
    ['the session is just forgotten, not revoked', late, 'session.mjs', 'Math.max(60, session.exp - nowSec) };\n  await kv.put(CLOSING', '60 };\n  if (0) await kv.put(CLOSING'],
    ['the run waits until the time is over', hour, 'session-cron.mjs', 'nowSec + RUN_EVERY_SEC)', 'nowSec - 1)'],
    ['longer than the sign-in itself', neverLonger, 'session.mjs', 'Math.min(session.exp, nowSec + CLOSING_MAX_SEC)', 'nowSec + CLOSING_MAX_SEC'],
    ['every route is open', narrow, 'app.mjs', 'if (session.only && !CLOSING_ROUTES.includes(route.id)) return closed();', ''],
    ['the session does not know that it is narrow', narrow, 'session.mjs', ', ...(s.only ? { only: s.only } : {}), ...(s.refresh', ', ...(s.refresh'],
    ['another project', narrow, 'app.mjs', 'if (session.only && `', 'if (false && `'],
    ['another project under the same name', narrow, 'projects.mjs', 'if (ctx.session.only && r.id', 'if (false && r.id'],
    ['the list keeps a session that was signed out', narrow, 'session.mjs', 'await kv.delete(CLOSING_PREFIX + sid); }', '}'],
    ['a sign-out forgets a token that GitHub refused', signedOut, 'session.mjs', 'const keep = refused ? keepUntil(s.till, Math.floor(now() / 1000)) : null;', 'const keep = null;'],
    ['signed out, but the session still works', signedOut, 'session.mjs', '{ ...s, exp: 0 }', 's'],
    ['signed out, but the regular run comes only after the hour', signedOut, 'session.mjs', "await kv.put(CLOSING_PREFIX + sid, '0', keep);", ''],
    ['written again for longer than the sign-in', signedOut, 'session.mjs', '{ expirationTtl: till - nowSec }', '{ expirationTtl: 8 * 3600 }'],
    ['written again in the last minute', signedOut, 'session.mjs', 'till - nowSec >= 60 ?', 'true ?'],
    ['the refused ones stay in front', blocked, 'session-cron.mjs', 'if (keep) await kv.put(name, String(nowSec + RETRY_SEC), keep);', ''],
    ['the refused ones are in front of those due in the next run', blocked, 'session-cron.mjs', '2 * RUN_EVERY_SEC - 60', '1'],
    ['the other ways wait too', others, 'projects.mjs', 'done && chatTask && handoverOn(ctx.env) ?', 'done ?'],
    ['Claude ends at once as before', hour, 'projects.mjs', 'done && chatTask && handoverOn(ctx.env) ?', 'false ?'],
    ['a refused token is forgotten', stubborn, 'session-cron.mjs', '          continue;\n', ''],
    ['no limit of calls', many, 'session-cron.mjs', 'if (calls >= CLOSE_CALLS) break;', ''],
    ['the tick does not know about them', shares, 'tick-cron.mjs', 'let used = spent;', 'let used = 0;'],
  ]) test(`mutation: ${what}`, async () => { const broken = await worker(file, from, to); await assert.rejects(check(broken), assert.AssertionError); });
});
