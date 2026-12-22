// worker/src/app.mjs — the router of the wizard backend (T28d, #468). Read worker/README.md for the setup; the contract of the routes is #467.
// Order of the guards for every request: config complete -> CORS (only WIZARD_ORIGIN) -> limit per IP -> route; state-changing routes also need
// Origin = WIZARD_ORIGIN and `Content-Type: application/json` (CSRF), a valid Bearer session and the limit per session.
// Top-level navigations (login, install, callback) need no session; POST /api/session turns the one-time code of the callback into the Bearer token.
// All IO is injected (`deps`), so the tests run without network: { fetch, kv, limits: { general }, now, sleep, sink }.
import { deriveKeys } from './crypto.mjs';
import { GitHubError } from './github.mjs';
import { json, preflight, readJson, withCors } from './http.mjs';
import { LIMITS, repoOfPath } from './input.mjs';
import { makeLog } from './log.mjs';
import { assign, authorizeCallback, authorizeRedirect, authorizeRevoke, authorizeStart, authorizeStatus, relayOn } from './copilot.mjs';
import { regOn, registrationToken } from './runner-reg.mjs';
import { createProject, lookup, progress } from './projects.mjs';
import { callback, install, loadSession, login, logout, openSession } from './session.mjs';

/** Names the Worker needs (values come from wrangler.toml [vars] and `wrangler secret put`); a missing one (or a placeholder SET_...) = 500 with the NAMES in the log. */
export const REQUIRED_ENV = Object.freeze(['WIZARD_ORIGIN', 'WIZARD_URL', 'WORKER_ORIGIN', 'TEMPLATE_REPO', 'GH_APP_ID', 'GH_APP_CLIENT_ID', 'GH_APP_SLUG', 'GH_APP_CLIENT_SECRET', 'GH_APP_PRIVATE_KEY', 'SESSION_KEY']);
const PROJECT_RE = /^\/api\/projects\/([^/]+)\/(progress|lookup)$/;

function routeOf(method, path, env) {
  if (path.startsWith('/api/copilot/')) return relayOn(env ?? {}) ? copilotRoute(method, path) : null; // T71e1 (#666): off by default = 404 like an unknown path
  if (path === '/api/runner/registration-token') return regOn(env ?? {}) && method === 'POST' ? { id: 'runner-reg', auth: true, write: true } : null; // T69b2a (#701): off by default = 404
  if (method === 'GET' && path === '/api/login') return { id: 'login' };
  if (method === 'GET' && path === '/api/install') return { id: 'install' };
  if (method === 'GET' && path === '/api/callback') return { id: 'callback' };
  if (method === 'POST' && path === '/api/session') return { id: 'session', write: true };
  if (method === 'GET' && path === '/api/me') return { id: 'me', auth: true };
  if (method === 'POST' && path === '/api/logout') return { id: 'logout', auth: true, write: true };
  if (method === 'POST' && path === '/api/projects') return { id: 'projects', auth: true, write: true };
  const m = PROJECT_RE.exec(path);
  if (m && method === 'GET') return { id: m[2], auth: true, repo: m[1] };
  return null;
}

function copilotRoute(method, path) {
  if (path === '/api/copilot/authorize') {
    if (method === 'GET') return { id: 'copilot-go' };
    if (method === 'POST') return { id: 'copilot-start', auth: true, write: true };
    if (method === 'DELETE') return { id: 'copilot-revoke', auth: true, write: true };
  }
  if (method === 'GET' && path === '/api/copilot/status') return { id: 'copilot-status', auth: true }; // T71g: does a record exist (the original tab polls it)
  if (method === 'GET' && path === '/api/copilot/callback') return { id: 'copilot-callback' };
  if (method === 'POST' && path === '/api/copilot/assign') return { id: 'copilot-assign', oidc: true };
  return null;
}

