// core/doctor/checks-session-bots.mjs — T5a2: `trust.sessionBots` (bots whose comment / PR body counts ONLY as `## REPORT pro Chat`). Offline; messages carry logins of the config only, never a secret.
import { SESSION_BOT_BY_ADAPTER } from '#core/dispatch/session-bots.mjs';
import { error } from './finding.mjs';
import { trOf } from './msg.mjs';

/**
 * (a) the sessions adapter publishes the REPORT through a bot (codex / agent-cli: github-actions[bot], github-copilot: copilot-swe-agent[bot] and Copilot); without it in `trust.sessionBots`
 *     the Dispatcher never counts that REPORT (review would never start) → error. (b) a login in BOTH `trust.sessionBots` and `trust.actors` → error: an approver must not be listed as a
 *     bot (the actor path would win silently, the config says two things).
 */
export function checkSessionBots(facts) {
  const { config } = facts;
  const t = trOf(facts);
  const actors = Array.isArray(config?.trust?.actors) ? config.trust.actors : [];
  const bots = Array.isArray(config?.trust?.sessionBots) ? config.trust.sessionBots : [];
  const out = [];
  const adapter = config?.adapters?.sessions;
  for (const need of SESSION_BOT_BY_ADAPTER[adapter] ?? []) {
    if (!bots.includes(need)) out.push(error('sessions-bot-missing', t('doctor.sessionBots.missing', { adapter, bot: need })));
  }
  for (const b of bots) if (actors.includes(b)) out.push(error('sessions-bot-actor', t('doctor.sessionBots.both', { bot: b })));
  return out;
}
