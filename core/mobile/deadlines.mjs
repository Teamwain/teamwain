// core/mobile/deadlines.mjs: dates from which a store refuses older apps (T95c1, #912). Only dates read on the official page (`source`) on the day `verified` get here.
// `from` = YYYY-MM-DD, or YYYY-MM when the store gives only the month (counted from its first day).
export const DEADLINES = Object.freeze([
  { id: 'google-api-36', platform: 'android', from: '2026-08-31', requires: 'target API level 36 (new apps and updates of phone apps)', source: 'https://developer.android.com/google/play/requirements/target-sdk', verified: '2026-12-23' },
  { id: 'google-16kb', platform: 'android', from: '2027-02-01', requires: '16 KB memory pages (updates of apps targeting API level 35+)', source: 'https://developer.android.com/guide/practices/page-sizes', verified: '2026-12-23' },
  { id: 'apple-sdk-27', platform: 'ios', from: '2027-04', requires: 'built with the iOS 27 SDK or later', source: 'https://developer.apple.com/news/?id=k1mtkt1k', verified: '2026-12-23' },
].map(Object.freeze));

const DAY_MS = 86_400_000;

/** Deadlines of a platform that already apply or start within `days`, the earliest first. `now` = a Date. */
export function deadlinesFor({ platform, now, days = 120 }) {
  const until = now.getTime() + days * DAY_MS;
  return DEADLINES.filter((d) => d.platform === platform && Date.parse(d.from) <= until)
    .map((d) => ({ ...d, applies: Date.parse(d.from) <= now.getTime() }))
    .sort((a, b) => Date.parse(a.from) - Date.parse(b.from));
}
