// notify-webhook: sends a redacted message to one or more webhooks (Slack, Discord, Teams Workflows, own server as JSON).
// Contract (core/adapters/contract.mjs, unchanged): `send({ level, text, links, silent?, probe? }, ctx?)` → { sent, reason?, error?, attempts?, delivered? }; `ctx` = { config, env }.
// URLs come ONLY from the environment (names in config.adapterOptions['notify-webhook']); a URL value never appears in a result or an error. HTTPS only, no redirects, a timeout.
// A failure is RETURNED (`{ sent: false, error }`), never thrown; a missing variable is never a silent success. `probe: true` makes no network call.
// Level decides only the look: a mark in front and, for a loud message (level warn / error, `silent` not true), the optional mention of the target (`mention: here`); a quiet message has none.
import { NOTIFY_LEVELS } from '#core/adapters/contract.mjs';
import { attentionOf } from '#core/messages/attention.mjs';
import { postJson } from './lib/client.mjs';
import { buildPayload } from './lib/formats.mjs';
import { readTargets, resolveUrl } from './lib/options.mjs';
import { redactWebhook } from './lib/redact.mjs';

const rank = (level) => NOTIFY_LEVELS.indexOf(NOTIFY_LEVELS.includes(level) ? level : 'info');

export function createNotifyWebhook({ config, env, fetchImpl, sleep } = {}) {
  return {
    kind: 'notify',
    name: 'webhook',
    redact: (s) => redactWebhook(s),
    async send(msg = {}, callCtx = {}) {
      const { text, links = [], probe = false } = msg;
      if (probe) return { sent: false, reason: 'probe' };
      if (!String(text ?? '').trim()) return { sent: false, reason: 'empty message' };
      const ctx = { ...callCtx, config: callCtx.config ?? config, env: callCtx.env ?? env };
      let targets;
      try { targets = readTargets(ctx); } catch (e) { return { sent: false, error: redactWebhook(e.message) }; }
      const runEnv = ctx.env ?? process.env;
      const level = NOTIFY_LEVELS.includes(msg.level) ? msg.level : 'info';
      const quiet = msg.silent ?? level === 'info';
      const secrets = targets.map((t) => runEnv?.[t.urlEnv]).filter(Boolean).map(String);
      const safeText = redactWebhook(text, secrets);
      const safeLinks = (Array.isArray(links) ? links : []).map((l) => redactWebhook(l, secrets));
      const failures = [];
      let eligible = 0, delivered = 0, attempts = 0;
      for (const [i, t] of targets.entries()) {
        if (rank(level) < rank(t.minLevel)) continue;
        eligible++;
        const label = `target ${i + 1} (${t.format})`;
        const resolved = resolveUrl(t, runEnv);
        if (resolved.error) { failures.push(`${label}: ${resolved.error}`); continue; }
        const res = await postJson({ url: resolved.url, body: buildPayload(t.format, { text: safeText, links: safeLinks, level, quiet, mention: t.mention, attention: attentionOf({ ...msg, level }) }), fetchImpl, sleep });
        attempts += res.attempts;
        if (res.sent) delivered++; else failures.push(`${label}: ${redactWebhook(res.reason || 'unknown error', secrets)}`);
      }
      if (!eligible) return { sent: false, reason: 'below minLevel' };
      if (!failures.length) return { sent: true, silent: quiet, delivered, attempts };
      return { sent: false, error: failures.join('; '), delivered, attempts };
    },
  };
}

export default createNotifyWebhook();
/** Loader hook (core/adapters/load.mjs): the adapter bound to the project config (adapterOptions['notify-webhook']). */
export const create = (config) => createNotifyWebhook({ config });
