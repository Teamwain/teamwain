// worker/src/app.mjs — the router of the wizard backend (T28d, #468). Read worker/README.md for the setup; the contract of the routes is #467.
// Order of the guards for every request: emergency stop (T88i) -> config complete -> CORS (only WIZARD_ORIGIN) -> limit per IP -> route; state-changing routes also need
// Origin = WIZARD_ORIGIN and `Content-Type: application/json` (CSRF), a valid Bearer session and the limit per session.
// Top-level navigations (login, install, callback) need no session; POST /api/session turns the one-time code of the callback into the Bearer token.
// All IO is injected (`deps`), so the tests run without network: { fetch, kv, limits: { general, desk, invite }, now, sleep, sink, waitUntil }.
import { deriveKeys } from './crypto.mjs';
import { GitHubError } from './github.mjs';
import { invitesOn, isInvited, redeem } from './invites.mjs';
import { json, preflight, readJson, withCors } from './http.mjs';
import { LIMITS, repoOfPath } from './input.mjs';
import { orgTrial, targetOf, trialCompanies } from './org.mjs';
import { makeLog } from './log.mjs';
import { assign, authorizeCallback, authorizeRedirect, authorizeRevoke, authorizeStart, authorizeStatus, relayOn } from './copilot.mjs';
import { regOn, registrationToken } from './runner-reg.mjs';
import { approve, change, choose, deskOn, giveBack, overview, sendIdea } from './desk.mjs';
import { makeProject } from './make.mjs';
import { listMine } from './mine.mjs';
import { picture } from './picture.mjs';
import { createProject, endHandover, handover, handoverOn, lookup, progress } from './projects.mjs';
import { callback, CLOSING_ROUTES, install, loadSession, login, logout, openSession } from './session.mjs';
import { measure } from './steps.mjs';
import { buildInfo } from './version.mjs';

/** Names the Worker needs (values come from wrangler.toml [vars] and `wrangler secret put`); a missing one (or a placeholder SET_...) = 500 with the NAMES in the log. */
export const REQUIRED_ENV = Object.freeze(['WIZARD_ORIGIN', 'WIZARD_URL', 'WORKER_ORIGIN', 'TEMPLATE_REPO', 'GH_APP_ID', 'GH_APP_CLIENT_ID', 'GH_APP_SLUG', 'GH_APP_CLIENT_SECRET', 'GH_APP_PRIVATE_KEY', 'SESSION_KEY']);
/**
 * T88i (#871): the emergency stop of the operator. Only a missing EMERGENCY_STOP or exactly `off` runs; `on` and anything else (a typo, an empty value) = stopped (fail closed).
 * It reads nothing but this one value, so it also stops a Worker whose other configuration is broken.
 */
export const isStopped = (env) => env?.EMERGENCY_STOP !== undefined && env.EMERGENCY_STOP !== 'off';
const STOP_RETRY_S = 3600;
const PROJECT_RE = /^\/api\/projects\/([^/]+)\/(progress|lookup|picture)$/;
/** T86b4 (#977): the project overview. The project is the one the session is bound to, so no path or body names it (only `open` does). */
const DESK_ROUTES = Object.freeze({
  'POST /api/desk/open': { id: 'desk-open', run: choose, write: true }, 'GET /api/desk/overview': { id: 'desk-overview', run: overview },
  'POST /api/desk/approve': { id: 'desk-approve', run: approve, write: true }, 'POST /api/desk/return': { id: 'desk-return', run: giveBack, write: true }, 'POST /api/desk/idea': { id: 'desk-idea', run: sendIdea, write: true },
});
const CHANGE_RE = /^\/api\/desk\/changes\/([1-9]\d{0,8})$/;
/**
 * T92n (#1042): what a signed-in person without an invitation may do while INVITES is on: accept one, see who they are, sign out, and give back what was lent before the invitation was withdrawn.
 * Every other route with a session answers 403 `not-invited`; a new one is closed until somebody adds it here.
 */
export const WITHOUT_INVITE = Object.freeze(['invite', 'me', 'logout', 'handover-end', 'copilot-revoke']);
const HANDOVER_RE = /^\/api\/projects\/([^/]+)\/handover$/; // T73h (#843)

