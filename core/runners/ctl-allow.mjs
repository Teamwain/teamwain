// core/runners/ctl-allow.mjs — the allow-list of the control-runner hook (templates/server/ctl-runner/hook-job-started.sh), port of the `case "$wf:$event"` table of upstream
// deploy/server/ctl-runner/hook-job-started.sh. The hook sees the workflow file and the event of the CALLER; a reusable workflow (workflow_call) never shows up itself.
// Rows = the installed caller workflows whose jobs run on `runners.control` (events as in templates/workflows/<file> `on:`). A pull_request* event is never allowed.
import { DEFAULT_TRAIN_NAMES, renamedDeployFiles, trainNames } from '#core/train/names.mjs';

/** Installed file name (a train name key, or the template file name) -> events. */
export const CTL_ROWS = Object.freeze([
  [DEFAULT_TRAIN_NAMES.captainWorkflow, ['schedule', 'workflow_dispatch']],
  [DEFAULT_TRAIN_NAMES.windowWorkflow, ['schedule', 'workflow_dispatch']],
  [DEFAULT_TRAIN_NAMES.shipWorkflows, ['workflow_dispatch']],
  [DEFAULT_TRAIN_NAMES.newFnTapWorkflow, ['workflow_dispatch']],
  ['pr-health.yml', ['schedule', 'workflow_dispatch', 'push', 'workflow_run']],
  ['master-health.yml', ['push', 'workflow_dispatch']],
  ['night-summary.yml', ['schedule', 'workflow_dispatch']],
  ['teamwain-nightly.yml', ['schedule', 'workflow_dispatch']], // T107B (#1238)
  ['day-summary.yml', ['schedule', 'workflow_dispatch']],
  ['security-probe.yml', ['workflow_run', 'workflow_dispatch']],
  ['deploy-*.yml', ['workflow_dispatch']],
  ['branches-cleanup.yml', ['schedule', 'workflow_dispatch']], // the timer = only with a cron of the project's own
  ['prompt-label-sync.yml', ['workflow_dispatch']],
  ['newfn-request.yml', ['workflow_dispatch']],
]);

/** T94n: pairs for the deploy workflows installed under a name the row `deploy-*.yml` does not cover (unusable names = none, the rendering reports them). */
export function renamedDeployRows(releaseTrain) {
  const { names } = trainNames(releaseTrain);
  return renamedDeployFiles(names).filter(([, name]) => !/^deploy-.*\.yml$/.test(name)).map(([, name]) => `${name}:workflow_dispatch`);
}

/** `file:event` pair of the extra list -> checked; throws on a PR event (never allowed on a control runner). */
export function checkExtra(pair) {
  const m = /^([A-Za-z0-9._*-]+\.ya?ml):([a-z_]+)$/.exec(pair);
  if (!m) throw new Error(`servers.ctlRunner.extraAllow: invalid pair ${JSON.stringify(pair)} (file.yml:event)`);
  if (m[2].startsWith('pull_request')) throw new Error(`servers.ctlRunner.extraAllow: ${pair} - a pull_request* event never runs on the control runner`);
  return pair;
}

/** The `case` lines of the hook: one line per file, events joined with ` | `. */
export function allowLines(extra = []) {
  const rows = CTL_ROWS.map(([file, events]) => events.map((e) => `${file}:${e}`));
  for (const p of extra) rows.push([checkExtra(p)]);
  return rows.map((pairs) => `  ${pairs.join(' | ')}) ;;`).join('\n');
}
