// notify-telegram: sends redacted messages to a Telegram chat (Bot API `sendMessage`).
// Ported from <upstream> scripts/release/lib/notify.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md), see docs/rozhodnuti/T2f-telegram.md.
// `onMessage` gets every message AFTER the chat was served, also one the quiet mode dropped; default = the signed event output (core/events, T94c), which does nothing without `events` in the config.
//
// Token and chat id come ONLY from the environment, under the names in config.adapterOptions['notify-telegram'] (tokenEnv, chatIdEnv).
// Contract: `send({ level, text, links, replyMarkup?, silent?, digest?, probe? }, ctx?)` → { sent, reason?, error?, attempts? }; `ctx` = { config, env, now, release }
// (the loader binds `config` via `create(config)`, so a caller normally passes no ctx).
// `release` = release-train data ({ quietHours, timezone }) for the night quiet; without it nothing is dropped at night (fail safe).
// Redaction (credentials + personal data) runs BEFORE the text reaches the HTTP client. A missing variable = { sent: false, error } - never a throw, never a silent success.
import { redactSecrets } from '#core/adapters/redact.mjs';
import { announceMessage } from '#core/events/send.mjs';
import { attentionOf } from '#core/messages/attention.mjs';
import { postMessage } from './lib/client.mjs';
import { TELEGRAM_TEXT_MAX } from './lib/constants.mjs';
import { readCredentials, readOptions } from './lib/options.mjs';
import { allowedIdOf, pollUpdates, redactBot } from './lib/bot.mjs';
import { redactMessage } from './lib/pii.mjs';
import { droppedQuiet, isQuiet } from './lib/quiet.mjs';

/** Text + links: the links go last, one per line (the message rules allow at most one link, the run, at the end). */
const withLinks = (text, links) => [String(text ?? ''), ...(Array.isArray(links) ? links.filter((l) => typeof l === 'string' && l) : [])].filter((s) => s.trim()).join('\n');

export function createNotifyTelegram({ config, release, env, fetchImpl, sleep, clock, onMessage = announceMessage } = {}) {
  /** The hook gets the redacted text only - never the buttons (they carry the approval nonce) and never the token. It cannot change or break the result. */
  const announce = async (msg, text, result, ctx) => {
    try { await onMessage({ level: msg.level, attention: attentionOf(msg), text, sent: result.sent }, { config: ctx.config, env: ctx.env, fetchImpl }); } catch { /* a hook must not break sending */ }
    return result;
  };
  return {
    kind: 'notify',
    name: 'telegram',
    redact: (s) => redactBot(redactMessage(s)),
    /**
     * T2l4 (optional capability, core/adapters/contract.mjs): the commands of the bot. Returns ONLY messages of the authorised sender (private chat, allowed user id from the environment)
     * as `{ items: [{ text, replyTo, date }], ignored, nextOffset }`; the core (core/dispatch/dispatch-poll.mjs) decides what a command means. Missing variables = `{ ok: false, error }` (never a throw).
     */
    async poll({ offset = 0 } = {}, callCtx = {}) {
      const ctx = { ...callCtx, config: callCtx.config ?? config, env: callCtx.env ?? env };
      let options;
      try { options = readOptions(ctx); } catch (e) { return { ok: false, error: e.message }; }
      const runEnv = ctx.env ?? process.env;
      const token = runEnv?.[options.tokenEnv];
      if (!token) return { ok: false, error: `missing environment variable(s): ${options.tokenEnv}` };
      return pollUpdates({ token: String(token), allowedId: allowedIdOf(runEnv, options.allowedUserEnv), offset, fetchImpl });
    },
    async send(msg = {}, callCtx = {}) {
      // `config` / `release` / `env` given to the factory (create(config) in the loader) are defaults; a per-call ctx wins.
      const ctx = { ...callCtx, config: callCtx.config ?? config, release: callCtx.release ?? release, env: callCtx.env ?? env };
      const { text, links = [], replyMarkup = null, silent, digest = false, probe = false } = msg;
      if (probe) return { sent: false, reason: 'probe' };
      const shown = withLinks(text, links);
      if (!String(text ?? '').trim()) return { sent: false, reason: 'empty message' };
      const safe = redactMessage(shown).slice(0, TELEGRAM_TEXT_MAX);
      const done = (result) => announce(msg, safe, result, ctx);
      let options;
      try { options = readOptions(ctx); } catch (e) { return done({ sent: false, error: e.message }); }
      const runEnv = ctx.env ?? process.env;
      const reason = droppedQuiet(shown, { replyMarkup, silent, digest, now: ctx.now ?? new Date(), env: runEnv, release: ctx.release ?? {}, mode: options.quietMode });
      if (reason) return done({ sent: false, reason });
      const creds = readCredentials(options, runEnv);
      if (creds.missing) return done({ sent: false, error: `missing environment variable(s): ${creds.missing.join(', ')}` });
      const quiet = digest ? true : silent ?? (replyMarkup ? false : isQuiet(shown));
      const body = { chat_id: creds.chat, text: safe, disable_web_page_preview: true, ...(quiet ? { disable_notification: true } : {}), ...(replyMarkup ? { reply_markup: replyMarkup } : {}) };
      const res = await postMessage({ token: creds.token, body, hasButtons: Boolean(replyMarkup), fetchImpl, sleep, clock });
      if (res.sent) return done({ sent: true, silent: quiet, attempts: res.attempts, ...(res.messageId ? { ref: String(res.messageId) } : {}) });
      return done({ sent: false, error: redactSecrets(res.reason || 'unknown error'), attempts: res.attempts });
    },
  };
}

export default createNotifyTelegram();
/** Loader hook (core/adapters/load.mjs): the adapter bound to the project config (adapterOptions['notify-telegram']). */
export const create = (config) => createNotifyTelegram({ config });
