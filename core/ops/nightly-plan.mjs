// core/ops/nightly-plan.mjs — T107B (#1238): what the one nightly job (teamwain-lib-nightly.yml) does tonight. Reads only; writes two outputs for the steps and the job after:
//   steps = ' setup branches sweep sweep-branches health summary mobile settle ' (names between spaces, so `contains(steps, ' x ')` never matches a part of a name) · hunt = true | false
//   GH_TOKEN=… GITHUB_REPOSITORY=o/r EVENT=schedule|workflow_dispatch DRY_RUN=true|false LIVE=true|false node core/ops/nightly-plan.mjs
// POUCENI(#1238): the night used to be six workflows, and "Actions > Disable workflow" switched each of them off. That must stay true, above all for the branch cleanup: a person who switched it off must never lose
// a branch because another workflow does the work now. So the file of every job stays installed (started by hand) and is its switch: disabled, deleted or with a timer of its own (an own cron, an edited file) = the
// night leaves it alone. When GitHub does not say what is switched off, nothing that deletes branches runs. Test: __tests__/nightly-plan.test.mjs.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { validTimezone } from '#core/dispatch/ai-mode.mjs';
import { hasCron } from '#core/doctor/checks-timer.mjs';
import { readWorkflowStates } from '#core/doctor/checks-inactivity.mjs';
import { ghClient } from '#core/github/gh.mjs';
import { loadProject } from '#core/init/project.mjs';
import { SCHED_FILES, isSchedWorker } from '#core/init/sched-trigger.mjs';
import { outputsTo, summaryTo } from '#core/train/cli/common.mjs';

const CLEANUP_FILE = 'branches-cleanup.yml';
/** Name of the artifact the flake hunt uploads (teamwain-lib-flake-hunt.yml): its run says which commit was hunted last. */
export const HUNT_ARTIFACT = 'flake-hunt';
/** step -> the workflow file that is its switch. `deletes` = needs a proof that it is switched on; `noRehearsal` = has no dry run, so only the timer starts it; `weekly` = Sunday only. */
export const STEPS = Object.freeze({
  setup: { file: 'setup-check.yml', noRehearsal: true },
  branches: { file: CLEANUP_FILE, deletes: true },
  sweep: { file: 'prompt-label-sync.yml', deletes: true, weekly: true },
  health: { file: 'pr-health.yml' },
  summary: { file: 'night-summary.yml' },
  mobile: { file: 'mobile-release-trial-tap.yml', noRehearsal: true },
  settle: { file: 'help.yml', noRehearsal: true },
  hunt: { file: 'flake-hunt.yml', noRehearsal: true },
});

/**
 * Pure. `files` = file -> text of the installed workflows (undefined = not there), `states` = Map file -> state of GitHub or null = unreadable, `live` = false in a taken-over project whose switch is off
 * (then only the branch cleanup rehearses, as before; the hunt changes nothing and has no switch).
 * @returns {{ steps: string[], skipped: [string, string][] }}
 */
export function planNight({ files, states, worker = false, scheduled, live = true, sunday }) {
  const steps = [];
  const skipped = [];
  const why = (name, { file, deletes, noRehearsal, weekly }) => {
    if (files[file] === undefined) return 'not installed';
    if (weekly && !sunday) return 'only on Sunday';
    if (noRehearsal && !scheduled) return 'only from the timer';
    if (!live && !['branches', 'hunt'].includes(name)) return 'the switch of this taken-over project is off';
    if (worker && SCHED_FILES.includes(file)) return 'the Teamwain Worker starts it';
    if (hasCron(files[file])) return 'it has a timer of its own';
    if (states === null) return deletes ? 'GitHub did not say whether it is switched off' : null;
    const state = states.get(file);
    return state === 'active' ? null : state === undefined ? 'GitHub does not know it' : `switched off (${state})`;
  };
  for (const [name, step] of Object.entries(STEPS)) {
    const reason = why(name, step);
    if (reason) skipped.push([name, reason]); else steps.push(name);
  }
  // the weekly sweep deletes branches of closed pull requests too: never for a person who switched the branch cleanup off
  if (steps.includes('sweep')) {
    if (files[CLEANUP_FILE] !== undefined && states?.get(CLEANUP_FILE) === 'active') steps.push('sweep-branches'); else skipped.push(['sweep-branches', 'the branch cleanup is switched off']);
  }
  return { steps, skipped };
}

