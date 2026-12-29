// HTTPS POST of a JSON body. No redirects (a redirect could send the message elsewhere), a timeout, retries only on a network error / 5xx / 429.
// The URL is the secret: it never appears in a result (the reason is a status or a redacted error), fetch / sleep are injected (tests never touch the network).
import { ATTEMPTS, RETRY_AFTER_MAX_MS, RETRY_DELAYS_MS, TIMEOUT_MS } from './constants.mjs';
import { redactWebhook } from './redact.mjs';

const defaultSleep = (ms) => new Promise((r) => setTimeout(r, ms));

function retryAfterMs(res) {
  const s = Number(res?.headers?.get?.('retry-after'));
  return Number.isFinite(s) && s > 0 ? Math.min(s * 1000, RETRY_AFTER_MAX_MS) : null;
}

/** @returns {Promise<{sent: boolean, attempts: number, reason?: string}>} never throws */
export async function postJson({ url, body, fetchImpl = fetch, sleep = defaultSleep }) {
  const payload = JSON.stringify(body);
  let reason = '';
  let done = 0;
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    done = attempt;
    let wait = RETRY_DELAYS_MS[attempt - 1];
    try {
      const res = await fetchImpl(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: payload, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (res.ok) return { sent: true, attempts: attempt };
      if (res.status >= 300 && res.status < 400) return { sent: false, attempts: attempt, reason: `redirect refused (HTTP ${res.status})` };
      reason = `HTTP ${res.status}`;
      if (res.status >= 400 && res.status < 500 && res.status !== 429) return { sent: false, attempts: attempt, reason };
      wait = retryAfterMs(res) ?? wait;
    } catch (err) {
      const code = err?.cause?.code ? ` (${err.cause.code})` : '';
      reason = `${err?.name ?? 'Error'}: ${redactWebhook(String(err?.message ?? err), [url])}${code}`;
    }
    if (attempt >= ATTEMPTS) break;
    await sleep(wait);
  }
  return { sent: false, attempts: done, reason: redactWebhook(reason, [url]) };
}
