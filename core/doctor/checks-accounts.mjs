// core/doctor/checks-accounts.mjs — T258 (#1581): two AIs side by side. Every account of `dispatch.accounts` on another AI than the main one gets the same offline checks (key, model, version, place to run)
// the main AI has always had, and the message names the account. No accounts = no finding. Names of variables only, never a value.
import { ENV_NAME_RE, accountsOf, mainAccounts } from '#core/dispatch/accounts.mjs';
import { HOSTED_RUNNER_RE } from '#adapters/sessions-codex/lib/constants.mjs';
import { accountName, named, nameOnly } from './account-name.mjs';
import { checkSessionBots } from './checks-session-bots.mjs';
import { checkSessionsAgentCli, checkSessionsCodex, checkSessionsCopilot, checkSessionsRoutines } from './checks-sessions.mjs';
import { error, info, warn } from './finding.mjs';
import { trOf } from './msg.mjs';

const CHECKS = Object.freeze({ codex: checkSessionsCodex, 'agent-cli': checkSessionsAgentCli, 'claude-routines': checkSessionsRoutines, 'github-copilot': checkSessionsCopilot });
/** The option with the GitHub environment that holds the key of an AI run by a workflow of the project. */
const ENVIRONMENT_KEY = Object.freeze({ codex: 'codexEnvironment', 'agent-cli': 'agentEnvironment' });

/** The workflow of Codex takes its model from the settings of the main AI when it runs on the server of the project (gap G28 of docs/rozhodnuti/T59-parita-poskytovatelu.md). */
function codexOnOwnServer(config, t) {
  const o = config.adapterOptions?.['sessions-codex'] ?? {};
  const labels = [].concat(o.runsOn ?? ((o.auth ?? 'chatgpt') === 'chatgpt' ? ['self-hosted'] : []));
  return (o.mode ?? 'action') === 'action' && !labels.some((l) => HOSTED_RUNNER_RE.test(String(l))) && labels.includes('self-hosted') ? [warn('sessions-accounts-codex-server', t('doctor.accounts.codexServer'))] : [];
}

export function checkAccounts(facts) {
  const { config } = facts;
  const accounts = accountsOf(facts.dispatch).filter((a) => typeof a?.id === 'string' && typeof a.adapter === 'string');
  if (accounts.length === 0) return [];
  const t = trOf(facts);
  const out = [];
  for (const adapter of new Set(accounts.map((a) => a.adapter))) {
    if (adapter === config.adapters?.sessions) continue; // the main AI has its own checks
    const as = { ...facts, config: { ...config, adapters: { ...config.adapters, sessions: adapter } } };
    const found = [...(CHECKS[adapter]?.(as) ?? []), ...checkSessionBots(as).filter((f) => f.id === 'sessions-bot-missing'), ...(adapter === 'codex' ? codexOnOwnServer(config, t) : [])];
    out.push(...named(facts, adapter, found));
  }
  // doctor often runs where the credentials of the Dispatcher are not, so a missing one is a note
  for (const a of accounts) {
    const account = accountName(facts, a); const name = nameOnly(a.secretEnv, ENV_NAME_RE);
    if (name === null) out.push(error('sessions-accounts-key-name', t('doctor.accounts.keyName', { account }))); // never the value: it may be the key itself
    else if (!String((facts.env ?? process.env)[name] ?? '').trim()) out.push(info('sessions-accounts-key', t('doctor.accounts.key', { account, name })));
  }
  for (const a of accounts) { // `teamwain setup` offers only the key of the main AI (gap G28)
    const key = `sessions-${a.adapter}`; const field = ENVIRONMENT_KEY[a.adapter];
    const env = a.adapter === config.adapters?.sessions ? undefined : config.adapterOptions?.[key]?.[field];
    if (typeof env === 'string' && env !== '') out.push(info('sessions-accounts-setup-key', t('doctor.accounts.setupKey', { account: accountName(facts, a), at: `adapterOptions.${key}.${field}` })));
  }
  const main = config.adapters?.sessions ?? 'none'; const mine = mainAccounts({ accounts }, main);
  if (main !== 'none' && mine[0].adapter !== main) out.push(warn('sessions-accounts-main', t('doctor.accounts.main', { account: accountName(facts, mine[0]) })));
  const builder = accounts.find((a) => a.id === facts.dispatch.roles?.implementer?.account);
  if (builder && !mine.some((a) => a.adapter === builder.adapter)) out.push(info('sessions-accounts-soon', t('doctor.accounts.soon', { account: accountName(facts, builder) })));
  return out;
}
