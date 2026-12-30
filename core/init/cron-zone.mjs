// T74f (#875), T107B (#1238): the crons of the callers that wait for a local time of the project (deploy window, captain, summaries, nightly run, canary) and the time zone GitHub reads them in.
// Since 0.9.0 a `schedule` names its `timezone`: one cron per local time, GitHub follows the summer time (before: UTC crons, a summer / winter pair where one half always started for nothing).
// POUCENI(#1238): not every cron runs in `project.timezone`. The guards of the train and the daily summary read `timezone` of the release-train data, the night summary the one of the work queue, so there are
// separate placeholders. Test: __tests__/cron-zone.test.mjs. `github.event.schedule` carries only the text of the cron, so the captain and the window pass the zone to their guard (`schedule-timezone`).
import { validTimezone } from '#core/dispatch/ai-mode.mjs';

const HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
/** Windows of the starter data (templates/starter/release-train.json; a test pins the equality), used while the project has no release-train data. The templates carry the same times. */
export const DEFAULT_WINDOWS = Object.freeze({ captain: Object.freeze(['11:30', '19:30']), deploy: Object.freeze(['12:00', '20:00']) });
/** Local time of the nightly run (`nightShift.summary.at` of the starter queue; a test pins the equality with the template). */
export const NIGHTLY_AT = '06:45';

const REFERENCE_YEAR = 2026;
/**
 * Every UTC offset (minutes, ascending) the zone uses in the reference year; an unknown zone = UTC. Only for the watcher `ai-stall.yml`, whose hours are still counted in UTC (core/dispatch/ai-stall-cron.mjs).
 * POUCENI(#583): the offsets come from a FIXED year, never from "today", so the rendering is byte-identical all year.
 */
export function zoneOffsets(timeZone) {
  if (!validTimezone(timeZone)) return [0];
  const format = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' });
  const offsets = new Set();
  // every day, not only January and July: some zones shift for a few weeks (Africa/Casablanca)
  for (let at = Date.UTC(REFERENCE_YEAR, 0, 1, 12); at < Date.UTC(REFERENCE_YEAR + 1, 0, 1); at += 86400000) {
    const p = Object.fromEntries(format.formatToParts(at).map((x) => [x.type, Number(x.value)]));
    offsets.add(Math.round((Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - at) / 60000));
  }
  return [...offsets].sort((a, b) => a - b);
}

const windowsOf = (releaseTrain, kind) => {
  const own = releaseTrain?.windows?.[kind];
  const times = Array.isArray(own) ? own.filter((t) => typeof t === 'string' && HHMM_RE.test(t)) : [];
  return [...new Set(times.length ? times : DEFAULT_WINDOWS[kind])].sort();
};
export const dailyCron = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return `${m} ${h} * * *`; };

/** Template file -> its crons (local times) from the windows of the release-train data; the other templates have a fixed local time. */
export const cronsForWindows = (releaseTrain) => ({ 'captain.yml': windowsOf(releaseTrain, 'captain').map(dailyCron), 'window.yml': windowsOf(releaseTrain, 'deploy').map(dailyCron) });

/**
 * A project made from the template repository (`workflows.repoRef`) gets its workflows from the template and `setup --ci` may not write them: `init` (no release-train data yet) must record exactly what the template
 * has (its windows, UTC), or the first `sync` would call it an edit of the person; that `sync` then updates it. `UTC` everywhere there = the zone was never asked.
 */
function asInTemplate(config, { releaseTrain, workQueue }) {
  const timeZone = config.project.timezone;
  return config.workflows?.repoRef !== undefined && (!releaseTrain || [timeZone, releaseTrain.timezone, workQueue?.timezone].every((z) => (z ?? timeZone) === 'UTC'));
}

/** `{ crons, project, train, queue }`: the crons (null = the template's own stay) and the zones of the three kinds of schedules. A zone nobody knows = UTC (as core/dispatch/ai-stall-cron.mjs). */
export function projectSchedules(config, data = {}) {
  // T247 (#1558): the windows of the project's own data count also there; the default ones give the very crons of the template
  if (asInTemplate(config, data)) return { crons: data.releaseTrain ? cronsForWindows(data.releaseTrain) : null, project: 'UTC', train: 'UTC', queue: 'UTC' };
  const zone = (z) => { const own = z ?? config.project.timezone; return validTimezone(own) ? own : 'UTC'; };
  return { crons: cronsForWindows(data.releaseTrain), project: zone(), train: zone(data.releaseTrain?.timezone), queue: zone(data.workQueue?.timezone) };
}

/** GitHub reads a schedule without `timezone` in UTC. POUCENI(#1238): actionlint (the version of our CI) refuses the name `UTC` there, so the line is left out for it, which is the documented default. */
export const withoutUtcLine = (text) => text.replace(/^( +- cron: '[^'\n]*'\n) +timezone: 'UTC'\n/gm, '$1');

const SCHEDULE_RE = /^( +)schedule:\n(?:\1 {2}- cron: '[^'\n]*'\n(?:\1 {4}timezone: '([^'\n]*)'\n)?)+/m;
/** Replaces the crons of a template text (their time zone line stays); no `schedule:` (dropped for the server timer) = nothing to do. `name` = `captain.yml` or `workflows/captain.yml`. */
export function applyCrons(text, crons, name) {
  const own = crons?.[name.split('/').at(-1)];
  return own ? text.replace(SCHEDULE_RE, (_, pad, zone) => `${pad}schedule:\n${own.map((c) => `${pad}  - cron: '${c}'\n${zone === undefined ? '' : `${pad}    timezone: '${zone}'\n`}`).join('')}`) : text;
}
