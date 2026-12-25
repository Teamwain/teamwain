// New in the port (T4b): the values of the pulse probe — everything upstream hard-wired for one project (repo, unit names, workflow files, labels, state directory, token path) comes
// from teamwain.config.json (`servers.pulse.*`, `servers.releaseTimer.*`, `servers.ctlRunner.unitPrefix`), the release-train data (`names`, `labels`) and the dispatch data (`stateIssue`).
// Pure: no disk, no network. The probe only READS; the only place it writes is the state directory below (StateDirectory= of the unit).
import { loadSchema } from '#core/config/index.mjs';
import { withDefaults } from '#core/init/server-runners.mjs';
import { requireTrainNames } from '#core/train/names.mjs';

export const PULSE_STATE_PARENT = '/var/lib';
/** The name of the job that writes the result of a tap, and the pattern of the annotation it leaves when the confirmation was not delivered (generalised from the upstream channel-specific pattern). */
export const TAP_JOB_NAME = 'Verify and write the tap';
export const TAP_LOST_RE = /^(Notification|Notify)\b/i;
export const SLOT_GRACE_MIN = 15;
export const OPTIONAL_WINDOW_HOUR = 7; // the morning window (RELEASE-MORNING-1): the timer calls it always, the guard on GitHub skips it unless the morning window is switched on
const DEFAULT_READY_LABEL = 'ready-to-ship';

/** `servers.pulse` values (project value, else `server.*`, else the schema default); null when the section is absent. */
export function pulseValues(config, schema = loadSchema()) {
  const given = config?.servers?.pulse;
  if (given === undefined) return null;
  const spec = schema.properties.servers.properties.pulse;
  const server = config.server ?? {};
  const sSpec = schema.properties.server.properties;
  const fromServer = (k) => server[k] ?? sSpec[k]?.['x-default'];
  if (config.server === undefined) throw new Error('servers.pulse needs `server` in the config: the probe runs the code of the Dispatcher snapshot');
  const v = withDefaults(given, spec);
  v.unitPrefix = given.unitPrefix ?? fromServer('unitPrefix');
  v.user = given.user ?? fromServer('user');
  v.githubTokenFile = given.githubTokenFile ?? `${fromServer('configDir')}/github-read-token`;
  v.stateDir = `${PULSE_STATE_PARENT}/${v.unitPrefix}-pulse`;
  v.paths = { events: `${v.stateDir}/events.jsonl`, report: `${v.stateDir}/report.json` };
  return v;
}

/** The units `systemctl show` looks at (read only): [{ automat, timer, service }] + the control runner service. */
export function systemdUnits(config, pulse) {
  const p = pulse.unitPrefix;
  const timer = config.servers?.releaseTimer?.unitPrefix ?? p;
  const ctl = config.servers?.ctlRunner?.unitPrefix ?? p;
  return {
    units: [
      { automat: 'dispecer-tick', timer: `${p}-dispatch.timer`, service: `${p}-dispatch.service` },
      { automat: 'bot-poll', timer: `${p}-dispatch-bot.timer`, service: `${p}-dispatch-bot.service` },
      { automat: 'dispatch-update', timer: `${p}-dispatch-update.timer`, service: `${p}-dispatch-update.service` },
      { automat: 'kapitan-udalost', timer: `${timer}-release-captain-event.timer`, service: `${timer}-release-captain-event.service` },
    ],
    ctlService: `${ctl}-ctl-runner.service`,
  };
}

/** What the collectors need: repo, workflow files, label, slot minute and hours, time zone. `train` = the release-train data. */
export function pulseSettings(config, train) {
  const names = requireTrainNames(train);
  const timer = config.servers?.releaseTimer ?? {};
  const spec = loadSchema().properties.servers.properties.releaseTimer.properties;
  return {
    repo: config.project.repo,
    timezone: train?.timezone ?? config.project.timezone,
    workflows: { captain: names.captainWorkflow, window: names.windowWorkflow, tap: names.tapWorkflow },
    readyLabel: train?.labels?.ready ?? DEFAULT_READY_LABEL,
    slotMinute: timer.captainSlotMinute ?? spec.captainSlotMinute['x-default'],
    windowHours: timer.windowHours ?? spec.windowHours['x-default'],
  };
}
