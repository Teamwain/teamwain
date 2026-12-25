// sessions-github-events: Copilot assignment through the Worker relay (T71e2). Proves identity with a GitHub Actions OIDC token (audience = Worker origin); no PAT, no App token, no issue text is sent.
export const RELAY_PATH = '/api/copilot/assign';
export const RELAY_TIMEOUT_MS = 15000; // one source of the network timeout
const ERR = { 404: 'copilot-relay-not-authorized' };

/** @returns {Promise<{jwt?: string, error?: string}>} the OIDC JWT of the running job, or `oidc-unavailable` (the workflow lacks `id-token: write`). */
export async function requestOidc({ env, fetch = globalThis.fetch, audience, timeoutMs = RELAY_TIMEOUT_MS }) {
  const url = env?.ACTIONS_ID_TOKEN_REQUEST_URL; const token = env?.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
  if (!url || !token) return { error: 'oidc-unavailable' };
  try {
    const res = await fetch(`${url}&audience=${encodeURIComponent(audience)}`, { method: 'GET', headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(timeoutMs) });
    const value = res.ok ? (await res.json())?.value : undefined;
    return typeof value === 'string' && value ? { jwt: value } : { error: 'oidc-failed' };
  } catch { return { error: 'oidc-failed' }; }
}

/** @returns {Promise<object>} the `fire` contract result for one relay call (never contains the JWT). */
export async function assignViaRelay({ origin, issue, jwt, fetch = globalThis.fetch, clock = Date.now, timeoutMs = RELAY_TIMEOUT_MS }) {
  let res;
  try {
    res = await fetch(`${origin}${RELAY_PATH}`, { method: 'POST', headers: { authorization: `Bearer ${jwt}`, 'content-type': 'application/json' }, body: JSON.stringify({ issue }), signal: AbortSignal.timeout(timeoutMs) });
  } catch { return { fired: false, outcome: 'chyba', error: 'copilot-relay-unreachable' }; }
  if (res.status === 200) return { fired: true, started: true, outcome: 'ceka' };
  if (res.status === 429) {
    const hdr = res.headers?.get?.('retry-after');
    let secs = hdr ? Number(hdr) : NaN;
    if (!Number.isFinite(secs)) { try { secs = Number((await res.json())?.retryAfter); } catch { secs = NaN; } }
    return { fired: false, outcome: 'nezname', ...(Number.isFinite(secs) && secs > 0 ? { retryAfterTs: new Date(clock() + secs * 1000).toISOString() } : {}) };
  }
  if (res.status === 401) { // the Worker has two 401: `reauthorize` (the user must authorize again) and `unauthorized` (the OIDC token was refused: wrong audience / origin, expired)
    let code; try { code = (await res.json())?.error; } catch { code = undefined; }
    return { fired: false, error: code === 'reauthorize' ? 'copilot-relay-reauthorize' : 'copilot-relay-oidc-refused' };
  }
  if (ERR[res.status]) return { fired: false, error: ERR[res.status] };
  return { fired: false, outcome: 'chyba', error: `copilot-relay-${res.status}` };
}