function routeOf(method, path, env, query) {
  if (path.startsWith('/api/copilot/')) return relayOn(env ?? {}) ? copilotRoute(method, path) : null; // T71e1 (#666): off by default = 404 like an unknown path
  if (path.startsWith('/api/desk/')) return deskOn(env ?? {}) ? deskRoute(method, path) : null; // T86b4: off by default = 404
  if (path === '/api/runner/registration-token') return regOn(env ?? {}) && method === 'POST' ? { id: 'runner-reg', auth: true, write: true } : null; // T69b2a (#701): off by default = 404
  if (method === 'GET' && path === '/api/login') return query.has('to') && !deskOn(env ?? {}) ? null : { id: 'login' };
  if (method === 'GET' && path === '/api/version') return { id: 'version' }; // T88n: public, behind no switch
  if (method === 'GET' && path === '/api/install') return { id: 'install' };
  if (method === 'GET' && path === '/api/callback') return { id: 'callback' };
  if (method === 'POST' && path === '/api/session') return { id: 'session', write: true };
  if (method === 'GET' && path === '/api/me') return { id: 'me', auth: true };
  if (method === 'GET' && path === '/api/mine') return { id: 'mine', auth: true }; // T261 (#1589)
  if (method === 'POST' && path === '/api/invite' && invitesOn(env ?? {})) return { id: 'invite', auth: true, write: true }; // T92n: off by default = 404
  if (method === 'POST' && path === '/api/logout') return { id: 'logout', auth: true, write: true };
  if (method === 'POST' && path === '/api/make') return { id: 'make', auth: true, write: true }; // T125 (#1276)
  if (method === 'POST' && path === '/api/projects') return { id: 'projects', auth: true, write: true };
  const h = HANDOVER_RE.exec(path);
  if (h && method === 'POST' && handoverOn(env ?? {})) return { id: 'handover', auth: true, write: true, repo: h[1] };
  if (h && method === 'DELETE') return { id: 'handover-end', auth: true, write: true, repo: h[1] }; // also when lending is off: what was lent can always be given back
  const m = PROJECT_RE.exec(path);
  if (m && method === 'GET') return { id: m[2], auth: true, repo: m[1] };
  return null;
}

