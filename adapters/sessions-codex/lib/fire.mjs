// The two ways to start a Codex session. One request per call, no retry (a second dispatch could start a second session). Never throws.
//   action  : POST /repos/{repo}/actions/workflows/{file}/dispatches (204) with inputs issue / role / tier / kod -> the reusable workflow does the work (templates/workflows/codex-session.yml).
//   mention : POST /repos/{repo}/issues/{n}/comments with an `@codex` prompt (experimental; the outcome is unknown until a draft PR appears).
// The GitHub token goes only into the Authorization header: never argv, log, ledger or a returned value.
import { redactSecrets } from '#core/adapters/redact.mjs';
import { FIRE_TIMEOUT_MS, GITHUB_API, RETRY_AFTER_DEFAULT_SEC } from './constants.mjs';

/** Adapter redaction: shared credential patterns + OpenAI keys (`sk-…`, `sk-proj-…`). */
export const redact = (text) => redactSecrets(text); // OpenAI / Anthropic keys, routine ids and the rest: core/redact (one source)

/** `#N` / `#N kod:<hex>` -> { n, kod } ; anything else null. */
export function parsePayload(text) {
  const m = /^#([1-9][0-9]{0,9})(?: kod:([0-9a-f]{32}))?$/.exec(typeof text === 'string' ? text : '');
  return m ? { n: Number(m[1]), ...(m[2] ? { kod: m[2] } : {}) } : null;
}

const clean = (text, secrets) => {
  let out = redact(String(text ?? ''));
  for (const s of secrets) if (s) out = out.replaceAll(s, '[REDACTED]');
  return out.slice(0, 120);
};

/** Seconds to wait from a rate-limit answer (429 / 403): Retry-After, else x-ratelimit-reset (epoch s) when remaining is 0, else the default. null = not a rate limit. */
export function retrySeconds(res, nowMs) {
  const h = (k) => res.headers?.get?.(k);
  const ra = Number(h('retry-after'));
  if (Number.isFinite(ra) && ra > 0) return ra;
  const limited = res.status === 429 || (res.status === 403 && h('x-ratelimit-remaining') === '0');
  if (!limited) return null;
  const reset = Number(h('x-ratelimit-reset'));
  return Number.isFinite(reset) && reset * 1000 > nowMs ? Math.ceil(reset - nowMs / 1000) : RETRY_AFTER_DEFAULT_SEC;
}

async function post({ url, body, token, okStatus, fetchImpl, timeoutMs, now }) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'Content-Type': 'application/json', 'User-Agent': 'teamwain-sessions-codex' },
      body: JSON.stringify(body),
      signal: ac.signal,
    });
    if (res.status === okStatus) return { ok: true, http: res.status };
    let data = null;
    try { data = await res.json(); } catch { /* a body without JSON */ }
    const sec = retrySeconds(res, now.getTime());
    const msg = clean(data?.message ?? '', [token]);
    const err = sec !== null ? 'rate limit' : msg || (res.status >= 500 ? 'server' : 'rejected');
    return { ok: false, http: res.status, unknown: res.status >= 500, ...(sec !== null ? { retryAfterTs: new Date(now.getTime() + sec * 1000).toISOString() } : {}), error: err };
  } catch (e) {
    return { ok: false, http: 0, unknown: true, error: clean(e?.name === 'AbortError' ? 'timeout' : e?.message ?? e, [token]) };
  } finally {
    clearTimeout(timer);
  }
}

const toResult = (r, okOutcome) => (r.ok
  ? { fired: true, started: true, http: r.http, outcome: okOutcome }
  // same classes as the Routines adapter (the ledger must not tell the provider): 4xx = chyba, 5xx / timeout / network = nezname (the run may or may not exist; the Dispatcher applies a cooldown)
  : { fired: false, http: r.http, outcome: r.unknown ? 'nezname' : 'chyba', ...(r.retryAfterTs ? { retryAfterTs: r.retryAfterTs } : {}), error: r.error });

/** action mode: dispatch the reusable workflow's caller on the default branch. 204 = the run is queued (`ceka`). */
export async function dispatchWorkflow({ options, role, target, token, fetchImpl = fetch, timeoutMs = FIRE_TIMEOUT_MS, now = new Date() }) {
  const inputs = { issue: String(target.n), role, tier: options.tierOf(role), kod: target.kod ?? '' };
  const url = `${GITHUB_API}/repos/${options.repo}/actions/workflows/${options.workflowFile}/dispatches`;
  return toResult(await post({ url, body: { ref: options.defaultBranch, inputs }, token, okStatus: 204, fetchImpl, timeoutMs, now }), 'ceka');
}

/** The text of the `@codex` comment. Fixed template + role name + number: nothing from GitHub is copied into it. */
export const mentionText = (role, n) => `@codex Jsi role „${role}“ Teamwain. Postupuj podle AGENTS.md (oddíl Postupy, zdroj routine/${role}.md) pro issue #${n}. Výsledek: větev, draft PR s Refs #${n} a v něm komentář „## REPORT pro Chat“. Nic neslučuj.`;

/** mention mode (experimental): the outcome is `nezname` - the Dispatcher learns the result from the draft PR, as with Routines. */
export async function mentionCodex({ options, role, target, token, fetchImpl = fetch, timeoutMs = FIRE_TIMEOUT_MS, now = new Date() }) {
  const url = `${GITHUB_API}/repos/${options.repo}/issues/${target.n}/comments`;
  return toResult(await post({ url, body: { body: mentionText(role, target.n) }, token, okStatus: 201, fetchImpl, timeoutMs, now }), 'nezname');
}
