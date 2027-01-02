// Answers the External Evaluation rule of Cloudflare Access (T84b, #811): "may this person enter this app?". The only public Worker of the company.
// GET /keys = public key of the answers. GET /alive = the core asks whether this gate counts openings (usage.mjs); always the same answer. POST /evaluate = { token } signed by the company's Cloudflare -> { token } signed by us.
// A request that Cloudflare did not sign gets one fixed refusal BEFORE the list is read, so it learns nothing about who is on it.
import { WorkerEntrypoint } from 'cloudflare:workers';
import { cleanEmail, isAud, readSignIn, verifyAccessJwt } from './access-jwt.mjs';
import { closedFor, mayAsk, mayEnter, stoppedFor } from './people.mjs';
import { leaveProof } from './proof.mjs';
import { officeKeys } from './office/office-key.mjs';
import { publicKeys, signJwt } from './signing-key.mjs';
import { countOpening, leaveAlive } from './usage.mjs';

const ANSWER_TTL_SEC = 60;
/** An answer stamped with the second that has just begun looks like one from the future to a clock a moment behind, and somebody who may enter is refused (27. 12. 2026, #1259). */
const STAMPED_BACK_SEC = 30;
const MAX_BODY = 300 * 1024;
const KEYS_MEMORY_MS = 5 * 60_000; // short: after a leaked key is replaced the old one must stop being published soon
const answer = (body, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

/** The request body up to MAX_BODY; a bigger one is refused without reading the rest. */
async function readToken(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request.body ?? []) {
    size += chunk.byteLength;
    if (size > MAX_BODY) return null;
    chunks.push(chunk);
  }
  try { return JSON.parse(await new Blob(chunks).text()).token; } catch { return null; }
}

/** Claims of a genuine question. The sign-in token of an employee is signed by the same keys: `identity` and `nonce` tell the two apart. */
async function readQuestion(request, env) {
  const claims = await verifyAccessJwt(await readToken(request), env.TEAM_DOMAIN);
  if (!claims || typeof claims.nonce !== 'string' || !claims.nonce || !claims.identity || claims.type === 'app') return null;
  if (claims.iss !== undefined && claims.iss !== `https://${env.TEAM_DOMAIN}`) return null;
  return claims;
}

let published = null; // { keys, at }: the public part only, so that a flood of GET /keys does not read the database every time

async function keys(env) {
  if (!published || Date.now() - published.at > KEYS_MEMORY_MS) published = { keys: await publicKeys(env.DB), at: Date.now() };
  return published.keys;
}

async function evaluate(request, env, ctx) {
  const claims = await readQuestion(request, env);
  if (!claims) return answer({ error: 'denied' }, 403);
  const [aud, ...more] = [claims.aud].flat();
  const email = cleanEmail(claims.identity.email);
  let success = false;
  try {
    success = isAud(aud) && more.length === 0 && email !== null && await mayEnter(env.DB, aud, email);
    const now = Math.floor(Date.now() / 1000);
    return answer({ token: await signJwt(env.DB, { success, iat: now - STAMPED_BACK_SEC, exp: now + ANSWER_TTL_SEC, nonce: claims.nonce }) });
  } finally { leaveProof(ctx, env.DB, success); }
}

const MICROSOFT = '/m365'; // the office as Microsoft knows it (office/microsoft.mjs): only the public part of a key, no secret and nothing about people
const openId = (origin) => { const issuer = `${origin}${MICROSOFT}`; return { issuer, jwks_uri: `${issuer}/keys`, id_token_signing_alg_values_supported: ['RS256'], response_types_supported: ['id_token'], subject_types_supported: ['public'] }; };

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url), route = `${request.method} ${url.pathname}`;
    try {
      if (route === 'GET /keys') return answer(await keys(env));
      if (route === 'GET /alive') { leaveAlive(ctx, env.DB); return answer({ ok: true }); }
      if (route === 'POST /evaluate') return await evaluate(request, env, ctx);
      if (route === `GET ${MICROSOFT}/.well-known/openid-configuration`) return answer(openId(url.origin));
      if (route === `GET ${MICROSOFT}/keys`) return answer(await officeKeys(env.DB));
      return answer({ error: 'not-found' }, 404);
    } catch {
      console.log(JSON.stringify({ event: 'gate-failed', route: route.slice(0, 40) }));
      return answer({ error: 'unavailable' }, 503); // no signed answer = Cloudflare keeps the door closed
    }
  },
};

/** For the locks of the apps, over a service binding inside the same account; it has no public address.
 *  The code of the calling app is NOT trusted (T84k, #858), and the gate does not know which app calls: it only sees whoever holds the token. App and person are read
 *  from the token that Cloudflare signed, so an app learns only about a person whose token it holds. Never add a parameter with an app number or an e-mail. */
export class PeopleList extends WorkerEntrypoint {
  async mayEnter(token) {
    const signIn = await readSignIn(token, this.env.TEAM_DOMAIN);
    if (signIn === null) return false;
    let success = false;
    try { return success = await mayEnter(this.env.DB, signIn.aud, signIn.email); } finally {
      leaveProof(this.ctx, this.env.DB, success);
      if (success) countOpening(this.ctx, this.env.DB, signIn.aud, signIn.email); // that the app was opened, never by whom (usage.mjs)
    }
  }

  /** The AI of a person asks an app (T209, #1420): true = this person may enter this app AND asking is switched on for it. One plain yes / no, so an app cannot learn which of the two is missing. It is no opening, so it is not counted. */
  async mayAsk(token) {
    const signIn = await readSignIn(token, this.env.TEAM_DOMAIN);
    return signIn !== null && mayAsk(this.env.DB, signIn.aud, signIn.email);
  }

  /** Only for the text of the "Locked" page (T92m, #1012): true = this person may enter this app, but all apps are closed now. Somebody who is not on the list gets false.
   *  A method of its own, so that `mayEnter` stays a plain yes / no. */
  async appsClosed(token) {
    const signIn = await readSignIn(token, this.env.TEAM_DOMAIN);
    return signIn !== null && closedFor(this.env.DB, signIn.aud, signIn.email);
  }

  /** The same for one app (T120, #1263): true = this person may enter this app, but the administrator stopped it. */
  async appStopped(token) {
    const signIn = await readSignIn(token, this.env.TEAM_DOMAIN);
    return signIn !== null && stoppedFor(this.env.DB, signIn.aud, signIn.email);
  }
}
