// core/intake/xlsx/describe.mjs — the structured result as sentences for a person (T73a). Strings of the file are already cleaned (clean.mjs).
import { say } from './texts.mjs';

/** @param {object} book result of `readExcel` @param {string} [lang] a language of TEXTS, another = English */
export function describeExcel(book, lang = 'en') {
  const { head, sheets, names, links, macros, tail } = describeParts(book, lang);
  return [...head, ...sheets.flatMap((lines) => ['', ...lines]), '', ...names, ...links, ...macros, ...tail].join('\n');
}

/** The same sentences in groups of lines; private.mjs cuts between them and says some of them in its own words (`t`). */
export function describeParts(book, lang, t = (key, vars) => say(lang, key, vars)) {
  const quote = (text) => t('quote', { text });
  const head = [t('intro'), t('sheets', { n: book.sheets.length })];
  const cuts = new Set();
  const sheets = book.sheets.map((s) => {
    const out = [t('sheet', { name: s.name, hidden: s.hidden ? t('hidden') : '', cols: s.cols, rows: s.rows })];
    const label = (c) => (c.name ? quote(c.name) : t('column', { letter: c.letter }));
    if (s.columns.length && !s.headerRow) out.push(t('noHeader'));
    if (s.columns.length) out.push(t('columns', { list: s.columns.map((c) => `${label(c)} (${t(`type.${c.type}`)}${c.computed ? `, ${t('computed')}` : ''})`).join(', ') }));
    for (const row of s.samples.slice(0, 1)) out.push(t('sample', { list: row.map((v) => (v === null ? '—' : typeof v === 'string' ? quote(v) : t(`kind.${v.placeholder}`))).join(', ') }));
    for (const f of s.formulas) out.push(t('formula', { cell: f.cell, n: f.count, formula: f.example }));
    for (const o of s.overwritten ?? []) out.push(t('overwritten', { letter: o.letter, of: o.of, n: o.count, cell: o.cell }));
    for (const v of s.validations) {
      const what = v.values.length ? v.values.map(quote).join(', ') : v.options ? t('options', { n: v.options }) : `\`=${v.source}\``;
      out.push(v.type === 'list' ? t('list', { range: v.range, what }) : t('check', { range: v.range, type: v.type }));
    }
    for (const b of s.buttons) out.push(t('button', { label: b.label ? quote(b.label) : '', macro: b.macro }).replace(/ {2,}/g, ' '));
    s.cut.forEach((c) => cuts.add(t(`cut.${c}`)));
    return out;
  });
  const names = book.names.map((n) => t('name', { name: n.name, ref: n.ref, hidden: n.hidden ? t('hidden') : '' }));
  const links = book.externalLinks.map((name) => t('link', { name }));
  if (book.connections) links.push(t('connections'));

  const does = (list) => (list.length ? list.map((d) => t(`does.${d}`)).join(', ') : t('nothing'));
  const macros = [], tail = [];
  const { status, modules } = book.macros;
  if (status === 'none') macros.push(t('noMacros'));
  else if (status !== 'ok') macros.push(t(status));
  else {
    for (const m of modules) {
      if (!m.procedures.length) macros.push(t('module', { name: m.name, does: does(m.does) }));
      for (const p of m.procedures) macros.push(t('macro', { name: p.name, event: p.event ? t('event') : '', does: does(p.does) }));
    }
    tail.push(t('macroNote'));
  }
  const unread = [...new Set([...book.unread.map((u) => t(`unread.${u}`)), ...cuts])];
  if (unread.length) tail.push(t('unread', { list: unread.join(', ') }));
  if (!book.valuesIncluded) tail.push(t('valuesHidden'));
  return { head, sheets, names, links, macros, tail };
}
