// Ported from <upstream> scripts/ops/lib/app-token.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md); port changes (T2l1a) are listed in docs/rozhodnuti/T2l1a-spousteni.md
// IDENTITA-AGENTU-1 (#1470): GitHub App (agent identity) — short-lived installation tokens with the narrowest scope.
// Pure module (wiring: dispatch-identity.mjs). Port change: the repository the token is scoped to is a REQUIRED parameter (`repository`, name only), not a constant.
// Rules (docs/platform/identita-agentu.md § 2): no commit statuses, no workflows, token never persisted, key only via readKey().
// POUCENI(#1470): the private key is read through readKey() on every JWT and never cached, logged or returned;
// errors never carry a response body (it may hold a token). Guarded by core/dispatch/__tests__/app-token.test.mjs.
import { createPrivateKey, sign } from 'node:crypto';
import { githubAddresses } from '#core/github/host.mjs';

export const API = githubAddresses().api;
/** Repository name (no owner) a token is scoped to: the caller passes it, there is no default (a missing / invalid one = error). */
export const REPOSITORY_RE = /^[A-Za-z0-9_.-]{1,100}$/;
/** Permissions the App has (Contents, Pull requests, Issues). Anything else is refused in code, never just "not granted". */
export const ALLOWED_PERMISSIONS = Object.freeze(['contents', 'pull_requests', 'issues']);
/** Explicitly forbidden — the agent must never write commit statuses or touch workflows / admin / secrets. */
export const FORBIDDEN_PERMISSIONS = Object.freeze(['statuses', 'workflows', 'administration', 'actions', 'secrets', 'variables']);
/** Default request: comments and labels on issues / PRs only. Contents must be asked for explicitly. */
export const DEFAULT_PERMISSIONS = Object.freeze({ pull_requests: 'write', issues: 'write' });
const LEVELS = new Set(['read', 'write']);

export const JWT_BACKDATE_SEC = 60; // clock skew allowance (GitHub docs)
export const JWT_MAX_TTL_SEC = 9 * 60; // exp ≤ now + 9 min (GitHub hard limit is 10 min)
export const REFRESH_MARGIN_MS = 5 * 60_000; // cached token is used only until expires_at − 5 min
const FETCH_TIMEOUT_MS = 15_000;

const b64url = (x) => Buffer.from(x).toString('base64url');
const isId = (v) => (typeof v === 'number' && Number.isSafeInteger(v) && v > 0) || (typeof v === 'string' && /^[1-9][0-9]{0,15}$/.test(v));

/**
 * RS256 JWT for authenticating as the App. iat = now − 60 s, exp = now + 9 min, iss = App ID.
 * The key is used for this one signature only; errors never contain it.
 */
