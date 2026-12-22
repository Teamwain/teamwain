// Answers the External Evaluation rule of Cloudflare Access (T84b, #811): "may this person enter this app?". The only public Worker of the company.
// GET /keys = public key of the answers. POST /evaluate = { token } signed by the company's Cloudflare -> { token } signed by us.
// A request that Cloudflare did not sign gets one fixed refusal BEFORE the list is read, so it learns nothing about who is on it.
import { WorkerEntrypoint } from 'cloudflare:workers';
import { cleanEmail, isAud, verifyAccessJwt } from './access-jwt.mjs';
import { mayEnter } from './people.mjs';
import { publicKeys, signJwt } from './signing-key.mjs';

const ANSWER_TTL_SEC = 60;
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

async function evaluate(request, env) {
  const claims = await readQuestion(request, env);
  if (!claims) return answer({ error: 'denied' }, 403);
  const [aud, ...more] = [claims.aud].flat();
  const email = cleanEmail(claims.identity.email);
  const success = isAud(aud) && more.length === 0 && email !== null && await mayEnter(env.DB, aud, email);
  const iat = Math.floor(Date.now() / 1000);
  return answer({ token: await signJwt(env.DB, { success, iat, exp: iat + ANSWER_TTL_SEC, nonce: claims.nonce }) });
}

export default {
  async fetch(request, env) {
    const route = `${request.method} ${new URL(request.url).pathname}`;
    try {
      if (route === 'GET /keys') return answer(await keys(env));
      if (route === 'POST /evaluate') return await evaluate(request, env);
      return answer({ error: 'not-found' }, 404);
    } catch {
      console.log(JSON.stringify({ event: 'gate-failed', route: route.slice(0, 40) }));
      return answer({ error: 'unavailable' }, 503); // no signed answer = Cloudflare keeps the door closed
    }
  },
};

/** For the locks of the apps, over a service binding inside the same account; it has no public address. */
export class PeopleList extends WorkerEntrypoint {
  async mayEnter(aud, email) {
    const clean = cleanEmail(email);
    return isAud(aud) && clean !== null && mayEnter(this.env.DB, aud, clean);
  }
}
