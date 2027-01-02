// worker/src/session.mjs — sign-in with GitHub and the session of the wizard backend (T28d, #468; no cookie session after the review of #473).
// Flow: GET /api/login (or GET /api/install, the app installed on ONE repository with "Request user authorization during installation")
//   -> random `state` in a signed short cookie on the Worker's domain + redirect to GitHub
//   -> GET /api/callback compares the state of the query with the cookie (400 on any mismatch), swaps the code for a user token, stores { login, uid, token }
//      ENCRYPTED in KV under a random session id, and redirects to WIZARD_URL#code=<one-time code> (random, 60 s, single use, stored under its hash)
//   (T86b4: `?to=desk` = the project overview: the signed cookie carries it, the way back is WIZARD_URL + `prehled/`; such a session serves only the overview, desk.mjs)
//   -> the page calls POST /api/session {code} -> {token} (the signed session id) and sends `Authorization: Bearer <token>`; the GitHub token never leaves the Worker.
import { decryptJson, encryptJson, randomToken, safeEqual, sha256, sign, unsign } from './crypto.mjs';
import { authorizeUrl, currentUser, exchangeCode, GitHubError, installUrl, refreshTokens, revokeUserToken } from './github.mjs';
import { orgOn, orgTrial } from './org.mjs';
import { bearerOf, clearCookie, cookieOf, empty, json, redirect, setCookie, STATE_COOKIE } from './http.mjs';

/** GET /api/login?account=other (T92v): the person is signed in with an account that has no invitation and wants another one. */
const OTHER_ACCOUNT = 'other';
export const STATE_TTL_SEC = 600;
/** A user token of a GitHub App expires after 8 hours. A session without a refresh token (the overview, or an App that gives none) never outlives it. */
export const SESSION_MAX_SEC = 8 * 3600;
/** CH56 (Filip 1. 1. 2027): how long a person stays signed in to the wizard. The access to GitHub still lives 8 hours at most; our server renews it with the refresh token, which is encrypted in KV and never leaves the Worker. */
export const STAY_SEC = 30 * 24 * 3600;
/** The access is renewed this long before its end, so no request meets an old one. */
export const RENEW_SEC = 600;
/** T157 (#1357): how long the sign-in may still serve the last page of the wizard once Claude is connected (`leaveOpen`): the plan comes a few minutes later. */
export const CLOSING_MAX_SEC = 3600;
/** The only routes such a session may use, and only for its one project (app.mjs): a new route is closed until somebody adds it here. */
export const CLOSING_ROUTES = Object.freeze(['progress', 'handover', 'handover-end', 'logout']);
/** Life of the one-time code of the redirect (60 s is also the shortest TTL Cloudflare KV accepts). */
export const CODE_TTL_SEC = 60;
/** How long the "this code was taken" marker lives: longer than the code and than the time KV needs to spread a delete (about 60 s). */
export const TAKEN_TTL_SEC = 600;
const CODE_RE = /^[A-Za-z0-9_-]{40,64}$/;
const ID_RE = /^[1-9][0-9]{0,15}$/;
export const kvKey = (sid) => `sess:${sid}`;
/** Which sessions end by themselves and when (seconds): what session-cron.mjs goes through. No token and no name is in it. */
export const CLOSING_PREFIX = 'closing:';
/** The KV life of a record written again: to `till`, the end of the original sign-in, never longer. null = under a minute is left, which KV cannot keep (the token is over by then as well). */
export const keepUntil = (till, nowSec) => (till - nowSec >= 60 ? { expirationTtl: till - nowSec } : null);
const codeKey = async (code) => `once:${await sha256(code)}`;
/** T86b4: which session took over from this one (`narrowSession`), so that ending the first ends the second too. */
const movedKey = (sid) => `moved:${sid}`;
const takenKey = (ck) => ck.replace(/^once:/, 'taken:');
/** T86b4 (#977): the page of the project overview, next to the wizard: the second and last address a sign-in returns to. */
export const DESK_PATH = 'prehled/';
export const DESK = 'desk';
const pageOf = (env, to) => (to === DESK ? new URL(DESK_PATH, env.WIZARD_URL).href : env.WIZARD_URL);
export const callbackUrl = (env) => `${env.WORKER_ORIGIN}/api/callback`;

