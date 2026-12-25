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

const reply = (status, data) => new Response(data === undefined ? null : JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

/** Fake GitHub. `gh` tweaks the answers: { exists, admin, template, installed, scope, private, readyAfter, secretExists, configExists (= a successful bootstrap run), issues, oldestFails (= the status of the query for the oldest issues, or 'network'), comments, run, revokeStatus }. Records every call (url, method, body, headers). */
export function fakeGitHub(gh = {}) {
  const calls = [];
  let polls = 0;
  const fetch = async (url, init = {}) => {
    const method = init.method ?? 'GET';
    calls.push({ url: String(url), method, body: init.body ?? null, headers: init.headers ?? {} });
    const u = new URL(url);
    if (method === 'DELETE' && u.origin === API && u.pathname === '/applications/Iv1.client/token') return gh.revokeStatus ? reply(gh.revokeStatus, {}) : reply(204, undefined);
    if (u.origin === 'https://github.com' && u.pathname === '/login/oauth/access_token') return reply(200, { access_token: USER_TOKEN, expires_in: 28800, token_type: 'bearer' });
    const p = u.pathname + u.search;
    if (u.origin !== API) return reply(599, {});
    if (p === '/user') return reply(200, { login: LOGIN, id: USER_ID });
    if (method === 'POST' && p === '/app/installations/77/access_tokens') return reply(201, { token: INSTALLATION_TOKEN, expires_at: '2099-01-01T00:00:00Z' });
    const m = /^\/repos\/([^/]+)\/([^/?]+)(.*)$/.exec(p);
    if (!m) return reply(404, {});
    const rest = m[3];
    if (rest === '' && method === 'GET') {
      if (gh.exists === false) return reply(404, { message: 'Not Found' });
      return reply(200, { id: REPO_ID, full_name: `${m[1]}/${m[2]}`, default_branch: gh.branch ?? 'main', private: gh.private === 'unknown' ? undefined : gh.private === true, permissions: { admin: gh.admin ?? true, push: true, pull: true }, ...(gh.template === null ? {} : { template_repository: { full_name: gh.template ?? TEMPLATE } }) });
    }
    if (rest === '/installation') return gh.installed === false ? reply(404, { message: 'Not Found' }) : reply(200, { id: 77, repository_selection: gh.scope ?? 'selected' });
    // T24c (#567): the app has no Contents permission any more - any /contents/ call is a bug (404 + the tests check the calls)
    if (rest === '/actions/workflows/teamwain-bootstrap.yml') { polls += 1; return polls > (gh.readyAfter ?? 0) ? reply(200, { name: 'teamwain bootstrap' }) : reply(404, {}); }
    if (rest === '/issues' && method === 'POST') return reply(201, { number: 1, html_url: `https://github.com/${m[1]}/${m[2]}/issues/1` });
    if (/^\/issues\/\d+\/comments\?/.test(rest)) return reply(200, gh.comments ?? []);
    if (rest.startsWith('/issues?')) { // `issues` = newest first like GitHub, one page of `per_page`; `direction=asc` = from the oldest
      const all = gh.issues ?? [], asc = u.searchParams.get('direction') === 'asc';
      if (asc && gh.oldestFails === 'network') throw new TypeError('fetch failed');
      if (asc && gh.oldestFails) return reply(gh.oldestFails, { message: 'trouble' });
      return reply(200, Array.isArray(all) ? (asc ? [...all].reverse() : all).slice(0, Number(u.searchParams.get('per_page') ?? 30)) : all);
    }
    if (rest.startsWith('/actions/workflows/teamwain-bootstrap.yml/runs')) {
      // `?status=success` = only successful runs; `installed` (was `configExists`) = the bootstrap has succeeded
      if (u.searchParams.get('status') === 'success') return reply(200, { workflow_runs: gh.configExists || gh.run?.conclusion === 'success' ? [{ status: 'completed', conclusion: 'success' }] : [] });
      return reply(200, { workflow_runs: gh.run ? [gh.run] : [] });
    }
    if (rest === '/actions/secrets/TEAMWAIN_DISPATCH_ENV') return gh.secretExists ? reply(200, { name: 'TEAMWAIN_DISPATCH_ENV' }) : reply(404, {});
    return reply(404, {});
  };
  return { fetch, calls };
}

export function fakeKv() {
  const store = new Map();
  return { store, get: async (k) => store.get(k) ?? null, put: async (k, v) => { store.set(k, v); }, delete: async (k) => { store.delete(k); } };
}

/** Everything printed through console.* while `fn` runs. */
export async function captureConsole(fn) {
  const lines = [];
  const names = ['log', 'info', 'warn', 'error', 'debug'];
  const saved = Object.fromEntries(names.map((n) => [n, console[n]]));
  for (const n of names) console[n] = (...a) => { lines.push(a.map(String).join(' ')); };
  try { return { result: await fn(), lines }; } finally { for (const n of names) console[n] = saved[n]; }
}

/** A ready app: `h.req(method, path, { body, token, cookie, origin, contentType, ip })` (`token` = the Bearer session). `limits` switches the limiter. */
export function harness({ gh = {}, env = {}, limits = {} } = {}) {
  const github = fakeGitHub(gh);
  const kv = fakeKv();
  const app = createApp({ fetch: github.fetch, kv, sink: console, sleep: async () => {}, limits: { general: async () => limits.general ?? true } });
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
