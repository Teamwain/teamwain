// core/doctor/checks-events-provider.mjs — T45h1 (#1143): `sessions-github-events` with `provider: gemini` meant Google Jules, which has ended. The old settings still load, but no work starts. Offline.
import { accountsOf } from '#core/dispatch/accounts.mjs';
import { warn } from './finding.mjs';
import { trOf } from './msg.mjs';

const ADAPTER = 'github-events';
const OPTIONS_KEY = 'sessions-github-events';

/** One warning when the project starts its AI (`adapters.sessions` or an account of the Dispatcher) by GitHub events for Google Jules. */
export function checkEventsProvider(facts) {
  const { config } = facts;
  const used = config?.adapters?.sessions === ADAPTER || accountsOf(facts.dispatch).some((a) => a?.adapter === ADAPTER);
  if (!used || config.adapterOptions?.[OPTIONS_KEY]?.provider !== 'gemini') return [];
  return [warn('sessions-events-jules-ended', trOf(facts)('doctor.eventsProvider.julesEnded', { at: `adapterOptions.${OPTIONS_KEY}.provider` }))];
}
