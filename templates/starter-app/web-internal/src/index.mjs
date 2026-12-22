// The lock of the internal app (T84b, #811). Runs before EVERY file and all data (`run_worker_first = true` in wrangler.toml).
// 1. The sign-in must be signed by Cloudflare for this team and this app. 2. A request other than GET and HEAD must come from the app's own address (same Origin).
// 3. The company's list of people must say yes, asked again on every request, and only after the whole body of a write has arrived.
// Anything missing, broken or slow = "Locked". Do not add a path that is answered before `unlock`; the app itself lives in app.mjs.
import { signedInEmail } from './access-jwt.mjs';
import { readWhole } from './body.mjs';
import { lockedResponse } from './locked.mjs';
import { handleApp } from './app.mjs';

const LIST_TIMEOUT_MS = 5000;
const MAX_BODY = 1024 * 1024; // the biggest write of this app; raise it only if the app needs it, the body is held in memory

/** Asks the list over the service binding PEOPLE. Only a plain `true` in time lets the person in. */
async function onTheList(env, email) {
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(resolve, LIST_TIMEOUT_MS, false); });
  try { return (await Promise.race([env.PEOPLE.mayEnter(env.ACCESS_AUD, email), late])) === true; } finally { clearTimeout(timer); }
}

/** -> `{ email, input }` of a person who may enter (`input` = the request with its body read), `{ tooBig }`, or `{ reason }`. */
async function unlock(request, env) {
  const email = await signedInEmail(request, env.TEAM_DOMAIN, env.ACCESS_AUD);
  if (!email) return { reason: 'no-valid-sign-in' };
  let input = request;
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    // Another site can make the browser of a signed-in person send a write here; its Origin gives it away.
    if (request.headers.get('Origin') !== new URL(request.url).origin) return { reason: 'foreign-origin' };
    try { input = await readWhole(request, MAX_BODY); } catch { return { reason: 'body-not-received' }; }
    if (!input) return { tooBig: true };
  }
  try { return (await onTheList(env, email)) ? { email, input } : { reason: 'not-on-the-list' }; } catch { return { reason: 'list-unavailable' }; }
}

export default {
  async fetch(request, env) {
    const { email, input = request, tooBig, reason } = await unlock(request, env);
    if (tooBig) return new Response(null, { status: 413, headers: { 'Cache-Control': 'no-store' } });
    if (!email) return lockedResponse(request, reason);
    const res = await handleApp(input, env, { email });
    const out = new Response(res.body, res);
    out.headers.set('Cache-Control', 'no-store'); // company data stay in no cache: a removed person has nothing left to open
    out.headers.set('X-Content-Type-Options', 'nosniff');
    out.headers.set('X-Frame-Options', 'DENY');
    return out;
  },
};
