// core/doctor/checks-inactivity.mjs — `teamwain doctor --online`: did GitHub switch off the scheduled workflows because the project was quiet (T41g, #864)? READ-ONLY (GET); nothing is ever switched on here.
// In a PUBLIC repository GitHub disables scheduled workflows after 60 days without activity (state `disabled_inactivity`). It hurts most for backend-keepalive: without it the free database is paused.
// The dashboard (core/ui/pulpit.mjs) uses the same reading. With `schedules.trigger: worker` only the files the Worker really starts (SCHED_FILES) are left out.
import { SCHED_FILES, isSchedWorker } from '#core/init/sched-trigger.mjs';
import { PROFILE_WORKFLOWS } from '#core/init/workflows.mjs';
import { hasCron } from './checks-timer.mjs';
import { error, info, warn } from './finding.mjs';
import { trOf } from './msg.mjs';

export const KEEPALIVE_FILE = 'backend-keepalive.yml';
const ID = 'schedule-inactivity';
const DIR = '.github/workflows/';
const PER_PAGE = 100;
const MAX_PAGES = 5;

export const workflowUrl = (repo, file) => `https://github.com/${repo}/actions/workflows/${encodeURIComponent(file)}`;
export const jobName = (file) => file.replace(/\.ya?ml$/, '');

/** Does the project live on the free database? Every beginner project HAS the keepalive file, but only the profiles of its gate use it; an unknown profile counts as yes. */
export const usesKeepalive = (config) => !config?.app?.profile || PROFILE_WORKFLOWS[KEEPALIVE_FILE].includes(config.app.profile);

/** Does the job depend on the GitHub schedule? The Worker starts only SCHED_FILES; every other job keeps its own schedule. The one decision for doctor and the dashboard. */
export const isWatched = (config, file) => !(isSchedWorker(config) && SCHED_FILES.includes(file));
/** Is there a job GitHub could switch off? @param {Record<string, string>} workflows file name -> text */
export const hasWatchedJob = (config, workflows) => Object.entries(workflows).some(([file, text]) => isWatched(config, file) && hasCron(text));

/** `[{ file, state }]` of the workflow files of the repository. Throws when the list cannot be read whole (never "nothing is off"). @param {(method: string, path: string) => Promise<object>} call */
export async function readWorkflowStates(call, repo) {
  const all = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const data = await call('GET', `/repos/${repo}/actions/workflows?per_page=${PER_PAGE}${page > 1 ? `&page=${page}` : ''}`);
    if (!Array.isArray(data?.workflows)) throw new Error('unexpected answer');
    all.push(...data.workflows);
    if (data.workflows.length < PER_PAGE) {
      return all.filter((w) => typeof w?.path === 'string' && w.path.startsWith(DIR)).map((w) => ({ file: w.path.slice(DIR.length), state: w.state }));
    }
  }
  throw new Error('incomplete list');
}

export async function checkInactivityOnline(gh, facts) {
  const { config, workflows = {}, errors } = facts;
  const scheduled = (file) => workflows[file] !== undefined && hasCron(workflows[file]);
  if (!errors?.workflows && !hasWatchedJob(config, workflows)) return []; // nothing depends on the GitHub schedule: nothing to ask
  const t = trOf(facts);
  const { repo } = config.project;
  let states;
  try { states = await readWorkflowStates((m, p) => gh.call(m, p), repo); } catch (e) {
    return [warn(ID, t('doctor.inactivity.unreadable', { status: e?.status ?? String(e?.message ?? e).slice(0, 60), url: `https://github.com/${repo}/actions` }))];
  }
  return states.filter(({ file }) => isWatched(config, file)).flatMap(({ file, state }) => {
    const vars = { name: jobName(file), url: workflowUrl(repo, file) };
    if (state === 'disabled_inactivity') return [file === KEEPALIVE_FILE && usesKeepalive(config) ? error(ID, t('doctor.inactivity.keepalive', vars)) : warn(ID, t('doctor.inactivity.off', vars))];
    if (state === 'disabled_manually' && scheduled(file)) return [info(ID, t('doctor.inactivity.manual', vars))];
    return [];
  });
}
