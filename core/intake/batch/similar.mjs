// core/intake/batch/similar.mjs — which files are the same form filled in again (T100e, #1120): 23 orders are described once, with what differs between them.
import { plain, rawOf } from '../xlsx/raw.mjs';
import { LIMITS } from '../xlsx/limits.mjs';
import { BATCH } from './limits.mjs';

const LABEL = /^([^:：]{2,40})[:：]/u;
/** What stays of a line when the values are taken out: its label, or its words without digits and hidden things. `cells` = pieces of findPeople. */
function skeleton(cells) {
  const text = cells.map((c) => c.map((p) => (typeof p === 'string' ? p : '□')).join('')).join('\t');
  return plain((LABEL.exec(text)?.[1] ?? text).replace(/\d+(?:[.,:/ -]\d+)*/g, '#')).replace(/\s+/g, ' ').trim();
}
/** Is there anything but digits and signs in it? A bare number says nothing about the form. */
const tells = (s) => /\p{L}{2}/u.test(s);

function markOf(doc, found) {
  if (doc.book) return new Set(rawOf(doc.book).sheets.flatMap((s, i) => [...(s.firstRow.size ? s.firstRow : s.titles).values()].filter((t) => t.trim()).map((t) => `${i}/${plain(t)}`)));
  return new Set(found.map(skeleton).filter(tells));
}
const share = (a, b) => { let same = 0; for (const x of a) if (b.has(x)) same++; return same / (a.size + b.size - same || 1); };

/** @param {object[]} docs @param {object[]} found findPeople of each document, null for a table @returns {number[][]} groups of indexes in the order of the files, the first of each stands for the others */
export function groupsOf(docs, found) {
  const marks = docs.map((d, i) => markOf(d, found[i])), groups = [];
  docs.forEach((doc, i) => {
    const mine = groups.find(([first]) => docs[first].kind === doc.kind && marks[i].size > 1 && share(marks[first], marks[i]) >= (doc.book ? BATCH.similarTable : BATCH.similar)
      && (!doc.book || docs[first].book.sheets.length === doc.book.sheets.length));
    if (mine) mine.push(i); else groups.push([i]);
  });
  return groups;
}

/** The values behind the same label in every document of a group. @param {Array<Array<{ label: string, value: string }>>} filled for each document @returns {{ label: string, values: string[] }[]} only those that differ */
export function differences(filled) {
  const byLabel = new Map();
  filled.forEach((pairs, i) => pairs.forEach(({ label, value }) => {
    const key = plain(label);
    if (!byLabel.has(key)) byLabel.set(key, { label, values: Array(filled.length).fill('') });
    const own = byLabel.get(key);
    if (!own.values[i]) own.values[i] = value;
  }));
  return [...byLabel.values()].map(({ label, values }) => ({ label, values: [...new Set(values.filter(Boolean))], in: values.filter(Boolean).length }))
    .filter((d) => d.in > 1 && d.values.length > 1);
}
/** "Číslo zakázky: 2026-014", or the label in one cell and the value in the next. `cells` = shown texts of a line. */
export function pairsOf(lines) {
  return lines.flatMap((cells) => cells.flatMap((cell, c) => {
    const m = /^([^:：]{2,40}?)\s*[:：]\s*(.*)$/u.exec(cell);
    const value = m && (m[2] || cells.slice(c + 1).find(Boolean));
    return m && /\p{L}{2}/u.test(m[1]) && value ? [{ label: m[1].trim(), value }] : [];
  }));
}

/** The form of a shown line: its label, or its words without numbers. */
const formOf = (line) => plain((LABEL.exec(line)?.[1] ?? line).replace(/\d+(?:[.,:/ -]\d+)*/g, '#')).replace(/\s+/g, ' ').trim();
/**
 * What the first file of a group does not say about the others. A line is left out only when the first file has the same one, or when it is just a label with a value that stands among the differences.
 * @param {string[][][]} filled shown lines of each document, the first one first @param {{ label: string, values: string[] }[]} told the differences that are written out
 * @returns {Record<'extra' | 'lacks', Array<{ line: string, files: number[] }>>} `files` = places in the group; new kinds of lines first, then the same ones with other numbers, the files by turns
 */
export function unlike(filled, told) {
  const values = new Map(told.map((d) => [plain(d.label), new Set(d.values.filter((v) => v.length <= LIMITS.textChars))]));
  const lineOf = (cells) => cells.filter(Boolean).join(' · '), lists = filled.map((lines) => lines.map(lineOf)), [first] = lists;
  const isTold = (cells) => { const pairs = pairsOf([cells]); return pairs.length === 1 && cells.filter(Boolean).length <= 2 && !!values.get(plain(pairs[0].label))?.has(pairs[0].value); };
  const forms = lists.map((lines) => new Set(lines.map(formOf))), extra = new Map(), lacks = new Map();
  const put = (map, line, file, rank) => { if (!map.has(line)) map.set(line, { line, files: [], rank }); const { files } = map.get(line); if (files.at(-1) !== file) files.push(file); };
  lists.forEach((lines, file) => {
    if (!file) return;
    const same = new Map();
    for (const line of first) same.set(line, (same.get(line) ?? 0) + 1);
    let turn = 0;
    lines.forEach((line, n) => {
      if (same.get(line)) { same.set(line, same.get(line) - 1); return; }
      if (!isTold(filled[file][n])) put(extra, line, file, (forms[0].has(formOf(line)) ? 1e6 : 0) + turn++);
    });
    for (const line of new Set(first)) if (!forms[file].has(formOf(line))) put(lacks, line, file, 0);
  });
  const sorted = (map) => [...map.values()].sort((a, b) => a.rank - b.rank);
  return { extra: sorted(extra), lacks: sorted(lacks) };
}
