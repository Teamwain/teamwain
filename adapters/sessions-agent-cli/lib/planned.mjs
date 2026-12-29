// T256 (#1577): an agent that is still being prepared (Muse Code) only builds tasks of risk A; another AI writes the tasks and reviews. The role is refused here, before anything starts,
// and once more by the workflow; the risk stands in the issue, which only the workflow reads. Doctor says it about the settings.
import { pickLanguage, translator } from '#core/i18n/index.mjs';
import { AGENTS } from './constants.mjs';

const onlyOf = (agent) => (Object.hasOwn(AGENTS, agent) ? AGENTS[agent].only : undefined);
/** May this agent start in this role? A routine may carry a model in its name (`implementator-sonnet`); a one-time code belongs to the reviewer of risk B. */
export const roleRefused = ({ agent, role, kod }) => { const only = onlyOf(agent); return only !== undefined && (!(role === only.role || role.startsWith(`${only.role}-`)) || Boolean(kod)); };
export const roleRefusedError = (agent, config) => new Error(translator(pickLanguage({ config }))('planned.onlyBuilder', { agent }));

/**
 * Do the Dispatcher data keep every other role away from the agent? Another account has to come first and neither the Fixer nor the reviewer of risk B may be pinned to it.
 * @param {object} [dispatch] the data in `files.dispatch`
 */
export function rolesKeptAway(dispatch) {
  const accounts = Array.isArray(dispatch?.accounts) ? dispatch.accounts : [];
  if (accounts.length === 0 || accounts[0]?.adapter === 'agent-cli') return false;
  const mine = accounts.filter((a) => a?.adapter === 'agent-cli').map((a) => a.id);
  return !['reviewerB', 'fixer'].some((r) => mine.includes(dispatch.roles?.[r]?.account));
}
