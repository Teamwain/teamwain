// worker/src/copilot.mjs — Copilot relay (T71e1, #666): the Worker assigns an issue to Copilot on behalf of the user, no token in the user's repo.
// Off unless COPILOT_RELAY = "on" (app.mjs answers 404). Flow (variant B, own OAuth round only for the relay; the session never keeps a refresh token):
//   POST /api/copilot/authorize {repo} (Bearer) -> admin + app installed checked -> { url } = signed ticket link (one use: nonce in KV, 120 s) (a navigation cannot carry a Bearer header)
//   GET  /api/copilot/authorize?ticket= -> state cookie + redirect to GitHub;  GET /api/copilot/callback -> code swapped HERE (refresh token kept), admin re-checked,
//   record { login, uid, accessToken, accessExp, refreshToken, refreshExp } stored ENCRYPTED in KV `copilot:<repository_id>` (AAD = the key).
//   DELETE /api/copilot/authorize (Bearer) -> record deleted + token revoked;  POST /api/copilot/assign (GitHub Actions OIDC JWT, no shared secret) -> refresh if needed, assign.
import { appJwt, decryptJson, encryptJson, randomToken, safeEqual, sign, unsign } from './crypto.mjs';
import { API, authorizeUrl, currentUser, getRepo, GitHubError, repoInstallation, revokeUserToken, WEB } from './github.mjs';
import { clearCookie, cookieOf, empty, json, redirect, setCookie, STATE_COOKIE } from './http.mjs';
import { repoOfPath } from './input.mjs';
import { verifyOidc } from './oidc.mjs';
import { orgProblem } from './org.mjs';
import { renamed } from './session.mjs';

/** REST login of the agent. Copy of adapters/sessions-github-copilot/lib/constants.mjs (the Worker has its own package); a test pins both equal. */
export const COPILOT_ASSIGNEE = 'copilot-swe-agent[bot]';
export const TICKET_TTL_SEC = 120;
export const STATE_TTL_SEC = 600;
export const ASSIGN_PER_HOUR = 30;
export const REFRESH_MARGIN_SEC = 300;
const RETRY_DEFAULT_SEC = 3600;
const FULL_RE = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
const ID_RE = /^[1-9][0-9]{0,15}$/;
const recKey = (rid) => `copilot:${rid}`;
const DEFINITIVE = new Set(['bad_refresh_token', 'invalid_grant']); // the only answers of GitHub that mean "this refresh token is dead"
const oidcCache = {};
export const relayOn = (env) => env.COPILOT_RELAY === 'on';
const callbackUrl = (env) => `${env.WORKER_ORIGIN}/api/copilot/callback`;
const fail = (status, error, extra = {}) => json(status, { error, ...extra });

async function readRecord(ctx, rid) {
  const raw = await ctx.kv.get(recKey(rid));
  return raw ? decryptJson(ctx.keys, raw, recKey(rid)) : null;
}
const writeRecord = async (ctx, rid, rec) => ctx.kv.put(recKey(rid), await encryptJson(ctx.keys, rec, recKey(rid)));

/** Token request of the OAuth app (code or refresh) -> record fields. The secret goes only in the POST body to github.com; a failure carries a fixed code.
 *  'refresh-rejected' = GitHub says the refresh token is dead; 'refresh-disabled' = no refresh token in the answer; anything else (network, 5xx, 429) is NOT a verdict on the token. */
async function tokenRequest(ctx, params, code) {
  let res;
  try {
    res = await ctx.fetch(`${WEB}/login/oauth/access_token`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'User-Agent': 'teamwain-wizard' },
      body: JSON.stringify({ client_id: ctx.env.GH_APP_CLIENT_ID, client_secret: ctx.env.GH_APP_CLIENT_SECRET, ...params }),
    });
  } catch { throw new GitHubError(code, 502); }
  if (res.status === 429) throw new GitHubError('rate-limited', 429);
  if (!res.ok) throw new GitHubError(code, 502);
  const data = await res.json().catch(() => null);
  if (DEFINITIVE.has(data?.error)) throw new GitHubError('refresh-rejected', 400);
  if (typeof data?.access_token !== 'string' || !data.access_token) throw new GitHubError(code, 502);
  if (typeof data.refresh_token !== 'string' || !data.refresh_token) throw new GitHubError('refresh-disabled', 409); // the App has "Expire user authorization tokens" off
  const nowSec = Math.floor(ctx.now() / 1000);
  const at = (s, d) => nowSec + (Number.isInteger(s) ? s : d);
  return { accessToken: data.access_token, accessExp: at(data.expires_in, 8 * 3600), refreshToken: data.refresh_token, refreshExp: at(data.refresh_token_expires_in, 180 * 86400) };
}