async function stateCookie(keys, now, to = '') {
  const state = randomToken(32);
  const exp = Math.floor(now() / 1000) + STATE_TTL_SEC;
  return { state, cookie: setCookie(STATE_COOKIE, await sign(keys, `${state}~${exp}${to ? `~${to}` : ''}`), STATE_TTL_SEC) };
}

/** GET /api/login[?to=desk]: `to` is one fixed word (app.mjs lets it through only while the overview is on), never an address. */
export async function login({ request, env, keys, now }) {
  const q = new URL(request.url).searchParams;
  if (q.has('to') && q.get('to') !== DESK) return json(400, { error: 'to' });
  if (q.has('account') && q.get('account') !== OTHER_ACCOUNT) return json(400, { error: 'account' });
  const { state, cookie } = await stateCookie(keys, now, q.get('to') ?? '');
  return redirect(authorizeUrl({ clientId: env.GH_APP_CLIENT_ID, redirectUri: callbackUrl(env), state, pick: q.has('account') }), [cookie]);
}

/**
 * GET /api/install[?target=<account id>[&repo=<repository id>]] -> the install page of the app with the account (and, when `repo` is given, only that repository) preselected,
 * plus our `state` (GitHub passes it back to the callback). Without `repo` the person chooses the repository on GitHub (T43: a private repository the app cannot see yet).
 * T125 (#1276): without `target` too, for a person who has not signed in yet: GitHub installs the app and signs them in on ONE page, then the wizard makes the project.
 * The ids are public numbers from /lookup; nothing secret goes through here. A `repo` that is present but not an id = 400.
 */
export async function install({ request, env, keys, now }) {
  const q = new URL(request.url).searchParams;
  const target = q.has('target') || q.has('repo') ? q.get('target') ?? '' : undefined;
  const repo = q.has('repo') ? q.get('repo') : null;
  if ((target !== undefined && !ID_RE.test(target)) || (repo !== null && !ID_RE.test(repo))) return json(400, { error: 'install-target' });
  const { state, cookie } = await stateCookie(keys, now);
  return redirect(installUrl({ slug: env.GH_APP_SLUG, targetId: target, repoId: repo ?? undefined, state }), [cookie]);
}

/** `{ to }` (where the sign-in returns) when the state cookie is signed, not expired and equal to `state` of the query, else null. */
async function stateMatches(request, keys, given, nowSec) {
  const payload = await unsign(keys, cookieOf(request, STATE_COOKIE));
  if (!payload || typeof given !== 'string' || !given) return null;
  const [state, exp, to = ''] = payload.split('~');
  return Number(exp) >= nowSec && safeEqual(state, given) ? { to } : null;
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
    return redirect(pageOf(env, known?.to), [clearCookie(STATE_COOKIE)]);
  }
  // T101c (#1141): the company lets only its owners add an app, so GitHub sent them a request. No sign-in either: the tab keeps its session and says what it waits for; that the app is there is never read from this address.
  if ((orgOn(env) || orgTrial(env)) && url.searchParams.get('setup_action') === 'request') {
    log('install-requested', { status: 302 });
    return redirect(`${pageOf(env, known?.to)}#install=requested`, [clearCookie(STATE_COOKIE)]);
  }
  if (!known) {
    log('oauth-bad-state');
    return json(400, { error: 'bad-state' }, { 'Set-Cookie': clearCookie(STATE_COOKIE) });
  }
  if (!code || code.length > 200) {
    // the person pressed "Cancel" on GitHub, or GitHub sent no code: back to the wizard with one of two fixed words, nothing of the query goes along
    log('login-refused', { status: 302 });
    return redirect(`${pageOf(env, known.to)}#signin=${url.searchParams.get('error') === 'access_denied' ? 'denied' : 'failed'}`, [clearCookie(STATE_COOKIE)]);
  }
  const { token, expiresIn, refresh, refreshIn } = await exchangeCode(fetch, { clientId: env.GH_APP_CLIENT_ID, clientSecret: env.GH_APP_CLIENT_SECRET, code, redirectUri: callbackUrl(env) });
  const user = await currentUser(fetch, token);
  const access = Math.min(SESSION_MAX_SEC, expiresIn ?? SESSION_MAX_SEC), stays = !!refresh && known.to !== DESK;
  const ttl = stays ? Math.min(STAY_SEC, refreshIn ?? STAY_SEC) : access;
  const sid = randomToken(32);
  await kv.put(kvKey(sid), await encryptJson(keys, { login: user.login, uid: user.id, token, exp: nowSec + ttl, ...(stays ? { refresh, tokenExp: nowSec + access } : {}), ...(known.to === DESK ? { desk: {} } : {}) }, kvKey(sid)), { expirationTtl: Math.max(60, ttl) });
  const once = randomToken(32);
  const ck = await codeKey(once);
  await kv.put(ck, await encryptJson(keys, { sid, exp: nowSec + CODE_TTL_SEC }, ck), { expirationTtl: CODE_TTL_SEC });
  log('login', { status: 302 });
  // the target is FIXED by the config (no `return_to` of the query: no open redirect); a fragment never reaches a server or a Referer
  return redirect(`${pageOf(env, known.to)}#code=${once}`, [clearCookie(STATE_COOKIE)]);
}

