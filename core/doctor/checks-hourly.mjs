// core/doctor/checks-hourly.mjs - `teamwain doctor --online`: did the single hourly routine (.claude/routines/hodinova.md, T50c issue #528) already run? READ-ONLY (GET).
// The routine is created by a person in Claude ("Finish with Claude"), so no config says it exists - the only proof is its first run: an issue / PR that carries a state label the task sets and was
// touched after the install. The signal is the ONE of core/dispatch/ai-mode.mjs (AI_FIRST_RUN_STATES, the same as the setup checklist); there is no second definition here.
// Shown only for `ai.mode: chat-task` (isChatTaskMode) and only when the routine file is on the default branch (its commit date = the install time).
// No trace after the grace period = a warning with the way out, never an error and never a silent pass.
import { loadProjectFile } from '#core/config/index.mjs';
import { AI_FIRST_RUN_STATES, isChatTaskMode } from '#core/dispatch/ai-mode.mjs';
import { stateLabel } from '#core/protocol/tokens.mjs';
import { info, warn } from './finding.mjs';
import { trOf } from './msg.mjs';

export const HOURLY_FILE = '.claude/routines/hodinova.md';
/** How long after the install the first run may take (the plan is hourly, the first run starts at once; two hours leave room for a late start). */
export const FIRST_RUN_GRACE_MS = 2 * 60 * 60 * 1000;
const enc = encodeURIComponent;

/** Names of the state labels that prove a run (AI_FIRST_RUN_STATES), from the project's work queue; unreadable queue = the registry names of the project language. */
export function firstRunLabels(facts) {
  let wq = null;
  try { wq = loadProjectFile('workQueue', facts.root); } catch { /* no queue file: registry names below */ }
  const lang = facts.config?.project?.language;
  return AI_FIRST_RUN_STATES.map((key) => stateLabel(key, wq, lang));
}

const failed = (r) => !('data' in r);
const get = async (gh, path) => { try { return { data: await gh.call('GET', path) }; } catch (e) { return { status: e?.status, text: String(e?.message ?? e).slice(0, 60) }; } };

/** @returns {Promise<Finding[]>} nothing when the routine is not installed (no commit touched its file on the default branch) */
export async function checkHourlyRoutineOnline(gh, facts) {
  if (!isChatTaskMode(facts.config)) return []; // the hourly task exists only for `ai.mode: chat-task`
  const t = trOf(facts);
  const repo = facts.config.project.repo;
  const branch = facts.config.project.defaultBranch;
  const commits = await get(gh, `/repos/${repo}/commits?sha=${enc(branch)}&path=${enc(HOURLY_FILE)}&per_page=100`);
  if (failed(commits)) {
    if (commits.status === 404) return []; // no such repository / branch / file for this token: nothing to judge (the other checks say so)
    if (commits.status === 403) return [info('hourly-routine', t('doctor.hourly.unreadableInfo', { repo, status: commits.status }))];
    return [warn('hourly-routine', t('doctor.hourly.unreadable', { repo, status: commits.status ?? commits.text }))];
  }
  const list = Array.isArray(commits.data) ? commits.data : [];
  if (list.length === 0) return []; // the routine file is not on the default branch: nothing to judge
  const dates = list.map((c) => Date.parse(c?.commit?.committer?.date ?? c?.commit?.author?.date)).filter(Number.isFinite);
  const installed = dates.length ? Math.min(...dates) : null;
  if (installed === null) return [warn('hourly-routine', t('doctor.hourly.unreadable', { repo, status: 'no commit date' }))];
  const since = new Date(installed).toISOString();
  const seen = [];
  for (const name of firstRunLabels(facts)) {
    const list = await get(gh, `/repos/${repo}/issues?state=all&labels=${enc(name)}&since=${enc(since)}&sort=updated&direction=asc&per_page=1`);
    if (failed(list)) return [warn('hourly-routine', t('doctor.hourly.unreadable', { repo, status: list.status ?? list.text }))];
    const first = Array.isArray(list.data) ? list.data[0] : null;
    if (first) seen.push(Date.parse(first.updated_at));
  }
  const when = seen.filter(Number.isFinite);
  if (when.length > 0) return [info('hourly-routine', t('doctor.hourly.connected', { date: new Date(Math.min(...when)).toISOString() }))];
  const now = (facts.now ?? new Date()).getTime();
  if (now - installed > FIRST_RUN_GRACE_MS) return [warn('hourly-routine', t('doctor.hourly.noRun', { repo, since }))];
  return [info('hourly-routine', t('doctor.hourly.waiting', { repo }))];
}
