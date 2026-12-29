// Ported from <upstream> deploy/server/release-timer/dispatch.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md) — the constants and the values of the server timer.
// Port generalisation: every value that was hard-wired for one project (repo, branch, workflow files, token paths, ticks of the event timer) comes from teamwain.config.json
// (`servers.releaseTimer.*`, schema `x-default`) and from the release-train data (`names`). Pure: no disk, no network.
import { loadSchema } from '#core/config/index.mjs';
import { requireTrainNames } from '#core/train/names.mjs';
import { withDefaults } from '#core/init/server-runners.mjs';

/** kind = the kind of window in the release-train data (windows.captain | windows.deploy); `nameKey` = key of `names` (the workflow file the timer dispatches). */
export const TARGETS = Object.freeze({
  captain: { nameKey: 'captainWorkflow', kind: 'captain' },
  window: { nameKey: 'windowWorkflow', kind: 'deploy' },
  'captain-event': { nameKey: 'captainWorkflow', kind: 'captain', event: true },
});
/** Hourly captain slots wait for these (a waiting captain would cancel the single pending run of the `release-train` group): keys of `names`. */
export const HOURLY_BLOCKER_KEYS = Object.freeze(['windowWorkflow', 'shipWorkflows']);
export const RETRY_GAP_MIN = 30;     // VLAK-SAMOOPRAVA-1 (#1527): repeat a stopped batch at most once per 30 min
export const UNSENT_GAP_MIN = 20;    // TG-NEODESLANO-1 (#1537): repeat an unsent request at most once per 20 min per head
export const UNSENT_MAX_RETRIES = 3; // after 3 repeats only one alert
export const QUEUE_ALERT_MIN = 90;   // a captain that only waits in the queue longer than 90 min → one message
export const BASE_LOOKBACK_H = 36;   // look-back of the run lists (hours)
/** Copy of the description of the unsent B request status (core/approval/b-approval.mjs); a test pins the equality (the server snapshot of the timer does not load b-approval). */
export const UNSENT_DESCRIPTION = 'Žádost se nepodařilo doručit — schválení se nevyžádalo';
export const TOKEN_FILE_NAME = 'github-token';

/** Values of `servers.releaseTimer` (project value, else `server.*` of the same project, else the schema default). Throws on a config the timer cannot run with. */
export function timerValues(config, schema = loadSchema()) {
  const given = config?.servers?.releaseTimer;
  if (given === undefined) return null;
  const spec = schema.properties.servers.properties.releaseTimer;
  const server = config.server ?? {};
  const serverSpec = schema.properties.server.properties;
  const fromServer = (k) => server[k] ?? serverSpec[k]?.['x-default'];
  const v = withDefaults(given, spec);
  v.unitPrefix = given.unitPrefix ?? fromServer('unitPrefix');
  v.user = given.user ?? fromServer('user');
  v.forbiddenUser = given.forbiddenUser ?? fromServer('forbiddenUser');
  v.runnerLabel = given.runnerLabel ?? fromServer('runnerLabel');
  v.notifyEnvFile = given.notifyEnvFile ?? `${fromServer('configDir')}/dispatch.env`;
  v.tokenFile = `${v.configDir}/${TOKEN_FILE_NAME}`;
  if (config.server === undefined) throw new Error('servers.releaseTimer needs `server` in the config: the timer runs the code of the Dispatcher snapshot');
  if (v.user === v.forbiddenUser) throw new Error(`servers.releaseTimer.user must not be the forbidden user ${v.forbiddenUser} (the code of PRs runs under it and would read the Actions-write token)`);
  if (v.captainEventMinutes.includes(v.captainSlotMinute)) throw new Error('servers.releaseTimer.captainEventMinutes must not contain captainSlotMinute (the hourly slot is the backup of the event timer)');
  return v;
}

/** The workflow files the timer dispatches / watches, from the release-train data `names` (a missing section = the teamwain defaults; an invalid one throws). */
export function timerWorkflows(releaseTrain) {
  const names = requireTrainNames(releaseTrain);
  return { captain: names.captainWorkflow, window: names.windowWorkflow, blockers: HOURLY_BLOCKER_KEYS.map((k) => names[k]) };
}
