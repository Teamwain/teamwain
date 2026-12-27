// The lock of the internal app (T84b, #811). Runs before EVERY file and all data (`run_worker_first = true` in wrangler.toml).
// 1. The sign-in must be signed by Cloudflare for this team and this app. 2. A request other than GET and HEAD must come from the app's own address (same Origin).
// 3. The company's list of people must say yes, asked again on every request, and only after the whole body of a write has arrived.
// Anything missing, broken or slow = "Locked". Do not add a path that is answered before `unlock`; the app itself lives in app.mjs.
import { signedInEmail, signInToken } from './access-jwt.mjs';
import { readWhole } from './body.mjs';
import { APPS_CLOSED, lockedResponse, sealed } from './locked.mjs';
import { handleApp } from './app.mjs';

const LIST_TIMEOUT_MS = 5000;
const MAX_BODY = 1024 * 1024; // the biggest write of this app; raise it only if the app needs it, the body is held in memory

/** Asks the list (service binding PEOPLE) one question. The list gets the signed token and reads the app and the person from it itself: what an app says about itself is not proof.
 *  Only a plain `true` in time is a yes. */
async function saysYes(ask) {
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(resolve, LIST_TIMEOUT_MS, false); });
  try { return (await Promise.race([ask(), late])) === true; } finally { clearTimeout(timer); }
}

const onTheList = (env, request) => saysYes(() => env.PEOPLE.mayEnter(signInToken(request)));

/** Why a person was refused; only chooses the text. An older gate does not know the question = the usual refusal. */
async function whyNot(env, request) {
  try { return (await saysYes(() => env.PEOPLE.appsClosed(signInToken(request)))) ? APPS_CLOSED : 'not-on-the-list'; } catch { return 'not-on-the-list'; }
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
  try { return (await onTheList(env, request)) ? { email, input } : { reason: await whyNot(env, request) }; } catch { return { reason: 'list-unavailable' }; }
}

async function answer(request, env) {
  const { email, input = request, tooBig, reason } = await unlock(request, env);
  if (tooBig) return new Response(null, { status: 413 });
  if (!email) return lockedResponse(request, reason);
  return handleApp(input, env, { email });
}

export default {
  async fetch(request, env) {
    try { return sealed(await answer(request, env)); } catch (e) {
      console.error(e); // the app failed; without this catch Cloudflare would answer by itself, without the headers of `sealed`
      return sealed(new Response(null, { status: 500 }));
    }
  },
};
