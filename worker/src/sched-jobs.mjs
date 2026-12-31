// worker/src/sched-jobs.mjs — periodic project jobs started by the Cron Trigger instead of a GitHub `schedule:` (T69n2a, #711, cut of T69 #629): a user without a server
// does not pay Actions minutes for scheduling. A project opts in by the label SCHED_OPT_IN_LABEL. Default mode is `shadow` (anything but exactly `live`): one log line per
// due job and no dispatch; it writes only the throttle keys `sched:shadow:*` and `sched:missing:*`. Live mode starts the job by `workflow_dispatch` (Actions: write) and records the time in KV `sched:last:<repo>:<file>`.
// A failed dispatch or a failed write-token mint is remembered in `sched:fail:*` for FAIL_TTL_S, so one broken repository does not burn the shared subrequest budget every run.
// The jobs below accept `workflow_dispatch` the same way as `schedule` (checked in their `if:` conditions), so a dispatched run does the same work.
// T69n3a: pr-health and branches-cleanup are here too (control-runner housekeeping; a GitHub schedule bills minutes). Captain, window, day/night-summary and prompt-label-sync are NOT:
// they depend on the time of day in the project time zone or on a live-mode variable, so they are a separate cut (T69n3b).
// `canary.yml` is NOT in the table on purpose: a manual run of it is a dry-run, and its script runs only in the hours 9 / 15 of the project time zone.
// Calls per repository: at most CALLS_PER_JOB for each due job (workflow lookup + dispatch); a job that does not fit in the budget waits for the next run.
import { dispatchWorkflow, workflowExists } from './github.mjs';

export const SCHED_OPT_IN_LABEL = 'teamwain:cron-worker';
const HOUR_MS = 3600 * 1000;
export const SCHED_JOBS = Object.freeze([
  Object.freeze({ file: 'setup-check.yml', everyH: 24 }),
  Object.freeze({ file: 'backend-keepalive.yml', everyH: 168 }),
  Object.freeze({ file: 'ai-stall.yml', everyH: 2 }),
  Object.freeze({ file: 'pr-health.yml', everyH: 2 }), // T69n3a: the rescue sweep (its `workflow_run` and `push` triggers stay); live by default on dispatch
  Object.freeze({ file: 'branches-cleanup.yml', everyH: 24, inputs: Object.freeze({ dry_run: 'false' }) }), // a manual run is a dry run by default, so the Worker must ask for the live run like the schedule is
]);
export const CALLS_PER_JOB = 2; // workflowExists + dispatchWorkflow
export const schedKey = (repo, file) => `sched:last:${repo}:${file}`;
export const shadowKey = (repo, file) => `sched:shadow:${repo}:${file}`; // last simulated run: throttles the shadow log like `schedKey` throttles live
export const missingKey = (repo, file) => `sched:missing:${repo}:${file}`; // the workflow file is absent: do not look again for MISSING_TTL_S
export const MISSING_TTL_S = 6 * 3600;
export const failKey = (repo, file) => `sched:fail:${repo}:${file}`; // dispatch or write-token mint failed: do not try again for FAIL_TTL_S
export const FAIL_TTL_S = 3600;
/** T88b (#821): why a start is refused under the App of worker/github-app.json (it only reads Actions). Used by both Cron parts. */
export const MISSING_WRITE = 'missing actions:write (this App only reads Actions; live mode needs the optional second App, worker/README.md)';
export const schedModeOf = (env) => (env?.SCHED_CRON_MODE === 'live' ? 'live' : 'shadow'); // anything but exactly `live` is shadow

/** Pure: the files of jobs that are due. `last` maps file -> ms epoch of the last run (missing / 0 = never ran). */
export function dueJobs({ now, last = {} }) {
  return SCHED_JOBS.filter((j) => now - (Number(last[j.file]) || 0) >= j.everyH * HOUR_MS).map((j) => j.file);
}

/**
 * One repository. `ctx` = { fetch, kv, now, sink, left() }; `repo` = full name. Only for a repository with SCHED_OPT_IN_LABEL in `labels` (has()).
 * Returns the list of started (live) or due (shadow) files. Errors are logged by code and status only.
 */
export async function runSchedJobs(ctx, { token, writeToken, owner, name, repo, labels, optedIn, mode, ref = 'main' }) {
  const { fetch, kv, now, sink } = ctx;
  if (!(optedIn ?? labels?.has?.(SCHED_OPT_IN_LABEL))) return [];
  const live = mode === 'live';
  const lastKey = live ? schedKey : shadowKey;
  const last = {};
  for (const j of SCHED_JOBS) last[j.file] = Number(await kv.get(lastKey(repo, j.file)).catch(() => null)) || 0;
  const done = [];
  let dispatchToken = writeToken ? null : token; // a write token is minted lazily, once, only when a job is really dispatched
  const due = dueJobs({ now, last });
  const markFailed = (files) => Promise.all(files.map((f) => kv.put(failKey(repo, f), '1', { expirationTtl: FAIL_TTL_S }).catch(() => {})));
  for (const [idx, file] of due.entries()) {
    if (await kv.get(missingKey(repo, file)).catch(() => null)) continue; // known missing: no call, no log line
    if (live && await kv.get(failKey(repo, file)).catch(() => null)) continue; // failed recently: no call, no log line
    if (ctx.left() < CALLS_PER_JOB + (live && !dispatchToken ? 1 : 0)) { sink.log(`sched-jobs ${repo}: ${file} waits (budget)`); continue; } // still due in the next run
    try {
      if (!(await workflowExists(fetch, token, owner, name, file))) {
        sink.log(`sched-jobs ${repo}: ${file} skipped (no workflow)`);
        await kv.put(missingKey(repo, file), '1', { expirationTtl: MISSING_TTL_S }).catch(() => {});
        continue;
      }
      if (!live) { sink.log(`sched-jobs shadow ${repo}: ${file} due`); done.push(file); await kv.put(shadowKey(repo, file), String(now), { expirationTtl: 2 * SCHED_JOBS.find((j) => j.file === file).everyH * 3600 }).catch(() => {}); continue; }
    } catch (e) { sink.log(`sched-jobs ${repo}: ${file} error ${e?.code ?? e?.name ?? 'error'} ${e?.status ?? ''}`.trimEnd()); continue; }
    if (!dispatchToken) {
      try { dispatchToken = await writeToken(); } catch (e) { // one mint attempt per run: every job still due waits for FAIL_TTL_S
        const why = e?.status === 403 || e?.status === 422 ? `: ${MISSING_WRITE}` : '';
        sink.log(`sched-jobs ${repo}: write token error ${e?.code ?? e?.name ?? 'error'} ${e?.status ?? ''}`.trimEnd() + why);
        await markFailed(due.slice(idx));
        break;
      }
    }
    try {
      await dispatchWorkflow(fetch, dispatchToken, owner, name, file, ref, SCHED_JOBS.find((j) => j.file === file).inputs);
    } catch (e) { sink.log(`sched-jobs ${repo}: ${file} error ${e?.code ?? e?.name ?? 'error'} ${e?.status ?? ''}`.trimEnd()); await markFailed([file]); continue; }
    done.push(file);
    const ttl = 2 * SCHED_JOBS.find((j) => j.file === file).everyH * 3600;
    try { await kv.put(schedKey(repo, file), String(now), { expirationTtl: ttl }); } catch { sink.log(`sched-jobs ${repo}: ${file} last-run write failed`); }
    sink.log(`sched-jobs live ${repo}: ${file} dispatched`);
  }
  return done;
}
