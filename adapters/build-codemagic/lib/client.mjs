// HTTPS call to the Codemagic REST API. Only the pinned host, no redirects, a timeout, ONE attempt (a repeated POST could start a second build).
// The token never appears in a result: the reason is a status or a redacted error, the response body is parsed but never echoed.
import { API_BASE, API_HOST, AUTH_HEADER, MAX_BODY_CHARS, TIMEOUT_MS } from './constants.mjs';
import { redactCodemagic } from './redact.mjs';

/** @returns {Promise<{ok: boolean, status: number, json?: any, reason?: string}>} never throws */
export async function callApi({ method, path, token, body, fetchImpl = fetch }) {
  const url = new URL(`${API_BASE}${path}`);
  if (url.protocol !== 'https:' || url.host !== API_HOST) return { ok: false, status: 0, reason: 'refused: the request would leave the pinned HTTPS host' };
  const headers = { [AUTH_HEADER]: token, Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  try {
    const res = await fetchImpl(url.href, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (res.status >= 300 && res.status < 400) return { ok: false, status: res.status, reason: `redirect refused (HTTP ${res.status})` };
    if (!res.ok) return { ok: false, status: res.status, reason: `HTTP ${res.status}` };
    let json;
    try { const text = String(await res.text()).slice(0, MAX_BODY_CHARS); json = text ? JSON.parse(text) : undefined; } catch { json = undefined; }
    return { ok: true, status: res.status, json };
  } catch (err) {
    const code = err?.cause?.code ? ` (${err.cause.code})` : '';
    return { ok: false, status: 0, reason: `${err?.name ?? 'Error'}: ${redactCodemagic(String(err?.message ?? err), [token])}${code}` };
  }
}