/** `{ repo, repoId, branch }` (default branch) when the user token has admin on the repo, else null. GitHub follows an old name: a project handed over to somebody else is no longer the one that was named (T101h); `moved` = take it too, only for taking an access back. `{ denied }` = the signed-in person has only renamed their account: the answer that asks for a new sign-in. */
export async function adminRepo(ctx, token, full, { moved = false, uid = ctx.session?.uid } = {}) {
  const [owner, name] = full.split('/');
  const r = await getRepo(ctx.fetch, token, owner, name);
  const again = ctx.session && !moved && r && r.status !== 404 && orgProblem({ owner, name }, r, uid) ? await renamed(ctx, r) : null;
  if (again) return { denied: again };
  return r && r.status !== 404 && (moved || orgProblem({ owner, name }, r, uid) === null) && r.permissions?.admin === true && Number.isInteger(r.id) ? { repo: r.full_name, repoId: String(r.id), branch: typeof r.default_branch === 'string' ? r.default_branch : '' } : null;
}

/** POST /api/copilot/authorize {repo} (Bearer session) -> { url }. */
export async function authorizeStart(ctx) {
  const full = typeof ctx.body?.repo === 'string' ? ctx.body.repo : '';
  if (Object.keys(ctx.body).some((k) => k !== 'repo') || !FULL_RE.test(full) || !repoOfPath(full, ctx.session.login)) return fail(400, 'repo');
  const found = await adminRepo(ctx, ctx.session.token, full);
  if (found?.denied) return found.denied;
  if (!found) { ctx.log('copilot-not-admin', { status: 403 }); return fail(403, 'forbidden'); }
  const [owner, name] = full.split('/');
  if (!(await repoInstallation(ctx.fetch, await appJwt(ctx.env.GH_APP_ID, ctx.env.GH_APP_PRIVATE_KEY, Math.floor(ctx.now() / 1000)), owner, name))) return fail(409, 'app-not-installed');
  const exp = Math.floor(ctx.now() / 1000) + TICKET_TTL_SEC;
  const nonce = randomToken(16);
  await ctx.kv.put(`copilot-ticket:${nonce}`, '1', { expirationTtl: TICKET_TTL_SEC });
  const ticket = await sign(ctx.keys, `copilot-ticket~${nonce}~${found.repoId}~${found.repo}~${ctx.session.uid}~${exp}`);
  return json(200, { url: `${ctx.env.WORKER_ORIGIN}/api/copilot/authorize?ticket=${encodeURIComponent(ticket)}` });
}

/** GET /api/copilot/authorize?ticket= (top-level navigation) -> state cookie bound to repo and user + redirect to GitHub. */
export async function authorizeRedirect(ctx) {
  const payload = await unsign(ctx.keys, new URL(ctx.request.url).searchParams.get('ticket'));
  const [kind, nonce, rid, repo, uid, exp] = (payload ?? '').split('~');
  if (kind !== 'copilot-ticket' || !nonce || !ID_RE.test(rid ?? '') || !(Number(exp) >= Math.floor(ctx.now() / 1000))) return fail(400, 'bad-ticket');
  if (!(await ctx.kv.get(`copilot-ticket:${nonce}`))) return fail(400, 'bad-ticket');
  await ctx.kv.delete(`copilot-ticket:${nonce}`); // not atomic (KV): best effort, the ticket also lives only 120 s and the user must still sign in at GitHub
  const state = randomToken(32);
  const until = Math.floor(ctx.now() / 1000) + STATE_TTL_SEC;
  const cookie = setCookie(STATE_COOKIE, await sign(ctx.keys, `copilot-state~${state}~${until}~${rid}~${repo}~${uid}`), STATE_TTL_SEC);
  return redirect(authorizeUrl({ clientId: ctx.env.GH_APP_CLIENT_ID, redirectUri: callbackUrl(ctx.env), state }), [cookie]);
}

/** The only values the wizard fragment `#copilot=<value>` can carry (T71g): nothing of the request (repo, login, code) ever reaches it. wizard/js/notoken.js mirrors the set; a test compares them. */
export const COPILOT_RESULTS = Object.freeze({ ok: 'ok', denied: 'denied', off: 'off', expired: 'expired', failed: 'failed' });

