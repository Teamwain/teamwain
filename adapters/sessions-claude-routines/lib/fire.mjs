// Ported from <upstream> scripts/ops/lib/routine-fire.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md): `payloadFor`, `fireRoutine`, `selftest`.
// Port changes (T2l1a): the token and the URL are NOT read from files (readRoutineSecret = options.mjs, from the environment); the api constants live in constants.mjs
// (upstream: deploy/dispatch.json › api); `redact` = adapter redaction (credentials incl. sk-ant- and routine ids); the token and the id are also removed by value from any error text.
// Original notes: POST {routines}/{trig_…}/fire, Bearer token only for this routine, body {"text"} = the payload (the Routine gets it in <routine-fire-payload>),
// 200 {claude_code_session_id, claude_code_session_url}; 400 (a paused Routine) / 401 / 403 / 404 / 429 + Retry-After / 500 / 503. "There is no idempotency key" -> NO retry in one call.
// The token goes only into the fetch header: never argv, log or the ledger. The body is ONLY `#<n>` (T28b: a shared Routine gets `role: <kind>` on a first line, never anything from GitHub), for the B reviewer with a one-time code (VETO-B2-3) `#<n> kod:<32 hex>`.
import { redactSecrets } from '#core/adapters/redact.mjs';
import { ANTHROPIC_BETA, ANTHROPIC_VERSION, FIRE_TIMEOUT_MS, RETRY_AFTER_DEFAULT_SEC, ROUTINES_API } from './constants.mjs';

const KOD_RE = /^[0-9a-f]{32}$/;
const ROLE_KIND_RE = /^[a-z][a-z0-9-]{0,39}$/;

/** Adapter redaction: the shared credential patterns + Claude API keys + routine ids. */
export const redact = (text) => redactSecrets(text); // OpenAI / Anthropic keys, routine ids and the rest: core/redact (one source)

/** Payload is only `#<positive integer>` - nothing from GitHub. With `kod` (B reviewer only) `#<n> kod:<32 hex>`; any other shape of the code = exception (nothing is started). */
export function payloadFor(n, { kod, role } = {}) {
  if (!Number.isInteger(n) || n <= 0) throw new Error('payload: the target number must be a positive integer');
  // T28b: a SHARED Routine gets the role on the first line (`role: recenzent`); without a role the text is exactly as before
  if (role !== undefined && role !== null && (typeof role !== 'string' || !ROLE_KIND_RE.test(role))) throw new Error('payload: the role must be a short lower-case word');
  const head = role ? `role: ${role}\n` : '';
  if (kod === undefined || kod === null) return { text: `${head}#${n}` };
  if (typeof kod !== 'string' || !KOD_RE.test(kod)) throw new Error('payload: the code must be exactly 32 lower-case hex characters');
  return { text: `${head}#${n} kod:${kod}` };
}

/** `#N` / `#N kod:<hex>` string -> { n, kod } (the inverse of payloadFor); anything else = null. */
export function parsePayload(text) {
  const m = /^#([1-9][0-9]{0,9})(?: kod:([0-9a-f]{32}))?$/.exec(typeof text === 'string' ? text : '');
  return m ? { n: Number(m[1]), ...(m[2] ? { kod: m[2] } : {}) } : null;
}

const clean = (text, secrets) => {
  let out = redact(String(text ?? ''));
  for (const s of secrets) if (s) out = out.replaceAll(s, '[REDACTED]');
  return out.slice(0, 120);
};

/**
 * One /fire call (no retry). Result for the ledger: http, sessionId, sessionUrl, vysledek (`ceka` after 200; `nezname` after 5xx / timeout / network; `chyba` after 4xx), retryAfterTs (429).
 * Error texts go through redaction.
 */
export async function fireRoutine({ id, token, n, kod, role, fetchImpl = fetch, timeoutMs = FIRE_TIMEOUT_MS, now = new Date(), version = ANTHROPIC_VERSION, beta = ANTHROPIC_BETA }) {
  const body = JSON.stringify(payloadFor(n, { kod, role }));
  const secrets = [token, id];
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetchImpl(`${ROUTINES_API}/${id}/fire`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'anthropic-version': version, ...(beta ? { 'anthropic-beta': beta } : {}), 'Content-Type': 'application/json' },
      body,
      signal: ac.signal,
    });
    let data = null;
    try { data = await res.json(); } catch { /* a body without JSON */ }
    if (res.status === 200) {
      return { http: 200, vysledek: 'ceka', sessionId: typeof data?.claude_code_session_id === 'string' ? data.claude_code_session_id : null, sessionUrl: typeof data?.claude_code_session_url === 'string' ? data.claude_code_session_url : null };
    }
    if (res.status === 429) {
      const ra = Number(res.headers?.get?.('retry-after'));
      const sec = Number.isFinite(ra) && ra > 0 ? ra : RETRY_AFTER_DEFAULT_SEC;
      return { http: 429, vysledek: 'chyba', retryAfterTs: new Date(now.getTime() + sec * 1000).toISOString(), error: 'rate limit' };
    }
    const msg = clean(data?.error?.type ?? data?.error?.message ?? '', secrets);
    if (res.status >= 500) return { http: res.status, vysledek: 'nezname', error: msg || 'server' };
    return { http: res.status, vysledek: 'chyba', error: msg || 'rejected' };
  } catch (err) {
    return { http: 0, vysledek: 'nezname', error: clean(err?.name === 'AbortError' ? 'timeout' : err?.message ?? err, secrets) };
  } finally {
    clearTimeout(timer);
  }
}

/** Network / firewall self-test: POST without a token to a non-existent Routine; 401 or 404 = the path to api.anthropic.com works (nothing starts). */
export async function selftest({ fetchImpl = fetch, timeoutMs = FIRE_TIMEOUT_MS, version = ANTHROPIC_VERSION } = {}) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetchImpl(`${ROUTINES_API}/trig_selftest/fire`, { method: 'POST', headers: { 'anthropic-version': version, 'Content-Type': 'application/json' }, body: '{}', signal: ac.signal });
    return { ok: res.status === 401 || res.status === 404, http: res.status };
  } catch (err) {
    return { ok: false, http: 0, error: clean(err?.message ?? err, []) };
  } finally {
    clearTimeout(timer);
  }
}