/** Has anything been merged since the last hunt? The commit of the newest artifact is the one hunted last; no artifact = never hunted. */
export async function newSinceHunt(call, repo, sha) {
  const data = await call('GET', `/repos/${repo}/actions/artifacts?name=${HUNT_ARTIFACT}&per_page=100`);
  if (!Array.isArray(data?.artifacts)) throw new Error('unexpected answer');
  const last = data.artifacts.filter((a) => a?.name === HUNT_ARTIFACT).sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0];
  return last?.workflow_run?.head_sha !== sha;
}

export const isSunday = (now, timeZone) => new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short' }).format(now) === 'Sun';
const short = (e) => String(e?.message ?? e).split('\n')[0].slice(0, 160);
const readOr = (path) => { try { return readFileSync(path, 'utf8'); } catch { return undefined; } };

export async function run({ env = process.env, call, now = new Date(), out = console.log } = {}) {
  const root = env.TEAMWAIN_PROJECT_ROOT || env.GITHUB_WORKSPACE || process.cwd();
  if (!existsSync(join(root, 'teamwain.config.json'))) { // T28a (#465): a repository fresh from the template stays green and quiet
    out('::notice::teamwain is not installed here yet (no teamwain.config.json): nothing to do yet. The run stays green.');
    outputsTo(env)({ steps: '', hunt: 'false' });
    return 0;
  }
  let project = null;
  let broken = null;
  try { project = loadProject(root); } catch (e) { broken = e; }
  const repo = env.GITHUB_REPOSITORY || project?.config.project.repo;
  const api = call ?? ((gh) => (m, p) => gh.call(m, p))(ghClient({ token: env.GH_TOKEN, repo }));
  const files = Object.fromEntries(Object.values(STEPS).map(({ file }) => [file, readOr(join(root, '.github', 'workflows', file))]));
  let states = null;
  try { states = new Map((await readWorkflowStates(api, repo)).map((w) => [w.file, w.state])); } catch (e) { out(`::warning::nightly: which workflows are switched off could not be read (${short(e)}); no branches are cleaned up tonight`); }
  if (broken) { // the settings cannot be read: the morning summary still goes out (unless it is switched off), nothing else; the code 2 keeps the job red
    const only = planNight({ files, states, scheduled: env.EVENT === 'schedule', live: env.LIVE === 'true', sunday: false }).steps.includes('summary');
    out(`::error::nightly-plan: ${short(broken)}; ${only ? 'only the summary runs tonight' : 'nothing runs tonight'}`);
    outputsTo(env)({ steps: only ? ' summary ' : '', hunt: 'false' });
    return 2;
  }
  const { config, workQueue } = project;
  const zone = [workQueue?.timezone, config.project.timezone].find(validTimezone) ?? 'UTC'; // a damaged zone in the queue data must not stop the night
  const sunday = isSunday(now, zone);
  const { steps, skipped } = planNight({ files, states, worker: isSchedWorker(config), scheduled: env.EVENT === 'schedule', live: env.LIVE === 'true', sunday });
  let hunt = steps.includes('hunt');
  if (hunt) {
    try { hunt = await newSinceHunt(api, repo, env.GITHUB_SHA); if (!hunt) skipped.push(['hunt', 'nothing merged since the last hunt']); } catch (e) { hunt = false; skipped.push(['hunt', `the last hunt could not be read (${short(e)})`]); }
  }
  const doing = steps.filter((s) => s !== 'hunt');
  const lines = [...doing.map((s) => `- ${s}: runs`), ...(hunt ? ['- hunt: runs in the next job'] : []), ...skipped.map(([s, reason]) => `- ${s}: skipped, ${reason}`)];
  for (const l of lines) out(l);
  summaryTo(env)(`### teamwain nightly run\n\n${lines.join('\n')}\n`);
  outputsTo(env)({ steps: ` ${doing.join(' ')} `, hunt: String(hunt) });
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run().then((c) => { process.exitCode = c; }, (e) => { console.error(`::error::nightly-plan: ${short(e)}`); process.exitCode = 2; });
