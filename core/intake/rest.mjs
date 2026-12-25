// core/intake/rest.mjs — the description that follows the rows of an example (T98d, #1013): the same structured object, with a cap on its length.
// Only for cli.mjs --rows; the preview of the wizard never comes here. What is left out is counted, in the first line of the output and at each sheet.
import { LIMITS } from './xlsx/limits.mjs';

const SHEET_LISTS = ['columns', 'formulas', 'validations', 'buttons'];
const SAID = { columns: 'columns', formulas: 'formulas', validations: 'input checks', buttons: 'buttons', names: 'named ranges', externalLinks: 'links', modules: 'macro modules', procedures: 'macros', sources: 'cut macro sources (marked with …)' };

/** The first items that fit into `cap` characters together. */
function firstOf(items, cap) {
  let sum = 0;
  const end = items.findIndex((item) => (sum += JSON.stringify(item).length) > cap);
  return end < 0 ? items : items.slice(0, end);
}

/** The object with every list at most `max` characters long. The sheets themselves, their names and sizes always stay. */
function shorten(book, max) {
  const left = {};
  const say = (kind, n, own) => { for (const to of own ? [left, own] : [left]) to[kind] = (to[kind] ?? 0) + n; };
  const list = (kind, items, cap, own) => {
    const kept = firstOf(items, cap);
    if (kept.length < items.length) say(kind, items.length - kept.length, own);
    return kept;
  };
  const sheets = book.sheets.map((s) => {
    const leftOut = {};
    const lists = Object.fromEntries(SHEET_LISTS.map((k) => [k, list(k, s[k], max, leftOut)]));
    return { ...s, ...lists, ...(Object.keys(leftOut).length && { leftOut }) };
  });
  const part = Math.floor(max / 4); // one module may not push the others out
  const kept = list('modules', book.macros.modules.map((m) => ({
    ...m, procedures: firstOf(m.procedures, part), ...(m.source?.length > part && { source: `${m.source.slice(0, part)}…` }),
  })), max);
  kept.forEach((m, i) => { // only what is shown is counted as shortened
    const was = book.macros.modules[i];
    if (m.procedures.length < was.procedures.length) say('procedures', was.procedures.length - m.procedures.length);
    if (m.source !== was.source) say('sources', 1);
  });
  return { left, value: { ...book, sheets, names: list('names', book.names, max), externalLinks: list('externalLinks', book.externalLinks, max), macros: { ...book.macros, modules: kept } } };
}

/** @returns {{ text: string, missing: string[] }} the object without the rows and the samples (they stand above it), at most LIMITS.restChars; `missing` = for the first line */
export function restText(book) {
  const whole = { ...book, sheets: book.sheets.map(({ table, samples, ...s }) => s) };
  const text = JSON.stringify(whole, null, 2);
  if (text.length <= LIMITS.restChars) return { text, missing: [] };
  for (let max = LIMITS.restChars; ; max = Math.floor(max * 0.8)) {
    const { left, value } = shorten(whole, max);
    const short = JSON.stringify(value); // without indentation more of it fits
    if (short.length > LIMITS.restChars && max > 0) continue;
    const parts = Object.entries(left).map(([kind, n]) => `${n} ${SAID[kind]}`);
    return { text: short, missing: parts.length ? [`in the description under the rows: ${parts.join(', ')}`] : [] };
  }
}
