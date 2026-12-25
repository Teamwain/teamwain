// core/takeover/approvals-disk.mjs — T94q (#1008): the disk side of the comparison of the approvals (approvals.mjs): reads the list of the project and the data of Teamwain. Never writes.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadProjectConfig } from '#core/config/index.mjs';
import { TEMPLATES_DIR } from '#core/init/plan.mjs';
import { STARTER_DIR, STARTER_FILES } from '#core/init/starter.mjs';
import { teamwainApprovals } from './approval-steps.mjs';
import { approvalBlockers, compareApprovals, hasRepeatedKey, readApprovals } from './approvals.mjs';
import { readInside } from './disk.mjs';

const attempt = (fn) => { try { return fn(); } catch { return null; } };
/** A data file of the project; null = not set, missing or not to be trusted. */
const dataOf = (root, path) => attempt(() => { const text = readInside(root, path); const data = JSON.parse(text); return hasRepeatedKey(text) ? null : data; });
/** The data file an installation starts with. */
const starterOf = (key) => attempt(() => JSON.parse(readFileSync(join(TEMPLATES_DIR, STARTER_DIR, STARTER_FILES.find((f) => f.key === key).template), 'utf8')));

const outcome = (project, teamwain) => { const comparison = compareApprovals({ project, teamwain }); return { comparison, blockers: approvalBlockers(comparison) }; };
/** A set path that cannot be read is a damaged list, not a missing one. */
const listOf = (root, path) => (path === undefined ? null : readApprovals(readInside(root, path) ?? ''));

/**
 * A project that was taken over. @param {string} root @param {object} config its settings @param {string} [text] the list given by hand (`--approvals`) instead of `takeover.approvals`
 * @returns {{ comparison: object, blockers: object[], unlocked: string[] }} `unlocked` = locked functions of the registry without the setting of their locked copy
 */
export function installedApprovals(root, config, text) {
  const file = (key) => (config.files?.[key] ? dataOf(root, config.files[key]) : null);
  const teamwain = teamwainApprovals({ config, releaseTrain: file('releaseTrain'), tiers: file('approvalTiers'), registry: file('functionsRegistry') });
  const hasCopy = Boolean(config.adapterOptions?.['deploy-firebase']?.frozen);
  return { ...outcome(text === undefined ? listOf(root, config.takeover?.approvals) : readApprovals(text), teamwain), unlocked: hasCopy ? [] : teamwain?.frozen ?? [] };
}

/**
 * For the plan of the takeover, before anything is written: the proposed settings with the data files Teamwain brings; an installed project as it is.
 * `deployOpen` = the proposed settings have no deploying yet, so its steps were not compared and "nothing in the way" is said of merging only.
 */
export function plannedApprovals(root, plan, text) {
  if (plan.state === 'installed') {
    const config = attempt(() => loadProjectConfig(root));
    if (config) { const { comparison, blockers } = installedApprovals(root, config, text); return { comparison, blockers }; }
  }
  const deployOpen = Boolean(plan.config) && (plan.config.adapters?.deploy ?? 'none') === 'none';
  return { ...outcome(readApprovals(text), teamwainApprovals({ config: plan.config, releaseTrain: starterOf('releaseTrain'), tiers: starterOf('approvalTiers') })), ...(deployOpen ? { deployOpen } : {}) };
}
