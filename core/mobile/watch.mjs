// core/mobile/watch.mjs: after the tag, reads the checks of the build service until every platform is decided or the time is over (T95c2, #924). It starts, repeats and sends nothing.
import { stateFromChecks } from './checks.mjs';
import { STATE } from './states.mjs';

export const POLL_MS = 60_000;
const DONE = [STATE.testers, STATE.draft, STATE.failed];
/** Answers that more waiting cannot change. */
const FINAL_REASONS = ['sharedFailed', 'noDelivery', 'unclear', 'tagMoved', 'notConfigured'];
/** Nothing more will come for this platform. */
export const isDecided = (r) => DONE.includes(r.state) || (r.state === STATE.unknown && FINAL_REASONS.includes(r.reason));
const notStarted = (r) => r.state === STATE.unknown && r.reason === 'noCheck';

/**
 * @param {object} o
 * @param {() => Promise<{ checks: object[], tagSha: string|null }>} o.read the present state on GitHub; a failed reading is tried again
 * @param {(platforms: string[]) => Promise<void>} o.onNotStarted called at most once, when a reading made after `startMinutes` still shows no check of a platform
 * @returns {Promise<Record<string, { state: string, reason?: string, url?: string }>>} each platform on its own; undecided at the end = `nezname`
 */
export async function watchBuild({ read, release, settings, onNotStarted, now = Date.now, sleep = (ms) => new Promise((r) => { setTimeout(r, ms); }) }) {
  const begin = now();
  const minutes = () => (now() - begin) / 60_000;
  let rows = Object.fromEntries(settings.platforms.map((p) => [p, { state: STATE.unknown, reason: 'noRead' }]));
  let told = false;
  let lost = 0;
  for (;;) {
    let fresh = false;
    try {
      const { checks, tagSha } = await read();
      rows = Object.fromEntries(settings.platforms.map((platform) => [platform, stateFromChecks({ checks, platform, release: { ...release, tagSha }, settings: settings.service })]));
      // one reading right after the creation may still miss the tag, so a missing tag counts only when it is seen twice in a row; a tag on another commit is certain at once
      lost = tagSha === null ? lost + 1 : 0;
      fresh = true;
    } catch { /* the next round reads again */ }
    if (Object.values(rows).every(isDecided) && lost !== 1) return rows;
    const missing = settings.platforms.filter((p) => notStarted(rows[p]));
    if (fresh && !told && missing.length && minutes() >= settings.startMinutes) { told = true; await onNotStarted(missing); }
    if (minutes() >= settings.watchMinutes) return Object.fromEntries(Object.entries(rows).map(([p, r]) => [p, isDecided(r) ? r : { state: STATE.unknown, reason: r.reason ?? r.state }]));
    await sleep(POLL_MS);
  }
}
