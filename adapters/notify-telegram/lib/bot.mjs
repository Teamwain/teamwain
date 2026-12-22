// Transport of the command channel of the bot (T2l4). Ported from the chat-bot module of <upstream> scripts/ops/lib/ (file name in docs/rozhodnuti/T2l4-stav-ovladani.md)
// @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md): the Bot API calls (`getWebhookInfo`, `getUpdates`) and the AUTHORISATION of the sender. The general logic of the commands is in the core
// (core/dispatch/dispatch-control.mjs); this file hands it only messages of the authorised sender: `{ text, replyTo, date }`.
// 🔒 Authorisation fails closed: only a PRIVATE chat and `from.id` == `chat.id` == the allowed user id (an environment variable named in the options); anything else is dropped without a reply
// (the cursor still moves). The token lives only in the URL inside the process; every output goes through the redaction (`bot<id>:<token>` and the generic secret shapes).
import { redactSecrets } from '#core/adapters/redact.mjs';
import { TELEGRAM_API } from './constants.mjs';

/** Redaction of a text that may contain the token of the bot (also the `bot<id>:<token>` URL form). */
export const redactBot = (s) => redactSecrets(String(s ?? '').replace(/bot\d+:[A-Za-z0-9_-]+/g, 'bot[redacted]')).replace(/\b\d{6,}:[A-Za-z0-9_-]{20,}\b/g, '[redacted]');

/** Is the message from the allowed person in a private chat? */
export const authorized = (msg, allowedId) => Boolean(msg) && msg.chat?.type === 'private' && Number.isInteger(allowedId) && msg.from?.id === allowedId && msg.chat?.id === allowedId;

/** Bot API call; an error → an exception with a redacted message (the token never appears in it). */
export async function callApi(token, method, body, { fetchImpl = fetch, timeoutMs = 10000 } = {}) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetchImpl(`${TELEGRAM_API}/bot${token}/${method}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}), signal: ac.signal });
    const data = await res.json().catch(() => null);
    if (!res.ok || data?.ok !== true) throw new Error(`Telegram ${method}: HTTP ${res.status} ${redactBot(String(data?.description ?? '')).slice(0, 120)}`);
    return data.result;
  } catch (err) {
    throw new Error(redactBot(String(err?.message ?? err)).slice(0, 200));
  } finally { clearTimeout(timer); }
}

/** The allowed user id: an integer from the environment (name from the options); anything else = null (fail closed). */
export const allowedIdOf = (env, name) => { const v = String(env?.[name] ?? '').trim(); return /^[1-9]\d{0,15}$/.test(v) ? Number(v) : null; };

/**
 * One pass of polling: the webhook must be empty (otherwise nothing is read), `getUpdates` with the offset, only the authorised messages are returned.
 * @returns {Promise<{ ok: true, items: { text: string, replyTo: number|null, date: number|null }[], ignored: number, nextOffset: number } | { ok: false, error: string }>}
 */
export async function pollUpdates({ token, allowedId, offset = 0, fetchImpl = fetch }) {
  try {
    if (allowedId === null) return { ok: false, error: 'the allowed user id is not set (fail closed)' };
    const hook = await callApi(token, 'getWebhookInfo', {}, { fetchImpl });
    if (hook?.url) return { ok: false, error: 'the bot has a webhook set - getUpdates does not work (delete the webhook; nothing is read)' };
    const updates = await callApi(token, 'getUpdates', { offset, timeout: 0, allowed_updates: ['message'] }, { fetchImpl });
    let nextOffset = Number.isInteger(offset) ? offset : 0;
    let ignored = 0;
    const items = [];
    for (const u of Array.isArray(updates) ? updates : []) {
      if (Number.isInteger(u?.update_id)) nextOffset = Math.max(nextOffset, u.update_id + 1);
      const msg = u?.message;
      if (!authorized(msg, allowedId)) { ignored += 1; continue; }
      items.push({ text: typeof msg.text === 'string' ? msg.text : '', replyTo: Number.isInteger(msg.reply_to_message?.message_id) ? msg.reply_to_message.message_id : null, date: Number.isFinite(msg.date) ? msg.date : null });
    }
    return { ok: true, items, ignored, nextOffset };
  } catch (err) { return { ok: false, error: redactBot(String(err?.message ?? err)).slice(0, 200) }; }
}
