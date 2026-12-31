// Test harness of the wizard backend (worker/, T28d #468): a fake GitHub (no network), a fake KV, switchable limits and a capture of ALL console output.
// Every token and key here is synthetic and made at run time (nothing that looks like a key is written in the repository).
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { createApp } from '../../../worker/src/app.mjs';

export const TEMPLATE = 'teamwain/teamwain-start';
export const ORIGIN = 'https://wizard.example.test';
export const LOGIN = 'alice';
export const USER_TOKEN = `ghu_${'U'.repeat(36)}`;
export const INSTALLATION_TOKEN = `ghs_${'I'.repeat(36)}`;
export const USER_ID = 1;
export const REPO_ID = 4242;
export const ROUTINE_ID = 'trig_01AbCdEf';
export const ROUTINE_TOKEN = ['sk', 'ant', 'synthetic', 'Z'.repeat(24)].join('-');
const API = 'https://api.github.com';

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });

export function makeEnv(over = {}) {
  return {
    WIZARD_ORIGIN: ORIGIN, WIZARD_URL: `${ORIGIN}/wizard/`, WORKER_ORIGIN: 'https://api.example.test', TEMPLATE_REPO: TEMPLATE,
    GH_APP_ID: '12345', GH_APP_CLIENT_ID: 'Iv1.client', GH_APP_SLUG: 'teamwain-wizard', GH_APP_CLIENT_SECRET: `cs_${'C'.repeat(30)}`,
    GH_APP_PRIVATE_KEY: privateKey, SESSION_KEY: randomBytes(32).toString('base64'), ...over,
  };
}

