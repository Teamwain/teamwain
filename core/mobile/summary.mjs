// core/mobile/summary.mjs: one honest summary of all platforms, in human words (T95c1, #912). Pure.
import { t } from '#core/i18n/index.mjs';
import { isBuild, isPlatform } from './constants.mjs';
import { STATE, STATES } from './states.mjs';

const isShared = (row) => row.reason === 'sharedFailed';

/** One platform: a missing or unknown state is `nezname`; zero tests that ran = a failure, whatever the build says. */
function rowOf(platform, given) {
  const state = STATES.includes(given?.state) ? given.state : STATE.unknown;
  if (state === STATE.unknown && given?.reason === 'sharedFailed') return { platform, state, reason: given.reason, ...(given.url ? { url: given.url } : {}) };
  if (given?.testsRun === 0) return { platform, state: STATE.failed, reason: 'noTests' };
  return { platform, state, testsKnown: Number.isSafeInteger(given?.testsRun) && given.testsRun > 0 };
}

/**
 * @param {{ required: string[], platforms: Record<string, { state: string, reason?: string, url?: string, testsRun?: number }> }} o `required` = every platform the project has
 * @returns {{ done: boolean, failed: string[], unknown: string[], sharedFailed: boolean, rows: object[] }} `done` only when EVERY required platform is out and its tests really ran;
 *   `sharedFailed` = the one build of all platforms failed and nobody knows which part
 */
export function summarize({ required, platforms }) {
  if (!Array.isArray(required) || required.length === 0 || !required.every(isPlatform)) throw new TypeError('summarize needs the platforms of the project');
  const rows = [...new Set(required)].map((p) => rowOf(p, platforms?.[p]));
  const at = (state) => rows.filter((r) => r.state === state).map((r) => r.platform);
  return { done: rows.every((r) => r.state === STATE.live && r.testsKnown), failed: at(STATE.failed), unknown: at(STATE.unknown), sharedFailed: rows.some(isShared), rows };
}

function rowText(row, lang) {
  if (!isShared(row)) return t(`mobile.${row.platform}.${row.reason ?? row.state}`, {}, lang);
  return row.url ? t('mobile.sharedFailedLink', { url: row.url }, lang) : t('mobile.sharedFailed', {}, lang);
}

/** The summary as sentences, one for each platform: "Android je u testerů. iPhone se nepodařilo sestavit." A failed shared build is said once. */
export const summaryText = (summary, lang) => [...new Set(summary.rows.map((r) => rowText(r, lang)))].join(' ');

/** The build number for a person before the tap; an unknown one is said, never guessed. */
export const buildText = (platform, build, lang) => t(`mobile.build.${isBuild(build) ? 'known' : 'unknown'}`, { platform: t(`mobile.name.${platform}`, {}, lang), build }, lang);

/** The question of `nextVersion` for one platform, for a person. */
export const questionText = (platform, code, lang) => t(`mobile.question.${code}`, { platform: t(`mobile.name.${platform}`, {}, lang) }, lang);