function deskRoute(method, path) {
  const m = method === 'GET' ? CHANGE_RE.exec(path) : null;
  const route = m ? { id: 'desk-change', run: change, number: Number(m[1]) } : Object.hasOwn(DESK_ROUTES, `${method} ${path}`) ? DESK_ROUTES[`${method} ${path}`] : null;
  return route && { ...route, auth: true, desk: true };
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
  const now = deps.now ?? (() => Date.now()), people = deps.people ?? new Map();
  const sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  async function handle(request, env, seen) {
    if (isStopped(env)) return json(503, { error: 'stopped' }, { 'Retry-After': String(STOP_RETRY_S) }); // before everything: no URL, session, KV or GitHub
    const url = new URL(request.url);
    const route = routeOf(request.method, url.pathname, env, url.searchParams);
    const log = makeLog(deps.sink, route?.id ?? '');
    const missing = REQUIRED_ENV.filter((n) => typeof env?.[n] !== 'string' || !env[n] || env[n].startsWith('SET_'));
    if (missing.length) { log('config-missing', { status: 500, missing }); return json(500, { error: 'not-configured' }); }
    const origin = request.headers.get('Origin');
    const cors = origin === env.WIZARD_ORIGIN ? origin : null;
    if (request.method === 'OPTIONS') return cors ? ((relayOn(env) && url.pathname.startsWith('/api/copilot/')) || HANDOVER_RE.test(url.pathname) ? preflight(cors, 'GET, POST, PUT, DELETE') : preflight(cors)) : json(403, { error: 'origin' });
    const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
    if (!(await deps.limits.general(`ip:${ip}`))) { log('rate-limited', { status: 429 }); return withCors(json(429, { error: 'rate-limited' }), cors); }
    if (!route) return withCors(json(404, { error: 'not-found' }), cors);
    if (route.write && !route.oidc && !cors) { log('origin-refused', { status: 403 }); return json(403, { error: 'origin' }); }
    if (route.id === 'version') return withCors(json(200, buildInfo(env)), cors);
    try {
      const keys = await deriveKeys(env.SESSION_KEY);
      const ctx = { request, env, keys, kv: deps.kv, fetch: deps.fetch, people, now, sleep, log, waitUntil: deps.waitUntil };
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
      const session = await loadSession(ctx, { renews: route.id !== 'logout' });
      if (!session) return withCors(json(401, { error: 'unauthorized' }), cors);
      if (!(await deps.limits.general(`s:${session.sid}`))) { log('rate-limited', { status: 429 }); return withCors(json(429, { error: 'rate-limited' }), cors); }
      // T157 (#1357): the installation is over and the session only waits for the plan of its one project; whoever wants more signs in again, as after any other end of the sign-in
      const closed = () => { log('session-closing', { status: 401 }); return withCors(json(401, { error: 'session-closing' }), cors); };
      if (session.only && !CLOSING_ROUTES.includes(route.id)) return closed();
      let invited = true; // T92n: with INVITES off nothing is asked
      if (invitesOn(env)) {
        try { invited = await isInvited(env, session); } catch { log('invites-unavailable', { status: 503 }); return withCors(json(503, { error: 'invites-unavailable' }), cors); }
        if (!invited && !WITHOUT_INVITE.includes(route.id)) { log('not-invited', { status: 403 }); return withCors(json(403, { error: 'not-invited' }), cors); }
        Object.assign(seen, { route: route.id, session });
      }
      const trial = route.id === 'me' && invited && !session.desk && orgTrial(env) && (await trialCompanies({ ...ctx, session }).catch(() => new Set())).size > 0; // T288: only yes, never which company
      if (route.id === 'me') return withCors(json(200, { login: session.login, ...(Number.isInteger(session.uid) ? { uid: session.uid } : {}), ...(invitesOn(env) ? { invited } : {}), ...(session.desk?.name ? { project: session.desk.name } : {}), ...(trial ? { companies: true } : {}) }), cors);
      // T86b4: a session of the overview serves only the overview, one of the wizard only the wizard
      if (route.id !== 'logout' && Boolean(route.desk) !== Boolean(session.desk)) return withCors(json(403, { error: 'session-kind' }), cors);
      let body = {};
      if (route.write) {
        const r = await readJson(request, LIMITS.body);
        if (r.error) return withCors(json(r.status, { error: r.error }), cors);
        body = r.body;
        seen.body = body;
      }
      if (route.desk) return withCors(await route.run({ ...ctx, session, body, number: route.number, limit: deps.limits.desk }), cors);
      if (route.id === 'copilot-start') return withCors(await authorizeStart({ ...ctx, session, body }), cors);
      if (route.id === 'copilot-status') return withCors(await authorizeStatus({ ...ctx, session }), cors);
      if (route.id === 'copilot-revoke') return withCors(await authorizeRevoke({ ...ctx, session, body }), cors);
      if (route.id === 'runner-reg') return withCors(await registrationToken({ ...ctx, session, body }), cors);
      if (route.id === 'invite') {
        for (const key of [`ip:${ip}`, `u:${session.uid}`]) if (!(await deps.limits.invite(key))) { log('rate-limited', { status: 429 }); return withCors(json(429, { error: 'rate-limited' }), cors); }
        try { return withCors(await redeem({ ...ctx, session, body }), cors); } catch { log('invites-unavailable', { status: 503 }); return withCors(json(503, { error: 'invites-unavailable' }), cors); }
      }
      if (route.id === 'logout') return withCors(await logout({ ...ctx, session }), cors);
      if (route.id === 'mine') return withCors(await listMine({ ...ctx, session }), cors);
      if (route.id === 'make') return withCors(await makeProject({ ...ctx, session, body, limit: deps.limits.desk }), cors);
      if (route.id === 'projects') seen.target = typeof body.repo === 'string' ? await targetOf({ ...ctx, session }, encodeURIComponent(body.repo)) : null;
      if (route.id === 'projects') return withCors(await createProject({ ...ctx, session, body }), cors);
      const target = route.id === 'handover-end' ? repoOfPath(route.repo, session.login, { company: true }) : await targetOf({ ...ctx, session }, route.repo); // what was lent can be given back also after ORG_PROJECTS was switched off
      if (!target) return withCors(json(400, { error: 'repo' }), cors);
      if (session.only && `${target.owner}/${target.name}`.toLowerCase() !== `${session.only.owner}/${session.only.name}`.toLowerCase()) return closed();
      seen.target = target;
      if (route.id === 'handover') return withCors(await handover({ ...ctx, session, target, body }), cors);
      if (route.id === 'handover-end') return withCors(await endHandover({ ...ctx, session, body }), cors);
      if (route.id === 'progress') return withCors(await progress({ ...ctx, session, target }), cors);
      if (route.id === 'picture') return withCors(await picture({ ...ctx, session, target }), cors);
      return withCors(await lookup({ ...ctx, session, target }), cors);
    } catch (err) {
      // only a fixed code reaches the log and the answer: never err.message of something else (it could quote a value)
      const code = err instanceof GitHubError ? err.code : ['session-key', 'app-key'].includes(err?.message) ? err.message : 'internal';
      const status = err instanceof GitHubError ? (err.status === 401 ? 401 : err.status === 422 ? 409 : 502) : 500;
      log('error', { status, code });
      return withCors(json(status, { error: code }), cors);
    }
  }
  /** T92q (#1048): the answer leaves first; what it says about the way of an invited person is written afterwards from a copy (steps.mjs). Without INVITES `seen` stays empty. */
  return async function answer(request, env) {
    const seen = {};
    const response = await handle(request, env, seen);
    if (seen.session) {
      const work = measure({ env, kv: deps.kv, now, log: makeLog(deps.sink, seen.route) }, seen, response.clone());
      deps.waitUntil?.(work);
    }
    return response;
  };
}
