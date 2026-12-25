// core/takeover/approval-steps.mjs — T94q (#1008): which steps Teamwain does in this project and what lets each of them through. PURE: the settings and the data files go in.
// When a step has more ways through, the weakest one counts. The level says what the workflow really waits for, not what a list promises: only the steps of `mergeSteps` read the approval tiers.
// A test compares the table with the library workflows, so a new deploy workflow cannot stay out of it.
import { levelOf } from '#core/approval/require.mjs';
import { normalizeRiskB } from '#core/config/risk-b.mjs';
import { AUTOMERGE_KEY, AUTOMERGE_ON } from '#core/update/automerge.mjs';
import { LEVELS } from './approvals.mjs';

const WORDS = Object.freeze({ A: 'auto', B: 'approve', C: 'never' });
const isMap = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Deploy adapter -> step -> `{ level, workflow }`. `approve` = the job waits in an environment that is checked right before (core/approval/environment.mjs); `auto` = whoever may start the workflow deploys. */
export const DEPLOY_STEPS = Object.freeze({
  none: {},
  pages: { 'deploy-pages': { level: 'auto' } },
  command: { 'deploy-command': { level: 'approve', workflow: 'deploy-command' } },
  firebase: {
    'deploy-functions': { level: 'auto', workflow: 'deploy-functions' }, hotfix: { level: 'auto', workflow: 'hotfix' }, 'deploy-hosting': { level: 'auto', workflow: 'deploy-hosting' },
    'rollback-hosting': { level: 'approve', workflow: 'deploy-hosting-rollback' }, 'deploy-rules': { level: 'approve', workflow: 'deploy-rules' }, 'deploy-new-fn': { level: 'approve', workflow: 'deploy-new-fn' },
    'deploy-admin-fn': { level: 'approve', workflow: 'deploy-admin-fn' }, 'manual-gate': { level: 'approve', workflow: 'deploy-manual-gate' },
    'deploy-frozen': { level: 'never' }, // a change of a locked function stops the plan and no workflow can allow it
    'merge-records-pr': { level: 'auto' }, // the job `records` merges the pull request with the fingerprints by itself; only the command run by hand asks the tiers
  },
});

const weakest = (...levels) => (levels.every(Boolean) ? LEVELS.find((l) => levels.includes(l)) : null);

/** Level of a step that asks `requireApproval`; null = the tiers cannot be read. A step the B list does not know is refused every time. */
function tierOf(step, tiers) {
  try { return WORDS[levelOf(step, tiers)]; } catch { /* below: is only this step missing, or are the tiers damaged? */ }
  if (!isMap(tiers) || !isMap(tiers.B)) return null;
  try { return levelOf(step, { ...tiers, B: { ...tiers.B, [step]: '' } }) === 'B' ? 'never' : null; } catch { return null; }
}

/** Merging: the captain (risk B and workflows by the release-train data) and the command `merge-pr`, which asks the tiers and knows only "a workflow" and "the rest".
 * With `updates.autoMerge: "on"` a pull request of Dependabot that moves the pins in the workflows merges without a person (update-automerge.yml). */
function mergeSteps({ config, releaseTrain, tiers }) {
  const riskB = isMap(releaseTrain) ? normalizeRiskB(releaseTrain) : null;
  const captainB = riskB && (riskB.requireTap === true && riskB.mode === 'tap' ? 'approve' : 'auto');
  const captainWorkflow = riskB && (riskB.workflowVeto || config.updates?.[AUTOMERGE_KEY] === AUTOMERGE_ON ? 'auto' : 'approve');
  return {
    'merge-pr': 'auto', // the captain merges a reviewed change of risk A by itself, whatever the tiers say
    'merge-risk-b': weakest(captainB, tierOf('merge-pr', tiers)),
    'merge-workflow-pr': weakest(captainWorkflow, tierOf('merge-workflow-pr', tiers)),
    'ruleset-apply': tierOf('ruleset-apply', tiers),
  };
}

/** Names of the functions Teamwain keeps locked: every record of the name says `frozen`. Undefined = the registry cannot be read. */
export function frozenOf(registry) {
  if (!Array.isArray(registry?.functions) || !registry.functions.every((f) => typeof f?.name === 'string')) return undefined;
  const open = new Set(registry.functions.filter((f) => f.class !== 'frozen').map((f) => f.name));
  return [...new Set(registry.functions.map((f) => f.name))].filter((n) => !open.has(n));
}

/**
 * @param {{ config: object | null, releaseTrain?: object | null, tiers?: object | null, registry?: object | null }} o settings and data files of the project; null = missing or cannot be read
 * @returns {{ steps: { step: string, level: string | null }[], frozen?: string[] } | null} for `compareApprovals`; null = we do not know what Teamwain would do here
 */
export function teamwainApprovals({ config, releaseTrain = null, tiers = null, registry = null }) {
  const deploy = isMap(config) ? config.adapters?.deploy ?? 'none' : null;
  if (deploy === null || !Object.hasOwn(DEPLOY_STEPS, deploy)) return null;
  const levels = {
    ...mergeSteps({ config, releaseTrain, tiers }),
    ...Object.fromEntries(Object.entries(DEPLOY_STEPS[deploy]).map(([step, { level }]) => [step, level])),
    ...(config.app?.profile === 'web-auth' ? { 'backend-migrate': 'auto' } : {}), // waits in an environment nobody checks at that moment: a missing one lets it through
    ...(config.mobile?.release?.enabled === true ? { 'mobile-release': 'approve' } : {}),
  };
  const frozen = deploy === 'firebase' ? frozenOf(registry) : [];
  return { steps: Object.entries(levels).map(([step, level]) => ({ step, level })), ...(frozen ? { frozen } : {}) };
}
