// Verifies tokens signed by Cloudflare Access (T84b, #811). RS256 only, keys of ONE team, WebCrypto, no dependency.
// Every failure returns null: the caller stays locked. This file is byte for byte the same in web-internal and web-internal-people (a test compares them).
const TEAM_RE = /^[a-z0-9][a-z0-9-]{0,62}\.cloudflareaccess\.com$/;
const AUD_RE = /^[0-9a-f]{64}$/;
const EMAIL_RE = /^[\x21-\x3f\x41-\x7e]{1,64}@[a-z0-9.-]{1,190}$/i;
const KEYS_TTL_MS = 3600_000;
const FORCE_MIN_MS = 60_000;
const FETCH_TIMEOUT_MS = 5000;
const SKEW_SEC = 60;
const MAX_TOKEN = 256 * 1024;
const cache = new Map(); // team -> { keys, at, forcedAt }

export const isAud = (v) => typeof v === 'string' && AUD_RE.test(v);

/** Lower-case ASCII e-mail or null. The pattern refuses non-ASCII BEFORE lower-casing: some foreign letters turn into ASCII ones (the Kelvin sign becomes `k`), which would make two people one. */
export const cleanEmail = (v) => (typeof v === 'string' && EMAIL_RE.test(v.trim()) ? v.trim().toLowerCase() : null);

const bytes = (s) => Uint8Array.from(atob(s.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
const json = (s) => JSON.parse(new TextDecoder().decode(bytes(s)));

async function loadKeys(team, entry) {
  try {
    const res = await fetch(`https://${team}/cdn-cgi/access/certs`, { redirect: 'manual', signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    const data = res.ok ? await res.json() : null;
    if (Array.isArray(data?.keys)) { entry.keys = data.keys; entry.at = Date.now(); }
  } catch { /* unreachable or not JSON: no key, so locked */ }
}

/** The team's public key `kid`. Keys older than KEYS_TTL_MS are never used; an unknown kid reloads them at most once per FORCE_MIN_MS. */
async function findKey(team, kid) {
  if (!cache.has(team)) cache.set(team, { keys: [], at: -Infinity, forcedAt: -Infinity });
  const entry = cache.get(team);
  const find = () => entry.keys.find((k) => k?.kid === kid && k.kty === 'RSA');
  const fresh = () => Date.now() - entry.at <= KEYS_TTL_MS;
  if (!fresh()) await loadKeys(team, entry);
  else if (!find() && Date.now() - entry.forcedAt >= FORCE_MIN_MS) { entry.forcedAt = Date.now(); await loadKeys(team, entry); }
  return fresh() ? find() : undefined;
}

/** Claims of a token signed by `team` and valid now, else null. Audience and purpose are the caller's job. */
export async function verifyAccessJwt(token, team) {
  try {
    if (typeof team !== 'string' || !TEAM_RE.test(team) || typeof token !== 'string' || token.length > MAX_TOKEN) return null;
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const header = json(parts[0]);
    if (header.alg !== 'RS256' || typeof header.kid !== 'string') return null;
    const jwk = await findKey(team, header.kid);
    if (!jwk) return null;
    const alg = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
    const key = await crypto.subtle.importKey('jwk', { kty: 'RSA', n: jwk.n, e: jwk.e }, alg, false, ['verify']);
    if (!(await crypto.subtle.verify(alg.name, key, bytes(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`)))) return null;
    const claims = json(parts[1]);
    const now = Date.now() / 1000;
    if (!Number.isFinite(claims.exp) || claims.exp <= now) return null;
    if (!Number.isFinite(claims.iat) || claims.iat > now + SKEW_SEC) return null;
    if (claims.nbf !== undefined && !(claims.nbf <= now + SKEW_SEC)) return null;
    return claims;
  } catch { return null; }
}

/** `{ aud, email }`: the one application that a sign-in token of `team` was issued for, and the person; else null (missing or foreign token, another kind of token, not exactly one application). */
export async function readSignIn(token, team) {
  const claims = await verifyAccessJwt(token, team);
  if (!claims || claims.iss !== `https://${team}` || claims.type !== 'app') return null;
  const [aud, ...more] = [claims.aud].flat();
  const email = cleanEmail(claims.email);
  return isAud(aud) && more.length === 0 && email ? { aud, email } : null;
}

/** The number of the app when the token belongs to the watcher of the company (a machine, no person): `watchId` = its Client ID, no secret; else null. A sign-in of a person never passes here and a machine never passes `readSignIn`. */
export async function readWatcher(token, team, watchId) {
  const claims = await verifyAccessJwt(token, team);
  if (!claims || claims.iss !== `https://${team}` || claims.type !== 'app' || claims.email || typeof watchId !== 'string' || !watchId || claims.common_name !== watchId) return null;
  const [aud, ...more] = [claims.aud].flat();
  return isAud(aud) && more.length === 0 ? aud : null;
}

/** The sign-in token that Cloudflare Access adds to a request. It opens the app until it expires: never log it. */
export const signInToken = (request) => request.headers.get('Cf-Access-Jwt-Assertion');

/** E-mail of the person signed in to the application `aud` of `team`, else null. */
export async function signedInEmail(request, team, aud) {
  const signIn = await readSignIn(signInToken(request), team);
  return signIn && signIn.aud === aud ? signIn.email : null;
}
