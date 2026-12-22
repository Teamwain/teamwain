// T53 (#548, review): the schedule of the watcher `ai-stall.yml` (UTC cron). A private repository pays every started job (rounded up to a minute), so the watcher does NOT run every hour:
// ONE job every STALL_STEP_HOURS hours, only in the hours of `ai.window` (project time zone) -> about 8 runs a day with the day window (~240 min/month), 12 with `always` (~360 min/month).
// The cron is not a template input at install time (a `--ci` installation cannot write workflows): the template carries none, `teamwain sync` / `init` render it from `ai.window` + `project.timezone`.
// POUCENI(#583): the UTC offset is taken at a FIXED reference date, never "today", so the rendering is byte-identical all year (no drift of the workflow after a clock change). In the other half
// of the year a run is an hour off; the watcher itself checks the window with the real zone (itemVerdict), so a run outside the window only does nothing. Test: core/dispatch/__tests__/ai-stall-cron.test.mjs.
import { AI_WINDOW_ALWAYS, validTimezone } from './ai-mode.mjs';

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
 * The cron (UTC, 5 fields) of the watcher: every STALL_STEP_HOURS hours from `window.from` up to the last hour of the window (`always` = from 0), converted from the project zone.
 * @param {{ window: 'always' | { from: number, to: number }, timeZone?: string }} o
 */
export function stallCron({ window, timeZone }) {
  const [from, to] = window === AI_WINDOW_ALWAYS ? [0, 24] : [window.from, window.to];
  const offset = referenceOffsetMin(timeZone);
  const minutes = new Set();
  const hours = new Set();
  for (let h = from; h < to; h += STALL_STEP_HOURS) {
    const utc = (((h * 60 + STALL_MINUTE - offset) % 1440) + 1440) % 1440;
    hours.add(Math.floor(utc / 60));
    minutes.add(utc % 60);
  }
  return `${[...minutes][0]} ${[...hours].sort((a, b) => a - b).join(',')} * * *`;
}