const pause = (ms) => new Promise((r) => { setTimeout(r, ms); });
/** One change in KV, which takes one write of a key a second: three times at most. @returns {Promise<boolean>} did it go through? */
async function patient(sleep, work) { for (let n = 1; n <= 3; n += 1) { try { await work(); return true; } catch { if (n < 3) await sleep(1100); } } return false; }
/**
 * Ends a session for good (T24c, #567): revokes the GitHub user token at GitHub (best effort, a failure is logged by its code only) and deletes the KV record.
 * Idempotent: an unknown or already ended session is fine. `reason` is a fixed word for the log.
 * T157 (#1357): a session that only waits for the plan (`only`) ends like this every day, so its token is not lost when GitHub refuses: the record stays, over at once (`exp: 0`, `loadSession` refuses it),
 * and the next regular run (session-cron.mjs) revokes the token. It is revoked BEFORE the record changes, so each key is written once (KV takes one write a second); a request cut off meanwhile is finished by that run too.
 */
export async function endSession({ env, keys, kv, fetch, now, log, sleep = pause }, sid, reason) {
  const record = await kv.get(kvKey(sid));
  const s = record ? await decryptJson(keys, record, kvKey(sid)) : null;
  if (s?.refresh) await patient(sleep, () => kv.put(endedKey(sid), '1', { expirationTtl: 600 })); // before the delete, which comes also when this does not go through
  if (!s?.only && !await patient(sleep, () => kv.delete(kvKey(sid)))) throw new GitHubError('session-store', 502);
  let refused = false;
  if (typeof s?.token === 'string') {
    try { await revokeUserToken(fetch, { clientId: env.GH_APP_CLIENT_ID, clientSecret: env.GH_APP_CLIENT_SECRET, token: s.token }); } catch (err) { refused = true; log('token-revoke-failed', { code: err instanceof GitHubError ? err.code : 'internal', status: err?.status }); }
  }
  if (s?.only) {
    const keep = refused ? keepUntil(s.till, Math.floor(now() / 1000)) : null;
    if (keep) { await kv.put(kvKey(sid), await encryptJson(keys, { ...s, exp: 0 }, kvKey(sid)), keep); await kv.put(CLOSING_PREFIX + sid, '0', keep); } else { await kv.delete(kvKey(sid)); await kv.delete(CLOSING_PREFIX + sid); }
  }
  log('session-ended', { code: reason });
  const moved = await kv.get(movedKey(sid));
  const next = moved ? (await decryptJson(keys, moved, movedKey(sid)))?.sid : null;
  if (typeof next === 'string') { await kv.delete(movedKey(sid)); await endSession({ env, keys, kv, fetch, now, log, sleep }, next, reason); }
}

/**
 * T157 (#1357): the installation with Claude is done and the page still waits for the plan. The session goes on for at most CLOSING_MAX_SEC (never past its own end), bound to `project` = { owner, name, id }.
 * -> the seconds left; asked again it never gets longer. The record stays in KV until the end it had BEFORE, because the Cron Trigger needs the token to revoke it at GitHub with no page open
 * (session-cron.mjs); `loadSession` refuses it from its new end on. KV may serve the old record elsewhere for about a minute: to the same person, who had these rights a moment ago.
 */
export async function leaveOpen({ keys, kv, now, session, log }, project) {
  const nowSec = Math.floor(now() / 1000);
  if (session.only) return session.exp - nowSec;
  const exp = Math.min(session.exp, nowSec + CLOSING_MAX_SEC), keep = { expirationTtl: Math.max(60, session.exp - nowSec) };
  await kv.put(CLOSING_PREFIX + session.sid, String(exp), keep); // first: a session without it would not be ended by itself
  await kv.put(kvKey(session.sid), await encryptJson(keys, { login: session.login, uid: session.uid, token: session.token, exp, till: session.exp, only: project }, kvKey(session.sid)), keep);
  log('session-closing', { status: 200 });
  return exp - nowSec;
}