export function createApp(deps) {
  const now = deps.now ?? (() => Date.now());
  const sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  return async function handle(request, env) {
    const url = new URL(request.url);
    const route = routeOf(request.method, url.pathname, env);
    const log = makeLog(deps.sink, route?.id ?? '');
    const missing = REQUIRED_ENV.filter((n) => typeof env?.[n] !== 'string' || !env[n] || env[n].startsWith('SET_'));
    if (missing.length) { log('config-missing', { status: 500, missing }); return json(500, { error: 'not-configured' }); }
    const origin = request.headers.get('Origin');
    const cors = origin === env.WIZARD_ORIGIN ? origin : null;
    if (request.method === 'OPTIONS') return cors ? (relayOn(env) && url.pathname.startsWith('/api/copilot/') ? preflight(cors, 'GET, POST, PUT, DELETE') : preflight(cors)) : json(403, { error: 'origin' });
    const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
    if (!(await deps.limits.general(`ip:${ip}`))) { log('rate-limited', { status: 429 }); return withCors(json(429, { error: 'rate-limited' }), cors); }
    if (!route) return withCors(json(404, { error: 'not-found' }), cors);
    if (route.write && !route.oidc && !cors) { log('origin-refused', { status: 403 }); return json(403, { error: 'origin' }); }
    try {
      const keys = await deriveKeys(env.SESSION_KEY);
      const ctx = { request, env, keys, kv: deps.kv, fetch: deps.fetch, now, sleep, log };
      if (route.id === 'login') return await login(ctx);
      if (route.id === 'install') return await install(ctx);
      if (route.id === 'callback') return await callback(ctx);
      if (route.id === 'copilot-go') return await authorizeRedirect(ctx);
      if (route.id === 'copilot-callback') return await authorizeCallback(ctx);
      if (route.oidc) {
        const r = await readJson(request, LIMITS.body);
        return r.error ? json(r.status, { error: r.error }) : await assign({ ...ctx, body: r.body });
      }
      if (route.id === 'session') {
        const r = await readJson(request, LIMITS.body);
        return withCors(r.error ? json(r.status, { error: r.error }) : await openSession({ ...ctx, body: r.body }), cors);
      }
      const session = await loadSession(ctx);
      if (!session) return withCors(json(401, { error: 'unauthorized' }), cors);
      if (!(await deps.limits.general(`s:${session.sid}`))) { log('rate-limited', { status: 429 }); return withCors(json(429, { error: 'rate-limited' }), cors); }
      if (route.id === 'me') return withCors(json(200, { login: session.login }), cors);
      let body = {};
      if (route.write) {
        const r = await readJson(request, LIMITS.body);
        if (r.error) return withCors(json(r.status, { error: r.error }), cors);
        body = r.body;
      }
      if (route.id === 'copilot-start') return withCors(await authorizeStart({ ...ctx, session, body }), cors);
      if (route.id === 'copilot-status') return withCors(await authorizeStatus({ ...ctx, session }), cors);
      if (route.id === 'copilot-revoke') return withCors(await authorizeRevoke({ ...ctx, session, body }), cors);
      if (route.id === 'runner-reg') return withCors(await registrationToken({ ...ctx, session, body }), cors);
      if (route.id === 'logout') return withCors(await logout({ ...ctx, session }), cors);
      if (route.id === 'projects') return withCors(await createProject({ ...ctx, session, body }), cors);
      const target = repoOfPath(route.repo, session.login);
      if (!target) return withCors(json(400, { error: 'repo' }), cors);
      if (route.id === 'progress') return withCors(await progress({ ...ctx, session, target }), cors);
      return withCors(await lookup({ ...ctx, session, target }), cors);
    } catch (err) {
      // only a fixed code reaches the log and the answer: never err.message of something else (it could quote a value)
      const code = err instanceof GitHubError ? err.code : ['session-key', 'app-key'].includes(err?.message) ? err.message : 'internal';
      const status = err instanceof GitHubError ? (err.status === 401 ? 401 : err.status === 422 ? 409 : 502) : 500;
      log('error', { status, code });
      return withCors(json(status, { error: code }), cors);
    }
  };
}
