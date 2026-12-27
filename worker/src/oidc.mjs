// worker/src/oidc.mjs — verifies a GitHub Actions OIDC JWT (T71e1, #666). RS256 only, JWKS of the issuer, no dependency (WebCrypto).
// Checks: signature, iss, aud === WORKER_ORIGIN, exp/nbf (60 s leeway), repository + repository_id. Any failure = null (the caller answers 401 without saying why).
import { b64urlDecode } from './crypto.mjs';

export const OIDC_ISSUER = 'https://token.actions.githubusercontent.com';
export const JWKS_URL = `${OIDC_ISSUER}/.well-known/jwks`;
export const JWKS_TTL_MS = 3600_000;
export const LEEWAY_SEC = 60;
const dec = new TextDecoder();
const part = (s) => { try { return JSON.parse(dec.decode(b64urlDecode(s))); } catch { return null; } };

export const FORCE_MIN_MS = 60_000;
const find = (cache, kid) => cache.keys?.find((k) => k.kid === kid && k.kty === 'RSA') ?? null;

/** Loads the JWKS into `cache` = { keys, at, forcedAt } (kept by the caller, memory). A failed or invalid answer leaves the cache as it was. */
async function load(fetchFn, cache, now) {
  try {
    const res = await fetchFn(JWKS_URL, { headers: { Accept: 'application/json' } });
    const data = res.ok ? await res.json() : null;
    if (Array.isArray(data?.keys)) { cache.keys = data.keys; cache.at = now; }
  } catch { /* invalid JSON or network: the caller answers 401 */ }
}

/** Key for `kid`. An unknown kid forces ONE refresh, at most once per FORCE_MIN_MS (an anonymous caller must not drive traffic to GitHub). */
async function jwk(fetchFn, cache, kid, now) {
  const stale = !cache.keys || now - cache.at > JWKS_TTL_MS;
  if (stale) await load(fetchFn, cache, now);
  let key = find(cache, kid);
  if (!key && !stale && !(now - (cache.forcedAt ?? -Infinity) < FORCE_MIN_MS)) { cache.forcedAt = now; await load(fetchFn, cache, now); key = find(cache, kid); }
  return key;
}

/** -> `{ repository, repositoryId, ref, eventName }` or null. */
export async function verifyOidc(fetchFn, cache, token, { audience, now }) {
  const p = typeof token === 'string' ? token.split('.') : [];
  if (p.length !== 3 || token.length > 8192) return null;
  const header = part(p[0]);
  const claims = part(p[1]);
  if (!header || !claims || header.alg !== 'RS256' || typeof header.kid !== 'string') return null;
  const key = await jwk(fetchFn, cache, header.kid, now);
  if (!key) return null;
  let ok = false;
  try {
    const k = await crypto.subtle.importKey('jwk', { kty: 'RSA', n: key.n, e: key.e, alg: 'RS256', ext: true }, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', k, b64urlDecode(p[2]), new TextEncoder().encode(`${p[0]}.${p[1]}`));
  } catch { return null; }
  const sec = Math.floor(now / 1000);
  if (!ok || claims.iss !== OIDC_ISSUER || claims.aud !== audience) return null;
  if (!Number.isFinite(claims.exp) || claims.exp + LEEWAY_SEC < sec) return null;
  if (claims.nbf !== undefined && !(Number.isFinite(claims.nbf) && claims.nbf - LEEWAY_SEC <= sec)) return null;
  const id = String(claims.repository_id ?? '');
  if (typeof claims.repository !== 'string' || !/^[\w.-]+\/[\w.-]+$/.test(claims.repository) || !/^[1-9][0-9]{0,15}$/.test(id)) return null;
  return { repository: claims.repository, repositoryId: id, ref: typeof claims.ref === 'string' ? claims.ref : '', eventName: typeof claims.event_name === 'string' ? claims.event_name : '' };
}
