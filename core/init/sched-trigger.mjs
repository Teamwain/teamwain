// T69n2b (#629): `schedules.trigger` - who fires the periodic jobs of the project (cron = the GitHub schedule, today; worker = the Teamwain Worker by workflow_dispatch).
// The default renders byte for byte as before: only the marker comment lines are dropped, the schedule stays. No disk, no network.
import { stripStallCron } from './workflows.mjs';

export const SCHED_TRIGGERS = Object.freeze(['cron', 'worker']);

/** Opt-in label of the Worker (one source here; a test compares it and SCHED_FILES with worker/src/sched-jobs.mjs - the Worker is a separate bundle). */
export const SCHED_WORKER_LABEL = 'teamwain:cron-worker';

/** Workflow files whose schedule the Worker can run (mirror of SCHED_JOBS; T69n3a added pr-health and branches-cleanup in worker/src/sched-jobs.mjs). */
export const SCHED_FILES = Object.freeze(['setup-check.yml', 'backend-keepalive.yml', 'ai-stall.yml', 'pr-health.yml', 'branches-cleanup.yml']);

export const isSchedWorker = (config) => config?.schedules?.trigger === 'worker';

const SCHED_CRON_RE = /^[ \t]*# SCHED-CRON-BEGIN[^\n]*\n[\s\S]*?^[ \t]*# SCHED-CRON-END[^\n]*\n/m;
const SCHED_MARKER_RE = /^[ \t]*# SCHED-CRON-(?:BEGIN|END)[^\n]*\n/gm;

/** Drops the schedule block between the SCHED-CRON markers; missing markers are an error naming the file. */
export function stripSchedCron(text, name = 'workflow') {
  if (!SCHED_CRON_RE.test(text)) throw new Error(`${name}: the SCHED-CRON markers are missing, the schedule cannot be dropped for the Worker trigger`);
  return text.replace(SCHED_CRON_RE, '');
}

/** The rendering step of plan.mjs: `worker` drops the schedule of the files, any other mode only removes the marker lines (same bytes as before T69n2b). */
export function prepareSched(text, file, config, name) {
  if (!SCHED_FILES.includes(file)) return text;
  if (!isSchedWorker(config)) return text.replace(SCHED_MARKER_RE, '');
  return file === 'ai-stall.yml' ? stripStallCron(text, name) : stripSchedCron(text, name);
}