const reply = (status, data, headers = {}) => new Response(data === undefined ? null : JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', ...headers } });

/** Fake GitHub. `gh` tweaks the answers: { exists, admin, template, installed, scope, private, readyAfter, secretExists, configExists (= a successful bootstrap run), issues, runs (= more of them, newest first), openedAt (= created_at of a new issue, or a function), oldestFails (= the status of the query for the oldest issues, or 'network'), comments, run, revokeStatus, before (= async hook `(method, path in the repository)` before the answer), stale (= how many lists after a new issue do not show it yet), editFails (= the status of a change of an issue, or a function `(number, change)` that returns it), userId (= the number of the signed-in account, undefined = GitHub gave none), onAccount (= the installation on the account of the person, null = none; T125), generate (= `(body)` -> [status, data, headers] of a new project from the template), mine (= the installations the person sees, T101h; not given = 404), seen (= `(name)` -> what GET of that project says, null = 404) }. Opened issues join the list (`openedIn`). Records every call (url, method, body, headers). */
export function fakeGitHub(gh = {}) {
  const calls = [];
  const openedIn = {}; // the issues opened by the Worker by repository, newest first
  let polls = 0, stale = gh.stale ?? 0;
  const fetch = async (url, init = {}) => {
    const method = init.method ?? 'GET';
    calls.push({ url: String(url), method, body: init.body ?? null, headers: init.headers ?? {} });
    const u = new URL(url);
    if (method === 'DELETE' && u.origin === API && u.pathname === '/applications/Iv1.client/token') return gh.revokeStatus ? reply(gh.revokeStatus, {}) : reply(204, undefined);
    if (u.origin === 'https://github.com' && u.pathname === '/login/oauth/access_token') return reply(200, { access_token: USER_TOKEN, expires_in: 28800, token_type: 'bearer' });
    const p = u.pathname + u.search;
    if (u.origin !== API) return reply(599, {});
    if (p === '/user') return reply(200, { login: LOGIN, id: 'userId' in gh ? gh.userId : USER_ID });
    if (method === 'POST' && p === '/app/installations/77/access_tokens') return JSON.parse(init.body).permissions?.pull_requests && gh.pull === undefined ? reply(422, {}) : reply(201, { token: INSTALLATION_TOKEN, expires_at: '2099-01-01T00:00:00Z' });
    if (gh.mine && u.pathname === '/user/installations') return reply(200, { total_count: gh.mine.length, installations: gh.mine }); // T101h: where the person sees our app
    if (/^\/users\/[^/]+\/installation$/.test(p)) return gh.onAccount === null ? reply(404, {}) : gh.onAccount === 'down' ? reply(502, {}) : reply(200, { id: 77, suspended_at: null, permissions: { repository_creation: 'write' }, ...gh.onAccount });
    if (method === 'POST' && p === `/repos/${TEMPLATE}/generate`) return reply(...await gh.generate(JSON.parse(init.body)));
    if (gh.accounts && p.startsWith('/users/')) { const a = gh.accounts[p.slice(7).toLowerCase()]; return a ? reply(200, a) : reply(404, {}); } // T101c: company accounts
    const m = /^\/repos\/([^/]+)\/([^/?]+)(.*)$/.exec(p);
    if (!m) return reply(404, {});
    const rest = m[3];
    await gh.before?.(method, rest);
    const opened = (openedIn[m[2]] ??= []);
    if (rest === '' && method === 'GET') {
      if (gh.seen) { const r = gh.seen(m[2]); return r ? reply(200, r) : reply(404, {}); }
      if (gh.exists === false) return reply(404, { message: 'Not Found' });
      if (gh.company) return reply(200, { id: REPO_ID, name: m[2], full_name: `${m[1]}/${m[2]}`, owner: { login: m[1], id: 900, type: 'Organization' }, private: gh.private === true, permissions: { admin: gh.admin ?? true }, template_repository: { full_name: TEMPLATE }, ...gh.company(m[1], m[2]) });
      return reply(200, { id: REPO_ID, owner: { login: gh.movedTo ?? m[1], type: gh.movedTo ? 'Organization' : 'User', ...(gh.account ?? {}) }, full_name: `${gh.movedTo ?? m[1]}/${m[2]}`, default_branch: gh.branch ?? 'main', private: gh.private === 'unknown' ? undefined : gh.private === true, permissions: { admin: gh.admin ?? true, push: true, pull: true }, ...(gh.template === null ? {} : { template_repository: { full_name: gh.template ?? TEMPLATE } }) });
    }
    const asked = /^\/collaborators\/([^/]+)\/permission$/.exec(rest);
    if (asked && gh.permissions) return gh.permissions[asked[1]] ? reply(200, { permission: gh.permissions[asked[1]] }) : reply(404, {});
    if (rest === '/installation') return gh.installed === false ? reply(404, { message: 'Not Found' }) : reply(200, { id: 77, repository_selection: gh.scope ?? 'selected' });
    // T24c (#567): the app has no Contents permission any more - any /contents/ call is a bug (404 + the tests check the calls)
    if (rest === '/actions/workflows/teamwain-bootstrap.yml') { polls += 1; return polls > (gh.readyAfter ?? 0) ? reply(200, { name: 'teamwain bootstrap' }) : reply(404, {}); }
    if (rest === '/issues' && method === 'POST') {
      const { title, body } = JSON.parse(init.body);
      const number = 1 + Math.max(0, ...[...opened, ...(Array.isArray(gh.issues) ? gh.issues : [])].map((i) => i.number ?? 0));
      opened.unshift({ number, title, body, state: 'open', user: { login: LOGIN }, author_association: 'OWNER', created_at: (typeof gh.openedAt === 'function' ? gh.openedAt() : gh.openedAt) ?? '2026-12-26T10:00:00Z', html_url: `https://github.com/${m[1]}/${m[2]}/issues/${number}` });
      return reply(201, opened[0]);
    }
    if (method === 'PATCH' && /^\/issues\/\d+$/.test(rest)) {
      const issue = [...opened, ...(Array.isArray(gh.issues) ? gh.issues : [])].find((i) => rest === `/issues/${i.number}`), change = JSON.parse(init.body);
      const fails = typeof gh.editFails === 'function' ? gh.editFails(issue?.number, change) : gh.editFails;
      if (fails || !issue) return reply(fails || 404, {});
      return reply(200, Object.assign(issue, change));
    }
    if (/^\/pulls\/\d+$/.test(rest) && gh.pull) return reply(200, gh.pull); // CH17: `pull` = the PR of the setup files; not given = the installation has no right to the changes
    if (/^\/issues\/\d+\/comments\?/.test(rest)) return reply(200, gh.comments ?? []);
    if (rest.startsWith('/issues?')) { // `issues` = newest first like GitHub, one page of `per_page`; `direction=asc` = from the oldest
      const shown = opened.length && stale > 0 ? (stale -= 1, []) : opened;
      const all = Array.isArray(gh.issues ?? []) ? [...shown, ...(gh.issues ?? [])] : gh.issues, asc = u.searchParams.get('direction') === 'asc';
      if (asc && gh.oldestFails === 'network') throw new TypeError('fetch failed');
      if (asc && gh.oldestFails) return reply(gh.oldestFails, { message: 'trouble' });
      return reply(200, Array.isArray(all) ? (asc ? [...all].reverse() : all).slice(0, Number(u.searchParams.get('per_page') ?? 30)) : all);
    }
    if (rest.startsWith('/actions/workflows/teamwain-bootstrap.yml/runs')) {
      // `?status=success` = only successful runs; `installed` (was `configExists`) = the bootstrap has succeeded
      if (u.searchParams.get('status') === 'success') return reply(200, { workflow_runs: gh.configExists || gh.run?.conclusion === 'success' ? [{ status: 'completed', conclusion: 'success' }] : [] });
      const state = u.searchParams.get('status'); if (state) return reply(200, { workflow_runs: (gh.runs ?? (gh.run ? [gh.run] : [])).filter((r) => r.status === state || r.conclusion === state).slice(0, Number(u.searchParams.get('per_page') ?? 30)) });
      return reply(200, { workflow_runs: (gh.runs ?? (gh.run ? [gh.run] : [])).slice(0, Number(u.searchParams.get('per_page') ?? 30)) });
    }
    if (rest === '/actions/secrets/TEAMWAIN_DISPATCH_ENV') return gh.secretExists ? reply(200, { name: 'TEAMWAIN_DISPATCH_ENV' }) : reply(404, {});
    return reply(404, {});
  };
  return { fetch, calls, openedIn };
}

export function fakeKv() {
  const store = new Map();
  // `page` = names in one answer of `list`, like the 1000 of the real one; the cursor is the last name given
  const kv = { store, page: 1000, get: async (k) => store.get(k) ?? null, put: async (k, v) => { store.set(k, v); }, delete: async (k) => { store.delete(k); },
    list: async ({ prefix = '', cursor = '' } = {}) => {
      const names = [...store.keys()].filter((k) => k.startsWith(prefix) && k > cursor).sort(); const given = names.slice(0, kv.page);
      return names.length > given.length ? { keys: given.map((name) => ({ name })), list_complete: false, cursor: given.at(-1) } : { keys: given.map((name) => ({ name })), list_complete: true };
    } };
  return kv;
}

/** Everything printed through console.* while `fn` runs. */
export async function captureConsole(fn) {
  const lines = [];
  const names = ['log', 'info', 'warn', 'error', 'debug'];
  const saved = Object.fromEntries(names.map((n) => [n, console[n]]));
  for (const n of names) console[n] = (...a) => { lines.push(a.map(String).join(' ')); };
  try { return { result: await fn(), lines }; } finally { for (const n of names) console[n] = saved[n]; }
}

/** A ready app: `h.req(method, path, { body, token, cookie, origin, contentType, ip })` (`token` = the Bearer session). `limits` switches the limiter; `now` / `sleep` replace the clock and the pause. */
export function harness({ gh = {}, env = {}, limits = {}, now, sleep = async () => {} } = {}) {
  const github = fakeGitHub(gh);
  const kv = fakeKv();
  const app = createApp({ fetch: github.fetch, kv, sink: console, now, sleep, limits: { general: async () => limits.general ?? true, desk: async (key) => (typeof limits.desk === 'function' ? limits.desk(key) : limits.desk ?? true) } });
  const e = makeEnv(env);
  const req = (method, path, { body, token, cookie, origin = ORIGIN, contentType = 'application/json', ip = '203.0.113.9' } = {}) => {
    const headers = { 'CF-Connecting-IP': ip };
    if (origin) headers.Origin = origin;
    if (cookie) headers.Cookie = cookie;
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers['Content-Type'] = contentType;
    return app(new Request(`https://api.example.test${path}`, { method, headers, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) }), e);
  };
  return { app, env: e, kv, github, req };
}

export const setCookies = (res) => res.headers.getSetCookie();
export const cookiePair = (setCookie) => setCookie.split(';')[0];

/** The one-time code of the redirect of /api/callback (`WIZARD_URL#code=…`), or null. */
export const codeOf = (res) => new URL(res.headers.get('Location') ?? 'https://x.invalid/').hash.replace(/^#code=/, '') || null;

/** Signs in through /api/login + /api/callback + POST /api/session; returns the Bearer token, the one-time code and the callback response. */
export async function signIn(h) {
  const start = await h.req('GET', '/api/login');
  const state = new URL(start.headers.get('Location')).searchParams.get('state');
  const back = await h.req('GET', `/api/callback?code=c0de&state=${encodeURIComponent(state)}`, { cookie: cookiePair(setCookies(start)[0]), origin: null });
  const code = codeOf(back);
  const opened = await h.req('POST', '/api/session', { body: { code } });
  const { token } = await opened.clone().json();
  return { token, code, response: back, opened };
}