/** The person renamed their account after the sign-in: the project is still theirs (the number of an account never changes), only the name we keep is old, so everything would end with `repo-moved`. The same when somebody else has taken the old name meanwhile: the project under it is theirs, and the name of our sign-in is over. A new sign-in knows the new name (T101h). */
export async function renamed(ctx, repo) {
  if (ctx.target?.org || !Number.isInteger(ctx.session.uid)) return null;
  const { id, login } = repo?.owner ?? {}, nameTaken = Number.isInteger(id) && String(login).toLowerCase() === String(ctx.session.login).toLowerCase();
  if (id !== ctx.session.uid && !nameTaken) return null;
  await endSession(ctx, ctx.session.sid, 'renamed');
  return json(401, { error: 'renamed' });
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
  const replay = async (sid) => { log('code-replayed', { status: 401 }); if (typeof sid === 'string') await endSession({ env, keys, kv, fetch, now, log }, sid, 'replay'); return json(401, { error: 'unauthorized' }); };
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

/**
 * T86b4: the session of the overview bound to ONE project, with the narrowed token, under a NEW id (KV may go on serving the old record of the old one for a minute); the old session ends and its wide
 * token is revoked. -> the same answer as `openSession`.
 */
export async function narrowSession(ctx, { token, project }) {
  const { keys, kv, now, session } = ctx;
  const left = session.exp - Math.floor(now() / 1000);
  const sid = randomToken(32);
  await kv.put(kvKey(sid), await encryptJson(keys, { login: session.login, uid: session.uid, token, exp: session.exp, desk: project }, kvKey(sid)), { expirationTtl: Math.max(60, left) });
  await endSession(ctx, session.sid, 'narrowed');
  const mk = movedKey(session.sid); // after it: a code of the sign-in presented twice (`openSession`) still ends whoever holds the session now
  await kv.put(mk, await encryptJson(keys, { sid }, mk), { expirationTtl: TAKEN_TTL_SEC });
  return { token: await sign(keys, sid), expiresIn: left };
}

/** The renewals under way in this running Worker: session -> when it began. Only the time, never the work itself: a request of a Worker may not wait for what another request has started, and one that was cut off may not hold the others for good. */
const renewing = new Map();
/** How long GitHub may take, and how long the others look for the new record. */
export const RENEW_LIMIT_MS = 8000;
const RENEW_LOOKS = 10, RENEW_WAIT_MS = 500;
/** KV shows a new record elsewhere after a minute or so. Until then a refused refresh token may only mean that somebody was faster, so the page is told to ask again. */
export const REFUSED_MS = 90_000;
const refusedKey = (sid) => `refused:${sid}`, REFUSED_TTL_SEC = 86400;
/** This sign-in was ended: a renewal that was under way must not bring it back. */
const endedKey = (sid) => `ended:${sid}`;
const later = () => new GitHubError('session-renewing', 503);

/** The record somebody else has renewed meanwhile, null = it was ended, undefined = nothing new came. */
async function renewedBy({ keys, kv, sleep }, sid, s) {
  for (let n = 0; n < RENEW_LOOKS; n += 1) {
    const record = await kv.get(kvKey(sid)), cur = record ? await decryptJson(keys, record, kvKey(sid)) : null;
    if (!cur) return null;
    if (cur.refresh !== s.refresh) return cur;
    await sleep(RENEW_WAIT_MS);
  }
  return undefined;
}

/**
 * CH56: the record with a new access to GitHub, or null = GitHub does not take the refresh token any more (the person took our right back, or it is over), so they sign in again. The record keeps its end: nobody stays signed in for longer
 * by using the wizard. A trouble at GitHub ends nobody: the old access serves as long as it lives, then the request fails and the next one tries again.
 */
async function renewNow(ctx, sid, s) {
  const { env, keys, kv, fetch, now, log, sleep } = ctx, nowSec = Math.floor(now() / 1000);
  const record = await kv.get(kvKey(sid)), stored = record ? await decryptJson(keys, record, kvKey(sid)) : null; // a request that read the record before another one had renewed it comes here after the renewal is over: a refresh token is used once
  if (!stored || stored.refresh !== s.refresh) return stored;
  let t;
  try { t = await refreshTokens(fetch, { clientId: env.GH_APP_CLIENT_ID, clientSecret: env.GH_APP_CLIENT_SECRET, refresh: s.refresh, limitMs: RENEW_LIMIT_MS }); } catch (err) {
    if (!(err instanceof GitHubError) || err.code !== 'refresh-rejected') { if (s.tokenExp > nowSec) return s; throw err; }
    const cur = await renewedBy(ctx, sid, s); if (cur !== undefined) return cur;
    const print = (await sha256(s.refresh)).slice(0, 16), [at, which] = String(await kv.get(refusedKey(sid)) ?? '').split(' '), since = which === print ? Number(at) : 0; // a mark of an older refresh token says nothing about this one
    if (!since) await patient(sleep, () => kv.put(refusedKey(sid), `${now()} ${print}`, { expirationTtl: REFUSED_TTL_SEC }));
    if (!since || now() - since < REFUSED_MS) throw later();
    log('session-renew-refused', { status: 401 });
    await endSession(ctx, sid, 'refused');
    return null;
  }
  const next = { ...s, token: t.token, refresh: t.refresh, tokenExp: nowSec + Math.min(SESSION_MAX_SEC, t.expiresIn ?? SESSION_MAX_SEC) }, sealed = await encryptJson(keys, next, kvKey(sid));
  if (!await patient(sleep, () => kv.put(kvKey(sid), sealed, { expirationTtl: Math.max(60, s.exp - nowSec) }))) log('session-renew-unsaved', { status: 500 }); // the old tokens are over, so the new ones must not get lost
  if (await kv.get(endedKey(sid))) { // signed out meanwhile: looked at after the write, so the record does not come back (in another location KV may show the mark a minute later)
    await patient(sleep, () => kv.delete(kvKey(sid)));
    await revokeUserToken(fetch, { clientId: env.GH_APP_CLIENT_ID, clientSecret: env.GH_APP_CLIENT_SECRET, token: t.token }).catch((err) => log('token-revoke-failed', { code: err instanceof GitHubError ? err.code : 'internal', status: err?.status }));
    return null;
  }
  log('session-renewed', { status: 200 });
  return next;
}
async function renew(ctx, sid, s) {
  const began = renewing.get(sid), at = ctx.now();
  if (began !== undefined && at - began < 2 * RENEW_LIMIT_MS) { const cur = await renewedBy(ctx, sid, s); if (cur !== undefined) return cur; if (!renewing.has(sid) && s.tokenExp > Math.floor(ctx.now() / 1000)) return s; throw later(); } // the other one has ended without a new access: the old one still serves
  renewing.set(sid, at);
  const work = renewNow(ctx, sid, s).finally(() => renewing.delete(sid));
  ctx.waitUntil?.(work.catch(() => {})); // the page may be closed or loaded again meanwhile: what GitHub gave is still stored
  return work;
}

/** `{ sid, login, uid, token, exp }` (and `desk` = a session of the overview: `{}` before a project is chosen, then `{ owner, name, id }`; `only` = the one project of a session that is about to end, `leaveOpen`; `stays` = it is renewed for STAY_SEC) of a valid Bearer session, or null (no header, bad signature, unknown / expired / unreadable record). */
/** `renews: false` = the sign-out: the record is enough for it, GitHub is not asked for a new access first (CH56). */
export async function loadSession(ctx, { renews = true } = {}) {
  const { request, keys, kv, now } = ctx;
  const sid = await unsign(keys, bearerOf(request));
  if (!sid) return null;
  const record = await kv.get(kvKey(sid));
  if (!record) return null;
  let s = await decryptJson(keys, record, kvKey(sid));
  if (renews && s?.refresh && s.exp > Math.floor(now() / 1000) && !(s.tokenExp > Math.floor(now() / 1000) + RENEW_SEC)) s = await renew(ctx, sid, s);
  if (!s || typeof s.token !== 'string' || typeof s.login !== 'string' || !(s.exp > Math.floor(now() / 1000))) return null;
  return { sid, login: s.login, uid: s.uid, token: s.token, exp: s.exp, ...(s.desk ? { desk: s.desk } : {}), ...(s.only ? { only: s.only } : {}), ...(s.refresh ? { stays: true } : {}) };
}

