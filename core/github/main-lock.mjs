// core/github/main-lock.mjs — T88d (#823): the lock of the main branch of a BEGINNER project: is it on, can anything still be merged with it, and does the project still write around it?
// One definition for `doctor --online`, the overview / checklist, the step `ruleset` and `teamwain ruleset`. READ-ONLY (GET); `call(method, path)` is injected.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { GATE_CONTEXT } from '#core/gate/gate-status.mjs';
import { CAPTAIN_VARIABLE } from '#core/config/takeover.mjs';
import { AI_SCHEDULE_BRANCH } from '#core/dispatch/ai-mode.mjs';
import { ROLES_DIR, mapReaders } from '#core/repomap/publish.mjs';
import { PR_TESTS_CHECK, readWorkflows, requiredChecksProblems } from './ruleset.mjs';

/** Repository variable that switches the captain on (`true`); only a running captain writes the gate stamp. A taken-over project has its own (`switchOf`), passed as `variable`. */
export { CAPTAIN_VARIABLE };

/**
 * `rules` = `GET /repos/{r}/rules/branches/{branch}` (only the ACTIVE rules that apply to the branch), so a rule counts by what it does, not by its name.
 * 'locked' = changes only by a PR, no force-push, and a check that really gets written; 'blocked' = the gate stamp is required and nobody writes it, so nothing can be merged; else 'open'.
 */
export function lockState(rules, { captain = false } = {}) {
  const list = Array.isArray(rules) ? rules : [];
  const has = (type) => list.some((r) => r?.type === type);
  const checks = list.filter((r) => r?.type === 'required_status_checks').flatMap((r) => r.parameters?.required_status_checks ?? []).map((c) => c?.context);
  const stamp = checks.includes(GATE_CONTEXT);
  if (stamp && !captain) return 'blocked';
  return has('pull_request') && has('non_fast_forward') && (stamp || checks.includes(PR_TESTS_CHECK)) ? 'locked' : 'open';
}

/** Does the captain run? `null` = cannot tell (no right to read variables; with the token of a workflow, `limited`, a 404 is no answer either). */
export async function captainOn(call, repo, { limited = false, variable = CAPTAIN_VARIABLE } = {}) {
  try { return String((await call('GET', `/repos/${repo}/actions/variables/${variable}`))?.value).trim() === 'true'; } catch (e) { return e?.status === 404 && !limited ? false : null; }
}

/** The state of the branch now: 'locked' | 'open' | 'blocked' | 'unsure' (the stamp is required and the captain cannot be read). Throws when the rules cannot be read. */
export async function readLockState({ call, repo, branch, limited = false, variable }) {
  const rules = await call('GET', `/repos/${repo}/rules/branches/${encodeURIComponent(branch)}?per_page=100`);
  if (lockState(rules) !== 'blocked') return lockState(rules);
  const captain = await captainOn(call, repo, { limited, variable });
  return captain === null ? 'unsure' : lockState(rules, { captain });
}

/** The role of the hourly task: before T88d it committed its schedule into the main branch. */
const HOURLY_ROLE = `${ROLES_DIR}/hodinova.md`;
const MAP_WORKFLOW = '.github/workflows/repomap.yml';
/**
 * The ROLE files because of which the project still writes straight into the main branch (the lock would refuse it): `teamwain sync` brings the current ones. The workflow of the map is not one
 * of them: its action writes to the own branch as soon as the roles read it there.
 */
export function oldWriters(root) {
  if (!root) return [];
  const hourly = existsSync(join(root, HOURLY_ROLE)) && !readFileSync(join(root, HOURLY_ROLE), 'utf8').includes(AI_SCHEDULE_BRANCH) ? [HOURLY_ROLE] : [];
  return [...new Set([...hourly, ...(existsSync(join(root, MAP_WORKFLOW)) ? mapReaders(root).old : [])])];
}

/** Catalog keys of the advice about the old files (none = nothing old). "Lock it now" is said only where it holds: the check of the lock runs on every PR of this project. */
export function oldFileNotes(root, { branch, lock }) {
  if (!oldWriters(root).length) return [];
  const lockNow = lock !== 'unsure' && !requiredChecksProblems([PR_TESTS_CHECK], readWorkflows(root), { branch }).length;
  return ['overview.lock.syncFirst', ...(lockNow ? ['overview.lock.lockNow'] : [])];
}
