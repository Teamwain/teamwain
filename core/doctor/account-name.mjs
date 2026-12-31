// core/doctor/account-name.mjs — T258 (#1581): a finding about an AI that is not the main one says which account of the Dispatcher (`dispatch.accounts`) it is about. Pure; ids of accounts only, never a value.
import { ACCOUNT_ID_RE, accountsOf, isNamedAi } from '#core/dispatch/accounts.mjs';
import { redactSecrets } from '#core/redact/index.mjs';
import { trOf } from './msg.mjs';

/** A name from the settings, or null when it does not look like one: somebody may have pasted a key there, and the output of doctor often ends in the log of CI. */
export const nameOnly = (value, re) => (typeof value === 'string' && re.test(value) && redactSecrets(value) === value ? value : null);
export const accountName = (facts, a) => nameOnly(a.id, ACCOUNT_ID_RE) ?? `accounts[${accountsOf(facts.dispatch).indexOf(a)}]`;
export const usesAi = (facts, adapter) => isNamedAi(facts.config, facts.dispatch, adapter);
/** The findings as they are for the main AI, else with the name of the account in front. */
export function named(facts, adapter, findings) {
  if (facts.config?.adapters?.sessions === adapter) return findings;
  const account = accountsOf(facts.dispatch).filter((a) => a?.adapter === adapter).map((a) => accountName(facts, a)).join(', ');
  return findings.map((f) => ({ ...f, message: trOf(facts)('doctor.accounts.of', { account, message: f.message }) }));
}
