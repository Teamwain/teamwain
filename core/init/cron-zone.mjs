// T74f (#875): the UTC crons of the callers that wait for a local time of the project (deploy window, captain, summaries, flake hunt, canary), computed from the project time zone and the windows of its data.
// The templates keep the crons of Europe/Prague (their text is frozen inside one major part, scripts/release/callers.mjs); `init` / `sync` replace them in the rendered file, for Prague with the very same lines.
// GitHub cron is UTC only and the guards accept only "M H * * *": every local time gets one cron per UTC offset the zone uses in a year (a pair with daylight saving time, one without it) and the guard of the
// workflow lets through only the one whose local time fits. The crons run every day, so a window that is on another weekday in UTC needs nothing more.
// POUCENI(#583): the offsets come from a FIXED year, never from "today", so the rendering is byte-identical all year. Test: __tests__/cron-zone.test.mjs.
import { validTimezone } from '#core/dispatch/ai-mode.mjs';
import { CANARY_HOURS } from '#core/dispatch/canary.mjs';
import { DAY_SUMMARY_AT } from '#core/train/day-summary.mjs';

const REFERENCE_YEAR = 2026;
const DAY_MIN = 1440;
const HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
/** Windows of the starter data (templates/starter/release-train.json, work-queue.json; a test pins the equality), used while the project has no release-train data. */
export const DEFAULT_WINDOWS = Object.freeze({ captain: Object.freeze(['11:30', '19:30']), deploy: Object.freeze(['12:00', '20:00']) });
export const NIGHT_SUMMARY_AT = '06:45';
/** Local time of the flake hunt in the standard time of the zone (an hour later in summer; it has no guard, so it gets exactly ONE cron). */
export const FLAKE_HUNT_AT = '03:17';
const CANARY_MINUTE = 15;
/** The deploy window is checked every full local hour of the day, so a window moved in the data works even before the next `sync` (the template always did this). */
const DAY_HOURS = Object.freeze(Array.from({ length: 13 }, (_, i) => `${String(i + 8).padStart(2, '0')}:00`)); // 08:00-20:00

const toMin = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };

/** Every UTC offset (minutes, ascending) the zone uses in the reference year; an unknown zone = UTC (as core/dispatch/ai-stall-cron.mjs). */
export function zoneOffsets(timeZone) {
  if (!validTimezone(timeZone)) return [0];
  const format = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' });
  const offsets = new Set();
  // every day, not only January and July: some zones shift for a few weeks (Africa/Casablanca)
  for (let at = Date.UTC(REFERENCE_YEAR, 0, 1, 12); at < Date.UTC(REFERENCE_YEAR + 1, 0, 1); at += DAY_MIN * 60000) {
    const p = Object.fromEntries(format.formatToParts(at).map((x) => [x.type, Number(x.value)]));
    offsets.add(Math.round((Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - at) / 60000));
  }
  return [...offsets].sort((a, b) => a - b);
}

/** UTC minutes of the day (ascending, no duplicates) of the local `times` for the given offsets. */
const utcMinutes = (times, offsets) => [...new Set(times.flatMap((t) => offsets.map((o) => (((toMin(t) - o) % DAY_MIN) + DAY_MIN) % DAY_MIN)))].sort((a, b) => a - b);
const daily = (minutes) => minutes.map((m) => `${m % 60} ${Math.floor(m / 60)} * * *`);
const windowsOf = (releaseTrain, kind) => {
  const own = releaseTrain?.windows?.[kind];
  const times = Array.isArray(own) ? own.filter((t) => typeof t === 'string' && HHMM_RE.test(t)) : [];
  return times.length ? times : DEFAULT_WINDOWS[kind];
};

/**
 * Template file -> its crons.
 * @param {{ timeZone: string, releaseTrain?: object, workQueue?: object }} o `timeZone` = `project.timezone`; the train guards and the daily summary read `timezone` of the release-train data first, the night
 *   summary the one of the work queue, so do their crons
 */
export function cronsForZone({ timeZone, releaseTrain, workQueue }) {
  const train = zoneOffsets(releaseTrain?.timezone ?? timeZone);
  const queue = zoneOffsets(workQueue?.timezone ?? timeZone);
  const project = zoneOffsets(timeZone);
  const standard = project.slice(0, 1);
  const spread = (offsets) => offsets.at(-1) - offsets[0];
  // A half-hour shift (Australia/Lord_Howe) would double the hourly checks: only the windows themselves there.
  const hours = spread(train) % 60 === 0 ? DAY_HOURS : [];
  // The canary checks only the local HOUR: with a shift shorter than an hour both crons of a pair would pass, one cron stays inside the hour all year.
  const canary = utcMinutes(CANARY_HOURS.map((h) => `${String(h).padStart(2, '0')}:${CANARY_MINUTE}`), spread(project) < 60 ? standard : project);
  return {
    'captain.yml': daily(utcMinutes(windowsOf(releaseTrain, 'captain'), train)),
    'window.yml': daily(utcMinutes([...hours, ...windowsOf(releaseTrain, 'deploy')], train)),
    'day-summary.yml': daily(utcMinutes([DAY_SUMMARY_AT], train)),
    'night-summary.yml': daily(utcMinutes([NIGHT_SUMMARY_AT], queue)),
    'flake-hunt.yml': daily(utcMinutes([FLAKE_HUNT_AT], standard)),
    'canary.yml': [`${canary[0] % 60} ${canary.map((m) => Math.floor(m / 60)).join(',')} * * *`],
  };
}

/**
 * The crons for one project, or null = the crons of the template stay. A project made from the template repository (`workflows.repoRef`) gets its workflows from the template and `setup --ci` may not write
 * them: `init` (no release-train data yet) must record the template's crons, or the first `sync` would call them an edit of the person; that `sync` then updates them. `UTC` there (in the config AND the data) = the zone was never asked.
 */
export function projectCrons(config, { releaseTrain, workQueue } = {}) {
  const timeZone = config.project.timezone;
  const neverAsked = [timeZone, releaseTrain?.timezone, workQueue?.timezone].every((z) => (z ?? timeZone) === 'UTC');
  if (config.workflows?.repoRef !== undefined && (!releaseTrain || neverAsked)) return null;
  return cronsForZone({ timeZone, releaseTrain, workQueue });
}

const SCHEDULE_RE = /^( +)schedule:\n(?:\1 {2}- cron: '[^'\n]*'\n)+/m;
/** Replaces the crons of a template text; no `schedule:` (dropped for the server timer) = nothing to do. `name` = `captain.yml` or `workflows/captain.yml`. */
export function applyCrons(text, crons, name) {
  const own = crons?.[name.split('/').at(-1)];
  return own ? text.replace(SCHEDULE_RE, (_, pad) => `${pad}schedule:\n${own.map((c) => `${pad}  - cron: '${c}'\n`).join('')}`) : text;
}
