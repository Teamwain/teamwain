// core/human/status.mjs — one sentence for a person from the state of an issue / PR (T10g, issue #257).
// The tokens come from the registry of core/protocol (read-only here): every language variant and the project's own labels are understood, nothing is written.
import { accepts } from '#core/protocol/tokens.mjs';
import { t } from '#core/i18n/index.mjs';
import { ESTIMATE_STEP_MINUTES, MIN_ESTIMATE_SAMPLES } from './constants.mjs';

/** Queue states in the order they win when an issue carries more than one label (the later the stage, the more it says). */
export const STATE_ORDER = Object.freeze(['slouceno', 'blokovano', 'bezi', 'review', 'pripraveno', 'veFronte', 'navrh']);
/** State id -> key of the human sentence in `locales/<lang>/human.json`. */
const KEYS = Object.freeze({ slouceno: 'merged', blokovano: 'blocked', bezi: 'running', review: 'review', pripraveno: 'ready', veFronte: 'queued', navrh: 'draft' });

/** The queue state (`bezi`, `review`, ...) named by a list of label names, or `null`. @param {string[]} labels @param {object} [wq] project data `deploy/work-queue.json` */
export function stateOf(labels, wq) {
  const have = new Set((labels ?? []).map((l) => String(l?.name ?? l).toLowerCase()));
  return STATE_ORDER.find((s) => accepts(`label.${s}`, wq).some((a) => have.has(a.toLowerCase()))) ?? null;
}

/**
 * Estimate in minutes from the durations (minutes) of earlier finished runs: the median rounded UP to the step; `null` with fewer than MIN_ESTIMATE_SAMPLES usable values.
 * @param {number[]} [durations]
 */
export function estimateMinutes(durations) {
  const d = (Array.isArray(durations) ? durations : []).filter((x) => typeof x === 'number' && Number.isFinite(x) && x > 0).sort((a, b) => a - b);
  if (d.length < MIN_ESTIMATE_SAMPLES) return null;
  const mid = d.length % 2 ? d[(d.length - 1) / 2] : (d[d.length / 2 - 1] + d[d.length / 2]) / 2;
  return Math.max(ESTIMATE_STEP_MINUTES, Math.ceil(mid / ESTIMATE_STEP_MINUTES) * ESTIMATE_STEP_MINUTES);
}

/**
 * @param {{ labels?: any[], closed?: boolean, merged?: boolean, url?: string, history?: number[], wq?: object }} item an issue / PR (`merged` = a merged PR; `url` = where "tap here" leads)
 * @param {string} [lang]
 * @returns {{ id: string, state: string|null, text: string, estimateMinutes: number|null, markdown: string }}
 *   `text` = the sentence (with the estimate only while the AI is working), `markdown` = the same with the link when the person has to act.
 */
export function humanStatus(item, lang) {
  const state = item.merged ? 'slouceno' : stateOf(item.labels, item.wq);
  const id = state ? KEYS[state] : item.closed ? 'closed' : 'unknown';
  const base = t(`human.status.${id}`, {}, lang);
  const minutes = state === 'bezi' ? estimateMinutes(item.history) : null;
  const text = minutes ? `${base} ${t('human.status.estimate', { minutes }, lang)}` : base;
  // the sentences that ask for an action carry the link (a person taps it); the others are plain text
  const actionable = (id === 'review' || id === 'blocked') && typeof item.url === 'string' && /^https:\/\/\S+$/.test(item.url);
  return { id, state, text, estimateMinutes: minutes, markdown: actionable ? `[${text}](${item.url})` : text };
}
