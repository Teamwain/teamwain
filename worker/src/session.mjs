// worker/src/session.mjs — sign-in with GitHub and the session of the wizard backend (T28d, #468; no cookie session after the review of #473).
// Flow: GET /api/login (or GET /api/install, the app installed on ONE repository with "Request user authorization during installation")
//   -> random `state` in a signed short cookie on the Worker's domain + redirect to GitHub
//   -> GET /api/callback compares the state of the query with the cookie (400 on any mismatch), swaps the code for a user token, stores { login, uid, token }
//      ENCRYPTED in KV under a random session id, and redirects to WIZARD_URL#code=<one-time code> (random, 60 s, single use, stored under its hash)
//   -> the page calls POST /api/session {code} -> {token} (the signed session id) and sends `Authorization: Bearer <token>`; the GitHub token never leaves the Worker.
import { decryptJson, encryptJson, randomToken, safeEqual, sha256, sign, unsign } from './crypto.mjs';
import { authorizeUrl, currentUser, exchangeCode, GitHubError, installUrl, revokeUserToken } from './github.mjs';
import { bearerOf, clearCookie, cookieOf, empty, json, redirect, setCookie, STATE_COOKIE } from './http.mjs';

export const STATE_TTL_SEC = 600;
/** A user token of a GitHub App expires after 8 hours; the session never outlives it (no refresh token is kept). */
export const SESSION_MAX_SEC = 8 * 3600;
/** Life of the one-time code of the redirect (60 s is also the shortest TTL Cloudflare KV accepts). */
export const CODE_TTL_SEC = 60;
/** How long the "this code was taken" marker lives: longer than the code and than the time KV needs to spread a delete (about 60 s). */
export const TAKEN_TTL_SEC = 600;
const CODE_RE = /^[A-Za-z0-9_-]{40,64}$/;
const ID_RE = /^[1-9][0-9]{0,15}$/;
const kvKey = (sid) => `sess:${sid}`;
const codeKey = async (code) => `once:${await sha256(code)}`;
const takenKey = (ck) => ck.replace(/^once:/, 'taken:');
export const callbackUrl = (env) => `${env.WORKER_ORIGIN}/api/callback`;

async function stateCookie(keys, now) {
  const state = randomToken(32);
  const exp = Math.floor(now() / 1000) + STATE_TTL_SEC;
  return { state, cookie: setCookie(STATE_COOKIE, await sign(keys, `${state}~${exp}`), STATE_TTL_SEC) };
}

export async function login({ env, keys, now }) {
  const { state, cookie } = await stateCookie(keys, now);
  return redirect(authorizeUrl({ clientId: env.GH_APP_CLIENT_ID, redirectUri: callbackUrl(env), state }), [cookie]);
}

/**
 * GET /api/install?target=<account id>[&repo=<repository id>] -> the install page of the app with the account (and, when `repo` is given, only that repository) preselected,
 * plus our `state` (GitHub passes it back to the callback). Without `repo` the person chooses the repository on GitHub (T43: a private repository the app cannot see yet).
 * The ids are public numbers from /lookup; nothing secret goes through here. A `repo` that is present but not an id = 400.
 */
export async function install({ request, env, keys, now }) {
  const q = new URL(request.url).searchParams;
  const target = q.get('target');
  const repo = q.has('repo') ? q.get('repo') : null;
  if (!ID_RE.test(target ?? '') || (repo !== null && !ID_RE.test(repo))) return json(400, { error: 'install-target' });
  const { state, cookie } = await stateCookie(keys, now);
  return redirect(installUrl({ slug: env.GH_APP_SLUG, targetId: target, repoId: repo ?? undefined, state }), [cookie]);
}

/** true when the state cookie is signed, not expired and equal to `state` of the query. */
async function stateMatches(request, keys, given, nowSec) {
  const payload = await unsign(keys, cookieOf(request, STATE_COOKIE));
  if (!payload || typeof given !== 'string' || !given) return false;
  const [state, exp] = payload.split('~');
  return Number(exp) >= nowSec && safeEqual(state, given);
}

export async function callback({ request, env, keys, kv, fetch, now, log }) {
  const url = new URL(request.url);
  const nowSec = Math.floor(now() / 1000);
  const known = await stateMatches(request, keys, url.searchParams.get('state'), nowSec);
  const code = url.searchParams.get('code');
  // A person who already has the app only ADDS a repository to it; GitHub then comes back with `setup_action=update` and not always with our state or a code ("Redirect on update" of the app).
  // That is no sign-in: the code of the query is ignored, no session is made, the wizard tab goes on with the one it has (sessionStorage) and checks the repository itself.
  if (url.searchParams.get('setup_action') === 'update' && (!known || !code)) {
    log('install-updated', { status: 302 });
    return redirect(env.WIZARD_URL, [clearCookie(STATE_COOKIE)]);
  }
  if (!known) {
    log('oauth-bad-state');
    return json(400, { error: 'bad-state' }, { 'Set-Cookie': clearCookie(STATE_COOKIE) });
  }
  if (!code || code.length > 200) return json(400, { error: 'no-code' }, { 'Set-Cookie': clearCookie(STATE_COOKIE) });
  const { token, expiresIn } = await exchangeCode(fetch, { clientId: env.GH_APP_CLIENT_ID, clientSecret: env.GH_APP_CLIENT_SECRET, code, redirectUri: callbackUrl(env) });
  const user = await currentUser(fetch, token);
  const ttl = Math.min(SESSION_MAX_SEC, expiresIn ?? SESSION_MAX_SEC);
  const sid = randomToken(32);
  await kv.put(kvKey(sid), await encryptJson(keys, { login: user.login, uid: user.id, token, exp: nowSec + ttl }, kvKey(sid)), { expirationTtl: Math.max(60, ttl) });
  const once = randomToken(32);
  const ck = await codeKey(once);
  await kv.put(ck, await encryptJson(keys, { sid, exp: nowSec + CODE_TTL_SEC }, ck), { expirationTtl: CODE_TTL_SEC });
  log('login', { status: 302 });
  // the target is FIXED by the config (no `return_to` of the query: no open redirect); a fragment never reaches a server or a Referer
  return redirect(`${env.WIZARD_URL}#code=${once}`, [clearCookie(STATE_COOKIE)]);
}

