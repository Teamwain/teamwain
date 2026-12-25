// T53 (#548, review): the schedule of the watcher `ai-stall.yml` (UTC cron). A private repository pays every started job (rounded up to a minute), so the watcher does NOT run every hour:
// ONE job every STALL_STEP_HOURS hours, only in the hours of `ai.window` (project time zone) -> about 8 runs a day with the day window (~240 min/month), 12 with `always` (~360 min/month).
// The cron is not a template input at install time (a `--ci` installation cannot write workflows): the template carries none, `teamwain sync` / `init` render it from `ai.window` + `project.timezone`.
// POUCENI(#583): the UTC offset is taken at a FIXED reference date, never "today", so the rendering is byte-identical all year (no drift of the workflow after a clock change). In the other half
// of the year a run is an hour off; the watcher itself checks the window with the real zone (itemVerdict), so a run outside the window only does nothing.
// T50h (#896): a short window (8-9) would then have NO run inside for half a year, so an offset of the zone that no run fits gets one run of its own; wider windows (7-22, `always`) never need it and keep their cron. Test: core/dispatch/__tests__/ai-stall-cron.test.mjs.
import { AI_WINDOW_ALWAYS, hourInWindow, validTimezone } from './ai-mode.mjs';
import { zoneOffsets } from '#core/init/cron-zone.mjs';

/** Minute of the hour of the watcher (local time; shifted only by a zone with a half-hour offset). */
export const STALL_MINUTE = 41;
/** Every how many hours the watcher runs inside the window. */
export const STALL_STEP_HOURS = 2;
const REFERENCE = Date.UTC(2026, 0, 15, 12, 0, 0);

/** Offset of the zone from UTC in minutes at the reference date (Europe/Prague = 60); an unknown zone = UTC. */
export function referenceOffsetMin(timeZone) {
  if (!validTimezone(timeZone)) return 0;
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }).formatToParts(new Date(REFERENCE)).map((p) => [p.type, p.value]));
  return Math.round((Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute) - REFERENCE) / 60000);
}

/**
 * The cron (UTC, 5 fields) of the watcher: every STALL_STEP_HOURS hours from `window.from` up to the last hour of the window (`always` = from 0), converted from the project zone,
 * plus the first hour of the window for every other offset of the zone (daylight saving time) that would have no run inside.
 * @param {{ window: 'always' | { from: number, to: number }, timeZone?: string }} o
 */
export function stallCron({ window, timeZone }) {
  const { from, to } = window === AI_WINDOW_ALWAYS ? { from: 0, to: 24 } : window;
  const end = to > from ? to : to + 24; // T50h: over midnight the window ends the next day
  const offset = referenceOffsetMin(timeZone);
  const minute = (((STALL_MINUTE - offset) % 60) + 60) % 60;
  const hours = new Set();
  for (let h = from; h < end; h += STALL_STEP_HOURS) {
    const utc = (((h * 60 + STALL_MINUTE - offset) % 1440) + 1440) % 1440;
    hours.add(Math.floor(utc / 60));
  }
  for (const other of zoneOffsets(timeZone)) {
    const localHourOf = (utcHour) => Math.floor(((utcHour * 60 + minute + other + 1440) % 1440) / 60);
    if ([...hours].some((h) => hourInWindow(localHourOf(h), window))) continue;
    hours.add(Array.from({ length: 24 }, (_, h) => h).find((h) => localHourOf(h) === from));
  }
  return `${minute} ${[...hours].sort((a, b) => a - b).join(',')} * * *`;
}
