// core/intake/batch/links.mjs — what the files have in common (T100e, #1120): the same numbers or names in columns of tables and in documents. A finding of a program, so the text calls it one and never a fact.
import { plain, rawOf } from '../xlsx/raw.mjs';
import { BATCH } from './limits.mjs';

const norm = (v) => plain(String(v)).replace(/\s+/g, ' ').trim();
/** A number of an order, a code of a part: letters and digits together or parts joined by a sign. No date, no price, no year. */
const CODE = /(?<![\p{L}\p{N}.,/-])(?=[\p{L}\p{N}/_-]*\d{2})(?:[\p{L}\p{N}]+(?:[-/_][\p{L}\p{N}]+)+|\p{L}{1,5}\d{3,}|\d{4,12})(?![\p{L}\p{N}]|[.,/-]\d)/gu;
const isDate = (v) => /^(?:\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|\d{4}[/-]\d{1,2}[/-]\d{1,2}|(?:19|20)\d\d|\d{1,2}[/-](?:19|20)\d\d)$/.test(v);
const isCode = (v) => { CODE.lastIndex = 0; const m = CODE.exec(v); CODE.lastIndex = 0; return !!m && m[0] === v && !isDate(v); };
const NOT_LINKED = new Set(['amount', 'count', 'percent', 'date', 'boolean', 'email', 'phone']);

/** The places in one table that may link: columns with their values. */
function placesOfTable(doc, at) {
  const raw = rawOf(doc.book);
  return doc.book.sheets.flatMap((s, i) => s.columns.filter((c) => !c.computed && !NOT_LINKED.has(c.kind) && !['money', 'percent', 'date', 'boolean', 'empty'].includes(c.type)).map((c) => ({
    doc: at, sheet: i, letter: c.letter, title: raw.sheets[i].titles.get(c.letter) ?? '', values: new Map([...(raw.sheets[i].values?.get(c.letter) ?? [])].map((v) => [norm(v), ''])),
  })));
}

/** The places in one document: for each label its codes and names. `lines` = pieces of findPeople, `shown(piece)` = the text the AI gets for a hidden one. */
function placesOfDocument(lines, at, shown) {
  const places = new Map();
  const put = (label, value, text) => {
    const key = plain(label);
    if (!places.has(key)) places.set(key, { doc: at, label, values: new Map() });
    places.get(key).values.set(norm(value), text);
  };
  for (const cells of lines) {
    let label = '';
    for (const pieces of cells) for (const p of pieces) {
      if (typeof p !== 'string') { put(label, p.as ?? p.value, shown(p)); continue; }
      let from = 0;
      for (const m of p.matchAll(CODE)) {
        const before = p.slice(from, m.index).replace(/[:：#]|\s(?:č|no|nr|n°|nº)\.?\s*$/giu, ' ').trim();
        if (/\p{L}{2}/u.test(before)) label = before.split(/[.,;–—]/).at(-1).trim().split(/\s+/).slice(-4).join(' ');
        if (!isDate(m[0])) put(label, m[0], m[0]);
        from = m.index + m[0].length;
      }
      const rest = p.slice(from).replace(/[:：]\s*$/, '').trim();
      if (/\p{L}{2}/u.test(rest)) label = rest.split(/[.,;–—]/).at(-1).trim().split(/\s+/).slice(-4).join(' ');
    }
  }
  return [...places.values()];
}

/** Are two places about the same thing? Two columns need more of the same values than a number of an order in a document does. */
function common(a, b) {
  const [few, many] = a.values.size <= b.values.size ? [a, b] : [b, a];
  const same = [...few.values.keys()].filter((v) => v.length > 2 && many.values.has(v));
  if (!same.length) return [];
  if (a.label !== undefined || b.label !== undefined) return same.filter((v) => isCode(v) || a.values.get(v) || b.values.get(v));
  const codes = same.filter(isCode).length;
  return (codes >= 2 && same.length * 2 >= few.values.size) || (codes >= 3 && same.length * 5 >= few.values.size) || (same.length >= 5 && same.length * 2 >= few.values.size) ? same : [];
}

/**
 * @param {object[]} docs @param {object[]} found findPeople of each document, null for a table @param {(piece: object) => string} shown @param {number[][]} groups files that look the same: what only those share is a part of the form, no link
 * @returns {Array<{ places: object[], count: number, example: string }>} places joined by the same values, the ones in most files first; `example` = a value the AI sees in a document anyway, '' = none
 */
export function linksOf(docs, found, shown, groups) {
  const places = docs.flatMap((d, i) => (d.book ? placesOfTable(d, i) : placesOfDocument(found[i], i, shown))).filter((p) => p.values.size);
  const group = places.map((_, i) => i), rootOf = (i) => { while (group[i] !== i) i = group[i]; return i; };
  const values = new Map(); // number of a place -> the values it shares
  const holders = new Map(); // value -> places with it: only places that share something are compared
  places.forEach((p, i) => { for (const v of p.values.keys()) {
    if (!holders.has(v)) holders.set(v, []);
    const list = holders.get(v);
    if (list.length < BATCH.linkPlaces || places[list.at(-BATCH.linkPlaces)].doc !== p.doc) list.push(i); // the places of one file follow each other
  } });
  const pairs = new Set([...holders.values()].flatMap((list) => list.flatMap((i, n) => list.slice(n + 1).filter((j) => places[i].doc !== places[j].doc).map((j) => `${i}/${j}`))));
  for (const pair of pairs) {
    const [i, j] = pair.split('/').map(Number);
    const same = common(places[i], places[j]);
    if (!same.length) continue;
    for (const k of [i, j]) values.set(k, new Set([...(values.get(k) ?? []), ...same]));
    group[rootOf(j)] = rootOf(i);
  }
  const clusters = new Map();
  for (const i of values.keys()) { const r = rootOf(i); clusters.set(r, [...(clusters.get(r) ?? []), i]); }
  const groupOf = (doc) => groups.findIndex((g) => g.includes(doc));
  return [...clusters.values()].filter((list) => new Set(list.map((i) => groupOf(places[i].doc))).size > 1).map((list) => {
    const shared = new Set(list.flatMap((i) => [...values.get(i)])), own = list.sort((a, b) => a - b).map((i) => places[i]);
    const example = own.filter((p) => p.label !== undefined).flatMap((p) => [...p.values]).find(([v, text]) => shared.has(v) && text)?.[1] ?? '';
    return { places: own, count: shared.size, example, files: new Set(own.map((p) => p.doc)).size };
  }).sort((a, b) => b.files - a.files || b.count - a.count).slice(0, BATCH.links);
}