/** GET /api/copilot/callback: swaps the code, re-checks user and admin, keeps the refresh token in KV only.
 *  Every outcome is a 302 to the wizard (`WIZARD_URL#copilot=<result>`) with the state cookie cleared: the browser never sees JSON (T71g). */
export async function authorizeCallback(ctx) {
  const back = (result) => redirect(`${ctx.env.WIZARD_URL}#copilot=${COPILOT_RESULTS[result]}`, [clearCookie(STATE_COOKIE)]);
  try {
    const q = new URL(ctx.request.url).searchParams;
    const [kind, state, exp, rid, repo, uid] = ((await unsign(ctx.keys, cookieOf(ctx.request, STATE_COOKIE))) ?? '').split('~');
    const given = q.get('state');
    if (kind !== 'copilot-state' || !state || !given || !safeEqual(state, given) || !(Number(exp) >= Math.floor(ctx.now() / 1000))) { ctx.log('oauth-bad-state'); return back('expired'); }
    const code = q.get('code');
    if (!code || code.length > 200) return back('expired');
    let t;
    try { t = await tokenRequest(ctx, { code, redirect_uri: callbackUrl(ctx.env) }, 'oauth-exchange'); } catch (err) {
      if (err instanceof GitHubError && err.code === 'refresh-disabled') { ctx.log('copilot-refresh-disabled', { status: 409 }); return back('off'); }
      throw err;
    }
    const user = await currentUser(ctx.fetch, t.accessToken);
    const found = String(user.id) === uid ? await adminRepo(ctx, t.accessToken, repo, { uid: user.id }) : null;
    if (!found || found.repoId !== rid) { ctx.log('copilot-not-admin', { status: 403 }); return back('denied'); }
    await writeRecord(ctx, rid, { login: user.login, uid: user.id, branch: found.branch, ...t });
    ctx.log('copilot-authorized', { status: 302, rid });
    return back('ok');
  } catch (err) {
    ctx.log('error', { status: 302, code: err instanceof GitHubError ? err.code : 'internal' }); // a fixed code only, never err.message
    return back('failed');
  }
}

/** GET /api/copilot/status?repo=<owner/name> (Bearer): `{ authorized }` = a record exists for the repo id. Owner of the repo only (same rule as authorizeStart); the record itself is never read or returned. */
export async function authorizeStatus(ctx) {
  const full = new URL(ctx.request.url).searchParams.get('repo') ?? '';
  if (!FULL_RE.test(full)) return fail(400, 'repo');
  if (!repoOfPath(full, ctx.session.login)) return fail(403, 'forbidden'); // not a repository of the signed-in user
  const found = await adminRepo(ctx, ctx.session.token, full);
  if (found?.denied) return found.denied;
  if (!found) return fail(403, 'forbidden');
  return json(200, { authorized: (await ctx.kv.get(recKey(found.repoId))) !== null });
}

/** DELETE /api/copilot/authorize {repo} (Bearer): admin of the repo only; deletes the record and revokes the token. */
export async function authorizeRevoke(ctx) {
  const full = typeof ctx.body?.repo === 'string' ? ctx.body.repo : '';
  if (!FULL_RE.test(full) || !repoOfPath(full, ctx.session.login)) return fail(400, 'repo');
  const found = await adminRepo(ctx, ctx.session.token, full, { moved: true });
  if (!found) return fail(403, 'forbidden');
  const rec = await readRecord(ctx, found.repoId);
  await ctx.kv.delete(recKey(found.repoId));
  if (rec) {
    try { await revokeUserToken(ctx.fetch, { clientId: ctx.env.GH_APP_CLIENT_ID, clientSecret: ctx.env.GH_APP_CLIENT_SECRET, token: rec.accessToken }); } catch (err) { ctx.log('token-revoke-failed', { code: err instanceof GitHubError ? err.code : 'internal', rid: found.repoId }); }
  }
  ctx.log('copilot-revoked', { status: 204, rid: found.repoId });
  return empty(204);
}

/** Records the call in an hourly counter (KV, best effort: get + put is not atomic, so a burst can overshoot a little) -> false when the limit is used up. */
async function underLimit(ctx, rid) {
  const key = `copilot-rate:${rid}:${Math.floor(ctx.now() / 3600_000)}`;
  const n = Number(await ctx.kv.get(key)) || 0;
  if (n >= ASSIGN_PER_HOUR) return false;
  await ctx.kv.put(key, String(n + 1), { expirationTtl: 3700 });
  return true;
}

