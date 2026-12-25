// core/doctor/checks-reviewer-b.mjs — T59e (#590, gap G7 of docs/rozhodnuti/T59-parita-poskytovatelu.md): a builder adapter that cannot carry the one-time code of the Recenzent B
// (`github-copilot`: its session log is readable by the repository writers, so the adapter refuses `kod:`) needs `dispatch.roles.reviewerB.account` pointing at an account of another adapter.
// Pure offline check over `facts.dispatch`; names only, never a value. No Dispatcher data (`files.dispatch` not set) = no Recenzent B to run = nothing to say.
import { accountsOf } from '#core/dispatch/accounts.mjs';
import { warn } from './finding.mjs';
import { trOf } from './msg.mjs';

/** Sessions adapters that refuse the code of the Recenzent B (the adapter returns an error for `kod:`; test in adapters/sessions-github-copilot). */
export const NO_REVIEWER_CODE_ADAPTERS = Object.freeze(['github-copilot']);

export function checkReviewerBAccount(facts) {
  const builder = facts.config?.adapters?.sessions;
  if (!NO_REVIEWER_CODE_ADAPTERS.includes(builder) || !facts.dispatch || typeof facts.dispatch !== 'object') return [];
  const t = trOf(facts);
  const id = facts.dispatch.roles?.reviewerB?.account;
  if (typeof id !== 'string') return [warn('reviewer-b-account', t('doctor.reviewerB.noAccount', { adapter: builder }))];
  const account = accountsOf(facts.dispatch).find((a) => a.id === id);
  if (!account) return [warn('reviewer-b-account', t('doctor.reviewerB.unknownAccount', { adapter: builder }))];
  return NO_REVIEWER_CODE_ADAPTERS.includes(account.adapter) ? [warn('reviewer-b-account', t('doctor.reviewerB.sameAdapter', { adapter: account.adapter }))] : [];
}
