// core/models/eol-text.mjs - T40 (#495): the human sentence of one ending model and the ONE "model ends" issue (the card "Waiting for you" of the dashboard lists it by its label). Pure.
import { WAITING_LABEL } from '#core/human/constants.mjs';
import { t } from '#core/i18n/index.mjs';
import { LEVEL } from './eol.mjs';

export const MODEL_EOL_LABEL = 'teamwain:model-eol';
export const MODEL_EOL_LABEL_COLOR = 'fbca04';
/** Hidden first line: how the weekly run finds its own issue again - one issue, never a new one per run. */
export const MODEL_EOL_MARKER = '<!-- teamwain-model-eol v1 -->';
export const MAX_ISSUE_ITEMS = 30;

/** "Change model X to Y in <where>" in the language; `tr` = a translator (doctor) or omitted (then `lang`). */
export function eolLine(item, { tr, lang } = {}) {
  const say = tr ?? ((k, v) => t(k, v, lang));
  const key = `models.line.${item.level === LEVEL.expired ? 'expired' : 'soon'}${item.replacement ? '' : 'NoRepl'}`;
  return say(key, { model: item.model, where: item.where, endsOn: item.endsOn, days: item.days, replacement: item.replacement ?? '' });
}

/** @returns {{ title: string, body: string }} the issue for the given findings (never empty: callers close the issue instead). */
export function eolIssue(items, lang) {
  const list = items.slice(0, MAX_ISSUE_ITEMS).map((i) => `- ${eolLine(i, { lang })}${i.source ? ` ([${t('models.issue.source', {}, lang)}](${i.source}))` : ''}`);
  const body = [MODEL_EOL_MARKER, t('models.issue.intro', {}, lang), '', ...list, '', t('models.issue.after', {}, lang), ''].join('\n');
  return { title: t('models.issue.title', {}, lang), body };
}

/**
 * What the weekly run does with its issue.
 * @param {{ issues: { number: number, state: string, title: string, body: string }[], items: object[], lang: string }} o `issues` = ours (marker), newest first
 * @returns {{ action: 'none' } | { action: 'create'|'update', number?: number, title: string, body: string } | { action: 'close', number: number, comment: string }}
 */
export function planModelEol({ issues, items, lang }) {
  const open = issues.find((i) => i.state === 'open');
  if (items.length === 0) return open ? { action: 'close', number: open.number, comment: t('models.issue.closed', {}, lang) } : { action: 'none' };
  const made = eolIssue(items, lang);
  if (!open) return { action: 'create', ...made };
  return open.title === made.title && open.body === made.body ? { action: 'none' } : { action: 'update', number: open.number, ...made };
}

export const ISSUE_LABELS = [MODEL_EOL_LABEL, WAITING_LABEL];