/**
 * Ends a session for good (T24c, #567): revokes the GitHub user token at GitHub (best effort, a failure is logged by its code only) and deletes the KV record.
 * Idempotent: an unknown or already ended session is fine. `reason` is a fixed word for the log.
 */
export async function endSession({ env, keys, kv, fetch, log }, sid, reason) {
  const record = await kv.get(kvKey(sid));
  const s = record ? await decryptJson(keys, record, kvKey(sid)) : null;
  await kv.delete(kvKey(sid));
  if (typeof s?.token === 'string') {
    try { await revokeUserToken(fetch, { clientId: env.GH_APP_CLIENT_ID, clientSecret: env.GH_APP_CLIENT_SECRET, token: s.token }); } catch (err) { log('token-revoke-failed', { code: err instanceof GitHubError ? err.code : 'internal', status: err?.status }); }
  }
  log('session-ended', { code: reason });
}

/**
 * POST /api/session {code} -> {token, expiresIn}. The code works once and for 60 s; any other case = 401 without saying why.
 * KV has no atomic "take" (no compare-and-swap, a delete reaches other locations within about a minute), so single use is NOT left to a plain delete (T24c, #567):
 *  1. the first redeemer checks for the marker `taken:<hash>`, writes it (it holds the session id, encrypted, and a random nonce), deletes the code and re-reads the marker;
 *  2. a code that is gone but has the marker, a code still readable (stale) but with the marker, or a marker with another nonce = a REPLAY: the session behind it is ended
 *     (user token revoked, record deleted) and the caller gets 401.
 * So whoever presents the code second ends the session of whoever presented it first: a stolen code is useless once the person's own page has used it, and it is useless to the thief
 * as soon as the person's page tries (it always does). Residual risk, honest: two redeemers inside the same few milliseconds in different locations can both pass the checks
 * (KV has no compare-and-swap); the next step would be a PKCE-style verifier held by the wizard page (worker/README.md).
 */
export async function openSession({ body, env, keys, kv, fetch, now, log }) {
  const code = body?.code;
  if (Object.keys(body ?? {}).some((k) => k !== 'code') || typeof code !== 'string' || !CODE_RE.test(code)) return json(400, { error: 'code' });
  const ck = await codeKey(code);
  const tk = takenKey(ck);
  const refuse = () => { log('code-refused', { status: 401 }); return json(401, { error: 'unauthorized' }); };
  const replay = async (sid) => { log('code-replayed', { status: 401 }); if (typeof sid === 'string') await endSession({ env, keys, kv, fetch, log }, sid, 'replay'); return json(401, { error: 'unauthorized' }); };
  const record = await kv.get(ck);
  if (!record) {
    const taken = await kv.get(tk);
    if (!taken) return refuse();
    return replay((await decryptJson(keys, taken, tk))?.sid);
  }
  const nowSec = Math.floor(now() / 1000);
  const c = await decryptJson(keys, record, ck);
  if (!c || typeof c.sid !== 'string') { await kv.delete(ck); return refuse(); }
  if (await kv.get(tk)) return replay(c.sid); // the code is still readable here (KV spreads a delete slowly) but somebody has taken it already
  const mine = randomToken(16);
  await kv.put(tk, await encryptJson(keys, { sid: c.sid, n: mine }, tk), { expirationTtl: TAKEN_TTL_SEC });
  await kv.delete(ck);
  const seen = await decryptJson(keys, await kv.get(tk), tk);
  if (seen?.n !== mine) return replay(c.sid);
  if (!(c.exp >= nowSec)) return refuse();
  const s = await decryptJson(keys, await kv.get(kvKey(c.sid)), kvKey(c.sid));
  if (!s || !(s.exp > nowSec)) return json(401, { error: 'unauthorized' });
  log('session-opened', { status: 200 });
  return json(200, { token: await sign(keys, c.sid), expiresIn: s.exp - nowSec });
}

/** POST /api/logout (Bearer): the session ends now, the GitHub user token is revoked at GitHub. 204 also when GitHub could not be reached (the session is gone either way). */
export async function logout(ctx) {
  await endSession(ctx, ctx.session.sid, 'logout');
  return empty(204);
}

/** `{ sid, login, uid, token }` of a valid Bearer session, or null (no header, bad signature, unknown / expired / unreadable record). */
export async function loadSession({ request, keys, kv, now }) {
  const sid = await unsign(keys, bearerOf(request));
  if (!sid) return null;
  const record = await kv.get(kvKey(sid));
  if (!record) return null;
  const s = await decryptJson(keys, record, kvKey(sid));
  if (!s || typeof s.token !== 'string' || typeof s.login !== 'string' || !(s.exp > Math.floor(now() / 1000))) return null;
  return { sid, login: s.login, uid: s.uid, token: s.token };
}
