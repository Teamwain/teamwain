// Ported from <upstream> scripts/release/lib/notify.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md) - `notifyTelegram` send loop.
// Differences: no console / step-summary output (the core owns logging), the HTTP client, sleep and clock are injected (tests never touch the network),
// failure reasons are redacted (a token must never end up in a log through an error message).
import { redactSecrets } from '#core/adapters/redact.mjs';
import {
  TELEGRAM_API, TELEGRAM_ATTEMPTS, TELEGRAM_BUTTON_ATTEMPTS, TELEGRAM_BUTTON_BUDGET_MS, TELEGRAM_BUTTON_RETRY_DELAYS_MS,
  TELEGRAM_RETRY_DELAYS_MS, TELEGRAM_TIMEOUT_MS,
} from './constants.mjs';

const defaultSleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * POST `sendMessage`. Retry only on a network error, 5xx and 429 (a 4xx = bad token / chat is not fixed by repeating).
 * @param {{token: string, body: object, hasButtons?: boolean, fetchImpl?: Function, sleep?: Function, clock?: Function}} p
 * @returns {Promise<{sent: boolean, attempts: number, reason?: string, messageId?: number}>}
 */
export async function postMessage({ token, body, hasButtons = false, fetchImpl = fetch, sleep = defaultSleep, clock = Date.now }) {
  const attempts = hasButtons ? TELEGRAM_BUTTON_ATTEMPTS : TELEGRAM_ATTEMPTS;
  const delays = hasButtons ? TELEGRAM_BUTTON_RETRY_DELAYS_MS : TELEGRAM_RETRY_DELAYS_MS;
  const payload = JSON.stringify(body);
  const started = clock();
  let reason = '';
  let done = 0;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    done = attempt;
    try {
      const res = await fetchImpl(`${TELEGRAM_API}/bot${token}/sendMessage`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: payload, signal: AbortSignal.timeout(TELEGRAM_TIMEOUT_MS) });
      if (res.ok) {
        let messageId;
        try { messageId = (await res.json())?.result?.message_id; } catch { /* the id is optional */ }
        return { sent: true, attempts: attempt, ...(Number.isInteger(messageId) ? { messageId } : {}) };
      }
      reason = `HTTP ${res.status}`;
      if (res.status >= 400 && res.status < 500 && res.status !== 429) return { sent: false, attempts: attempt, reason };
    } catch (err) {
      reason = redactSecrets(String(err?.message ?? err)).replaceAll(token, '[REDACTED]');
    }
    if (attempt >= attempts) break;
    const wait = delays[attempt - 1];
    if (hasButtons && clock() - started + wait + TELEGRAM_TIMEOUT_MS > TELEGRAM_BUTTON_BUDGET_MS) break;
    await sleep(wait);
  }
  return { sent: false, attempts: done, reason };
}
