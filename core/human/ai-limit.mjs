// core/human/ai-limit.mjs — one sentence for a person about the AI limit (T12d, #268). Input = the state from `aiLimitState` (dispatch ledger); the text comes from `locales/<lang>/human.json`.
import { t } from '#core/i18n/index.mjs';

/** "HH:MM" (UTC) of an ISO time, or null. */
export const hhmm = (iso) => (Number.isNaN(Date.parse(iso)) ? null : new Date(iso).toISOString().slice(11, 16));

/**
 * @param {{ state: 'running'|'resting'|'token', resumeAt?: string|null }} ai
 * @param {string} [lang]
 * @returns {{ id: string, text: string }}
 */
export function humanAiLimit(ai, lang) {
  if (ai?.state === 'token') return { id: 'token', text: t('human.ai.token', {}, lang) };
  if (ai?.state === 'resting') {
    const time = hhmm(ai.resumeAt);
    return { id: 'resting', text: time ? t('human.ai.resting', { time }, lang) : t('human.ai.restingNoTime', {}, lang) };
  }
  if (ai?.state === 'running') return { id: 'running', text: t('human.ai.running', {}, lang) };
  return { id: 'unknown', text: t('human.ai.unknown', {}, lang) }; // no evidence = no claim (T12d2, #305)
}
