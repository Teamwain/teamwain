// core/doctor/checks-main-lock.mjs — `teamwain doctor --online`: is the main branch of a BEGINNER project locked (T88d, #823), and can anything still be merged? READ-ONLY (GET).
// Without the lock an AI session can write straight into the main branch, past the PR and its tests. A private project is told only about a lock that blocks everything (free GitHub has no rules
// there); other projects have their own `teamwain ruleset`. An unreadable answer is a warning, never a silent pass.
import { switchOf } from '#core/config/takeover.mjs';
import { oldFileNotes, readLockState } from '#core/github/main-lock.mjs';
import { LOCK_FILE_URL, isBeginnerConfig } from '#core/setup/checklist.mjs';
import { stepUrl } from '#core/setup/steps/exec.mjs';
import { warn } from './finding.mjs';
import { trOf } from './msg.mjs';

export async function checkMainLockOnline(gh, facts) {
  const { project } = facts.config;
  if (!isBeginnerConfig(facts.config)) return [];
  const isPrivate = project.private === true;
  const t = trOf(facts);
  let lock;
  try { lock = await readLockState({ call: (m, p) => gh.call(m, p), repo: project.repo, branch: project.defaultBranch, variable: switchOf(facts.config, 'merge') }); } catch (e) {
    return isPrivate ? [] : [warn('main-lock', t('overview.lock.unreadable', { status: e?.status ?? String(e?.message ?? e).slice(0, 60) }))];
  }
  if (lock === 'locked' || (lock === 'open' && isPrivate)) return [];
  const keys = [`overview.lock.${lock === 'open' ? 'off' : lock}`, ...oldFileNotes(facts.root, { branch: project.defaultBranch, lock })];
  return [warn('main-lock', keys.map((k) => t(k, { url: stepUrl(project.repo, 'ruleset'), file: LOCK_FILE_URL })).join(' '))];
}