/** The refresh token of `rec` is dead. Re-reads the record: when another call rotated it meanwhile use that one.
 *  Never deletes: KV is eventually consistent, so an "unchanged" re-read may still be a stale copy of a freshly rotated record
 *  (deleting it would force a needless re-authorization). A dead record is harmless (encrypted) and the next authorize overwrites it. -> access token or null. */
async function dropIfSame(ctx, rid, rec) {
  const cur = await readRecord(ctx, rid);
  if (cur && cur.refreshToken !== rec.refreshToken) return cur.accessToken;
  return null;
}

/** Valid access token of the record: refreshes when it ends within 5 minutes (or `force`); the NEW refresh token is stored before it is used.
 *  null = must authorize again. Network error, 5xx, 429 throw (502/429 for the caller) and never delete the record. */
async function freshToken(ctx, rid, rec, force = false) {
  const nowSec = Math.floor(ctx.now() / 1000);
  if (!force && rec.accessExp > nowSec + REFRESH_MARGIN_SEC) return rec.accessToken;
  if (!(rec.refreshExp > nowSec)) return dropIfSame(ctx, rid, rec);
  let t;
  try { t = await tokenRequest(ctx, { grant_type: 'refresh_token', refresh_token: rec.refreshToken }, 'oauth-refresh'); } catch (err) {
    if (err instanceof GitHubError && err.code === 'refresh-rejected') return dropIfSame(ctx, rid, rec);
    throw err;
  }
  await writeRecord(ctx, rid, { ...rec, ...t });
  return t.accessToken;
}

const assignCall = (ctx, claims, issue, token) => ctx.fetch(`${API}/repos/${claims.repository}/issues/${issue}/assignees`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'Content-Type': 'application/json', 'User-Agent': 'teamwain-wizard' },
  body: JSON.stringify({ assignees: [COPILOT_ASSIGNEE] }),
});
const limited = (ctx, rid, wait) => { ctx.log('rate-limited', { status: 429, rid }); return fail(429, 'rate-limited', { retryAfter: wait > 0 ? wait : RETRY_DEFAULT_SEC }); };

/** POST /api/copilot/assign {issue} with `Authorization: Bearer <Actions OIDC JWT>`. Only a run on the default branch recorded at authorize, not a pull_request event, may call it. */
export async function assign(ctx) {
  const claims = await verifyOidc(ctx.fetch, oidcCache, bearerToken(ctx.request), { audience: ctx.env.WORKER_ORIGIN, now: ctx.now() });
  if (!claims) { ctx.log('oidc-refused', { status: 401 }); return fail(401, 'unauthorized'); }
  const issue = ctx.body?.issue;
  if (Object.keys(ctx.body).some((k) => k !== 'issue') || !Number.isInteger(issue) || issue < 1) return fail(400, 'issue');
  const rid = claims.repositoryId;
  const rec = await readRecord(ctx, rid);
  if (!rec) return fail(404, 'not-authorized');
  if (!rec.branch || claims.ref !== `refs/heads/${rec.branch}` || !claims.eventName || claims.eventName.startsWith('pull_request')) { ctx.log('copilot-ref-refused', { status: 403, rid }); return fail(403, 'forbidden'); }
  if (!(await underLimit(ctx, rid))) return limited(ctx, rid, 0); // counted only for an authorized repo: an unauthorized call spends no quota
  const reauth = () => { ctx.log('copilot-reauthorize', { status: 401, rid }); return fail(401, 'reauthorize'); };
  try {
    let token = await freshToken(ctx, rid, rec);
    if (!token) return reauth();
    let res = await assignCall(ctx, claims, issue, token);
    if (res.status === 401) { // revoked or expired earlier than accessExp: one refresh (of the latest record) and one retry
      token = await freshToken(ctx, rid, (await readRecord(ctx, rid)) ?? rec, true);
      if (!token) return reauth();
      res = await assignCall(ctx, claims, issue, token);
      if (res.status === 401) return reauth();
    }
    ctx.log('copilot-assign', { status: res.status, rid });
    if (res.status === 201) return json(200, { ok: true });
    const wait = Number(res.headers.get('retry-after'));
    if (res.status === 429 || (res.status === 403 && res.headers.get('x-ratelimit-remaining') === '0')) return limited(ctx, rid, wait);
    return fail(502, 'github', { status: res.status });
  } catch (err) {
    if (err instanceof GitHubError && err.status === 429) return limited(ctx, rid, 0);
    throw err;
  }
}
const bearerToken = (request) => /^Bearer (\S{1,8192})$/.exec(request.headers.get('Authorization') ?? '')?.[1] ?? null;
