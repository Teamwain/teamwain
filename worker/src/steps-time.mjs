// worker/src/steps-time.mjs — T92q (#1048): how long the steps of one person are kept, and the weeks. Pure.
const DAY_MS = 86_400_000;
export const KEEP_DAYS = 365;
/** An invitation accepted before this moment is not measured any more and its rows are added up. */
export const sinceOf = (nowMs) => new Date(nowMs - KEEP_DAYS * DAY_MS).toISOString();
/** Monday (UTC) of the week of a time, YYYY-MM-DD. */
export function weekOf(time) {
  const at = new Date(time);
  return new Date(at.getTime() - ((at.getUTCDay() + 6) % 7) * DAY_MS).toISOString().slice(0, 10);
}