export function makeAppJwt({ appId, privateKeyPem, nowSec }) {
  if (!isId(appId)) throw new Error('app-token: appId must be a positive integer');
  if (typeof privateKeyPem !== 'string' || !privateKeyPem) throw new Error('app-token: private key missing');
  const now = nowSec ?? Math.floor(Date.now() / 1000);
  if (!Number.isSafeInteger(now) || now <= 0) throw new Error('app-token: nowSec must be a positive integer');
  const header = { alg: 'RS256', typ: 'JWT' };
  const payload = { iat: now - JWT_BACKDATE_SEC, exp: now + JWT_MAX_TTL_SEC, iss: String(appId) };
  const input = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(payload))}`;
  let sig;
  try {
    const key = createPrivateKey(privateKeyPem);
    if (key.asymmetricKeyType !== 'rsa') throw new Error('not rsa');
    sig = sign('sha256', Buffer.from(input), key);
  } catch {
    throw new Error('app-token: private key cannot be used for RS256'); // original error dropped on purpose
  }
  return `${input}.${b64url(sig)}`;
}

/**
 * Validates a permission request against the allow-list. Returns a normalized copy (sorted keys).
 * Throws on any forbidden or unknown permission, on unknown levels and on an empty request.
 */
export function checkPermissions(permissions = DEFAULT_PERMISSIONS) {
  if (!permissions || typeof permissions !== 'object' || Array.isArray(permissions)) throw new Error('app-token: permissions must be an object');
  const keys = Object.keys(permissions).sort();
  if (keys.length === 0) throw new Error('app-token: permissions must not be empty');
  const out = {};
  for (const k of keys) {
    if (FORBIDDEN_PERMISSIONS.includes(k)) throw new Error(`app-token: permission "${k}" is forbidden for agents`);
    if (!ALLOWED_PERMISSIONS.includes(k)) throw new Error(`app-token: permission "${k}" is not allowed`);
    if (!LEVELS.has(permissions[k])) throw new Error(`app-token: permission "${k}" must be read or write`);
    out[k] = permissions[k];
  }
  return out;
}

/** Token cache: only the installation token, keyed by app + installation + scope, never written anywhere. */
const cache = new Map();
/** Test hook — drops every cached token. */
export function clearTokenCache() { cache.clear(); }

/**
 * Installation token for ONE repository (`repository`, name only) with the narrowest permissions.
 * `readKey()` returns the PEM; it is called only when a new token is needed and its result is not kept.
 * @returns {Promise<{ token: string, expiresAt: string }>}
 */
export async function getInstallationToken({ appId, installationId, repository, readKey, fetchImpl = fetch, permissions = DEFAULT_PERMISSIONS, nowMs = Date.now, host }) {
  const { api } = githubAddresses(host);
  if (!isId(appId)) throw new Error('app-token: appId must be a positive integer');
  if (!isId(installationId)) throw new Error('app-token: installationId must be a positive integer');
  if (typeof repository !== 'string' || !REPOSITORY_RE.test(repository) || repository === '.' || repository === '..') throw new Error('app-token: repository must be a repository name');
  if (typeof readKey !== 'function') throw new Error('app-token: readKey must be a function');
  const perms = checkPermissions(permissions);
  const cacheKey = `${api}:${appId}:${installationId}:${repository}:${JSON.stringify(perms)}`;
  const now = nowMs();
  const hit = cache.get(cacheKey);
  if (hit && now < hit.refreshAtMs) return { token: hit.token, expiresAt: hit.expiresAt };
  cache.delete(cacheKey);

  let pem;
  try { pem = readKey(); } catch { throw new Error('app-token: readKey failed'); }
  const jwt = makeAppJwt({ appId, privateKeyPem: pem, nowSec: Math.floor(now / 1000) });
  pem = undefined;

  const body = JSON.stringify({ repositories: [repository], permissions: perms });
  let res;
  try {
    res = await fetchImpl(`${api}/app/installations/${installationId}/access_tokens`, {
      method: 'POST',
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${jwt}`,
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'teamwain-agent',
        'Content-Type': 'application/json',
      },
      body,
      signal: typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(FETCH_TIMEOUT_MS) : undefined,
    });
  } catch {
    throw new Error('app-token: request to GitHub failed');
  }
  if (!res || !res.ok) throw new Error(`app-token: GitHub returned HTTP ${res?.status ?? '?'}`);
  let data;
  try { data = await res.json(); } catch { throw new Error('app-token: GitHub response is not JSON'); }
  const token = data?.token;
  const expiresAt = data?.expires_at;
  const expMs = Date.parse(expiresAt);
  if (typeof token !== 'string' || !token || !Number.isFinite(expMs)) throw new Error('app-token: GitHub response has no token or expires_at');
  // Defence in depth: refuse a token GitHub scoped wider than requested.
  const granted = data.permissions && typeof data.permissions === 'object' ? Object.keys(data.permissions) : [];
  if (granted.some((k) => !(k in perms) && k !== 'metadata')) throw new Error('app-token: GitHub granted more permissions than requested');
  cache.set(cacheKey, { token, expiresAt, refreshAtMs: expMs - REFRESH_MARGIN_MS });
  return { token, expiresAt };
}
