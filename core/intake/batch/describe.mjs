// core/intake/batch/describe.mjs — many files -> one text for the AI (T100e, #1120). Tables are described by private.mjs, documents go with their text; names and contacts are hidden in both,
// one thing has one label in all the files, else the AI could not tell that they belong together. Files that look the same are described once. Browser and Node; nothing is sent.
import { cleaner } from '../xlsx/clean.mjs';
import { LIMITS } from '../xlsx/limits.mjs';
import { fingerprint, plain, rawOf } from '../xlsx/raw.mjs';
import { knownHeader } from '../xlsx/cells.mjs';
import { TEXTS, say } from '../xlsx/texts.mjs';
import { redactSecrets } from '../../redact/index.mjs';
import { NOT_SHARED, privateDescription } from '../private.mjs';
import { BATCH } from './limits.mjs';
import { linksOf } from './links.mjs';
import { findPeople, smallWords } from './people.mjs';
import { DATE } from './shapes.mjs';
import { differences, groupsOf, pairsOf, unlike } from './similar.mjs';
import { cover, finder, spreads } from './spread.mjs';
import { commonWord, firstName, labelKind } from './vocabulary.mjs';

/** Names of kinds, the same in every language. */
export const KINDS = Object.freeze({ excel: 'Excel', csv: 'CSV', word: 'Word', pdf: 'PDF', text: 'TXT' });
const keyOf = (v) => plain(String(v)).replace(/\s+/g, ' ').trim();
const lengthOf = (lines) => lines.reduce((n, l) => n + l.length + 1, 0);
function take(lines, room) {
  let n = 0;
  for (let size = 0; n < lines.length && (size += lines[n].length + 1) <= room;) n++;
  return lines.slice(0, n);
}
/** Room shared fairly: who needs less than an equal part gets all of it, the others share the rest. */
export function fairShares(needs, room) {
  const shares = needs.map(() => 0);
  let open = needs.map((_, i) => i), rest = Math.max(0, room);
  while (open.length) {
    const equal = Math.floor(rest / open.length), small = open.filter((i) => needs[i] <= equal);
    if (!small.length) { for (const i of open) shares[i] = equal; break; }
    for (const i of small) { shares[i] = needs[i]; rest -= needs[i]; }
    open = open.filter((i) => needs[i] > equal);
  }
  return shares;
}

const NAME_DIGITS = 7; // more of them than a date and a number of an order have
/** May the name of a file be shown without asking? Only when every word of it is an ordinary one, and nothing in it would be hidden in a text either; a name writes "_", "-" or "." for a space. */
function plainName(name, find) {
  const own = name.replace(/\.[a-z0-9]{1,5}$/i, ''), ways = [own, own.replace(/_/g, ' '), own.replace(/[_.-]+/g, ' '), own.replace(/_/g, '/')];
  if (!own.split(/[^\p{L}\p{M}]+/u).filter(Boolean).every((w) => commonWord(w) || knownHeader(w))) return false;
  if (ways.some((v) => find(v).length || findPeople([v], new Set()).flat(2).some((p) => typeof p !== 'string'))) return false;
  return own.replace(DATE, ' ').replace(/(?<!\d)20\d\d[01]\d[0-3]\d(?!\d)/g, ' ').replace(/\D/g, '').length <= NAME_DIGITS;
}
/** The words of our own sentences: a hidden value made only of them says nothing there. */
const ownWords = (lang) => new Set(Object.entries(TEXTS[lang] ?? TEXTS.en).filter(([k]) => !k.startsWith('error.')).flatMap(([, v]) => plain(v.replace(/\{\w+\}/g, ' ')).match(/[\p{L}\p{N}]+/gu) ?? []));

/** "Převzala Jana Nováková" holds the name "Jana Nováková" that stands alone elsewhere: then it is that name and the word before it, else one person would have two labels. */
function splitNames(found) {
  const names = found.flatMap((lines) => (lines ?? []).flat(2)).filter((p) => p.kind === 'name').map((p) => p.value);
  const whole = new Set(names.filter((v) => /\p{L}[ \u00a0]+\p{L}/u.test(v)));
  /** The shortest known name at the start or the end of a value; looked up, not compared with every other name. */
  const nameIn = (value) => [...value.matchAll(/ /g)].flatMap(({ index }) => [value.slice(0, index), value.slice(index + 1)]).filter((v) => whole.has(v)).sort((a, b) => a.length - b.length)[0];
  const parts = new Map(names.map((value) => {
    const name = nameIn(value);
    if (!name) return [value, null];
    const rest = value.endsWith(` ${name}`) ? [value.slice(0, -name.length - 1), ' ', name] : [name, ' ', value.slice(name.length + 1)];
    return [value, rest.map((v) => (v === ' ' ? v : { kind: 'name', value: v }))];
  }));
  return found.map((lines) => lines && lines.map((cells) => cells.map((cell) => cell.flatMap((p) => (p.kind === 'name' && parts.get(p.value)) || [p]))));
}

/** Who stands in the cells of a table: everything in a column that says so ("Zákazník"), elsewhere only a first name with a surname. Not shown there, but the same person may stand in a document without a capital letter. */
function peopleOf(book) {
  return rawOf(book).sheets.flatMap((s) => [...(s.values ?? [])].flatMap(([letter, values]) => {
    const title = s.titles.get(letter) ?? '', kind = labelKind(title), list = [...values].map(String).filter((v) => /\p{L}/u.test(v) || kind);
    const found = findPeople(kind ? list.map((v) => `${title.replace(/[:：\t]/g, ' ')}\t${v.replace(/\t/g, ' ')}`) : list.map((v) => v.replace(/\t/g, ' ')), new Set()).flat(2).filter((p) => typeof p !== 'string');
    return kind ? found : found.filter((p) => p.kind === 'name' && / /.test(p.value) && p.value.split(' ').some(firstName));
  }));
}

/** The part that does not depend on what the person uncovers: found once for a set of files. `docs` = results of readFile, each with a `key` of its own that never changes. */
export function prepareBatch(docs, lang) {
  const documents = docs.map((d) => (d.book ? null : d.lines)), small = smallWords(documents.filter(Boolean));
  const first = splitNames(documents.map((lines) => lines && findPeople(lines, small)));
  // what is hidden in one place, also as a name in a table, is hidden wherever it stands
  const values = new Map(), know = (kind, value) => { const key = keyOf(value); if (!values.has(key) && spreads(kind, value)) values.set(key, { kind, value }); };
  for (const lines of first) for (const p of (lines ?? []).flat(2)) if (typeof p !== 'string') know(p.kind, p.value);
  if (documents.some(Boolean)) for (const d of docs) if (d.book) for (const p of peopleOf(d.book)) know(p.kind, p.value);
  const names = docs.map((d) => (d.book && docs.length > 1 ? privateDescription(d.book, { lang }).hidden.filter((h) => !NOT_SHARED.has(h.kind) && keyOf(h.original).length > 1) : []));
  for (const h of names.flat()) know('value', h.original);
  const find = finder([...values.values()].map((v) => v.value)), kindOf = (value) => values.get(keyOf(value)).kind;
  const found = first.map((lines) => lines && lines.map((cells) => cells.map((pieces) => cover(pieces, find, kindOf))));
  const labels = new Map(), counts = {}; // the thing as text -> { id, kind, original, label }
  const add = (kind, original) => {
    const key = keyOf(original);
    if (labels.has(key)) return;
    counts[kind] = (counts[kind] ?? 0) + 1;
    labels.set(key, { id: `${kind}:${fingerprint(key)}`, kind, original, label: say(lang, `hide.${kind}`, { n: counts[kind] }) });
  };
  for (const lines of found) for (const cells of lines ?? []) for (const pieces of cells) for (const p of pieces) if (typeof p !== 'string') add(p.kind, p.as ?? p.value);
  if (docs.length > 1) { // a name hidden in two tables
    const seen = new Map();
    names.forEach((list, i) => { for (const h of list) { const key = keyOf(h.original); if (!seen.has(key)) seen.set(key, { original: h.original, files: new Set() }); seen.get(key).files.add(i); } });
    for (const { original, files } of seen.values()) if (files.size > 1) add('value', original);
  }
  return { docs, lang, found, labels, find, own: ownWords(lang), groups: groupsOf(docs, found), tables: new Map() };
}

/**
 * @param {object} batch prepareBatch @param {{ reveal?: string[], max?: number }} [o] `reveal` = ids of hidden things the person uncovered
 * @returns {{ text: string, hidden: Array<{ id: string, kind: string, original: string, shown: string, doc?: number }>, left: string[] }} `hidden` as in private.mjs, uncovered ones too; `doc` = the only file it is in,
 *   a name in more of them is there once and is uncovered in all. `left` = what did not fit, as the text says it
 */
export function describeBatch({ docs, lang, found, labels, find, own, groups: alike, tables }, { reveal = [], max = docs.length > 1 ? BATCH.allChars : BATCH.oneChars } = {}) {
  const phrase = (key, vars) => say(lang, key, vars), wanted = new Set(reveal), clean = cleaner(redactSecrets);
  const ownIds = (doc) => reveal.filter((id) => id.startsWith(`${doc.key}|`)).map((id) => id.slice(doc.key.length + 1));
  const sharedIds = [...labels.values()].filter((l) => wanted.has(l.id));
  const labelOf = (original) => labels.get(keyOf(original))?.label ?? '';
  /** One table; a shared name that was uncovered is uncovered in it too. */
  const table = (doc, room) => { // only a table that something changed for is described again
    const what = JSON.stringify([doc.key, room, ownIds(doc), sharedIds.map((l) => l.id)]);
    if (!tables.has(what)) tables.set(what, tableNow(doc, room));
    return tables.get(what);
  };
  const tableNow = (doc, room) => {
    const o = { lang, max: room, shared: labelOf }, covered = privateDescription(doc.book, { ...o, reveal: ownIds(doc) });
    if (!sharedIds.length) return covered;
    const open = new Set(sharedIds.map((l) => keyOf(l.original))), ids = covered.hidden.filter((h) => !NOT_SHARED.has(h.kind) && open.has(keyOf(h.original))).map((h) => h.id);
    return ids.length ? privateDescription(doc.book, { ...o, reveal: [...ownIds(doc), ...ids] }) : covered;
  };
  if (docs.length === 1 && docs[0].book) {
    const { text, hidden, left } = table(docs[0], max);
    return { text, left, hidden: hidden.map((h) => ({ ...h, id: `${docs[0].key}|${h.id}`, doc: 0 })) };
  }

  const shown = (p) => { const l = labels.get(keyOf(p.as ?? p.value)); return wanted.has(l.id) ? p.value : l.label; };
  const cellsOf = (line) => line.map((pieces) => clean(pieces.map((p) => (typeof p === 'string' ? p : shown(p))).join(''), LIMITS.sourceChars, true));
  const texts = found.map((lines) => lines && lines.map(cellsOf));
  const hidden = [], nameId = (doc) => `${doc.key}|file`, number = (i) => phrase('private.file', { n: i + 1 });
  const nameOf = docs.map((doc, i) => {
    if (plainName(doc.name, find)) return doc.name;
    const on = wanted.has(nameId(doc));
    hidden.push({ id: nameId(doc), kind: 'file', original: doc.name, shown: on ? clean(doc.name) : number(i), doc: i });
    return on ? doc.name : '';
  });
  for (const { id, kind, original, label } of labels.values()) hidden.push({ id, kind, original, shown: wanted.has(id) ? original : label });

  const full = docs.map((doc) => (doc.book ? table(doc, BATCH.oneChars) : null));
  full.forEach((d, i) => d?.hidden.forEach((h) => { if (NOT_SHARED.has(h.kind) || !labels.has(keyOf(h.original))) hidden.push({ ...h, id: `${docs[i].key}|${h.id}`, doc: i }); }));

  // a table with an uncovered macro stands alone: among the differences the lines it shares with the first file would be missing
  const alone = (i) => !!full[i]?.hidden.some((h) => h.kind === 'code' && wanted.has(`${docs[i].key}|${h.id}`));
  const groups = alike.flatMap((g) => [g.filter((i) => !alone(i)), ...g.filter(alone).map((i) => [i])]).filter((g) => g.length).sort((a, b) => a[0] - b[0]);

  /** The last look at every line of the finished text: a hidden value nobody uncovered is in none of them. */
  const covered = finder([...labels.values()].filter((l) => !wanted.has(l.id) && spreads(l.kind, l.original) && !(plain(l.original).match(/[\p{L}\p{N}]+/gu) ?? []).every((w) => own.has(w))).map((l) => l.original));
  const uncovered = finder(hidden.filter((h) => wanted.has(h.id)).flatMap((h) => h.original.split('\n')));
  const check = (line) => {
    const hits = covered(line);
    if (!hits.length) return line;
    const open = uncovered(line);
    return hits.filter((h) => !open.some((o) => o.from <= h.from && o.to >= h.to)).reduceRight((text, h) => text.slice(0, h.from) + labelOf(h.value) + text.slice(h.to), line);
  };

  const listOf = (names, cap) => (names.length > cap ? [...names.slice(0, cap), phrase('batch.more', { n: names.length - cap })] : names).join(', ');
  const more = new Map(); // first file of a group -> lines the others have and it has not, and the other way round
  const heads = groups.map((group) => {
    const i = group[0], doc = docs[i], name = nameOf[i] && phrase('quote', { text: clean(nameOf[i]) });
    const facts = [doc.pages && phrase('batch.pages', { n: doc.pages }), doc.lines && phrase('batch.lines', { n: doc.lines.length }), doc.blank && phrase('batch.blank', { n: doc.blank }), doc.cut && phrase('batch.cut'), doc.unread?.length && phrase('unread', { list: doc.unread.map((u) => phrase(`unread.${u}`)).join(', ') })];
    const head = [[`${number(i)}${name ? ` ${name}` : ''} (${KINDS[doc.kind]}).`, ...facts].filter(Boolean).join(' ')];
    if (group.length < 2) return head;
    const others = group.slice(1).map((j) => (nameOf[j] ? `${number(j)} ${phrase('quote', { text: clean(nameOf[j]) })}` : number(j)));
    head.push(phrase('batch.same', { list: others.join(', ') }));
    const differ = doc.book ? [] : differences(group.map((j) => pairsOf(texts[j]))).slice(0, BATCH.differs);
    more.set(i, unlike(group.map((j) => (doc.book ? full[j].text.split('\n').filter(Boolean).map((l) => [l]) : texts[j])), differ));
    if (differ.length) head.push(phrase('batch.differs'), ...differ.map((d) => `\`${clean(d.label, LIMITS.textChars, true)}: ${listOf(d.values.map((v) => clean(v, LIMITS.textChars, true)), BATCH.differValues)}\``));
    return head;
  });
  const said = new Set();
  /** Sentences that stand above every table are said once. */
  const once = (lines) => lines.filter((l) => { const constant = ['private.intro', 'private.values', 'macroNote', 'noMacros'].some((k) => phrase(k) === l); if (!constant) return true; if (said.has(l)) return false; said.add(l); return true; });
  const bodies = groups.map(([i]) => (docs[i].book ? once(full[i].text.split('\n').filter(Boolean)) : texts[i].map((cells) => `\`${cells.filter(Boolean).join(' · ')}\``)));

  const links = linksOf(docs, found, shown, alike).map(({ places, count, example }) => {
    const byWhat = new Map();
    for (const p of places) { const what = placeName(p, docs[p.doc], { phrase, clean, labelOf, opened: (title) => wanted.has(labels.get(keyOf(title))?.id) }); byWhat.set(what, [...(byWhat.get(what) ?? []), number(p.doc)]); }
    const list = [...byWhat].map(([what, files]) => `${what} (${listOf([...new Set(files)], LIMITS.links)})`).join('; ');
    return `- ${example ? phrase('batch.link.example', { list, n: count, value: `\`${clean(example, LIMITS.textChars, true)}\`` }) : phrase('batch.link', { list, n: count })}`;
  });
  const top = [phrase('batch.intro', { n: docs.length }), ...(links.length ? ['', phrase('batch.links'), ...links.map(check)] : [])];

  // the longest sentence about what is missing is reserved first
  const sayLeft = (names) => phrase('private.left', { list: names.map((name) => phrase('private.part', { name })).join(', ') });
  const reserve = sayLeft(docs.map((_, i) => number(i))).length + 2, sizeOf = () => lengthOf(top) + heads.reduce((n, h) => n + lengthOf(h) + 1, 0) + reserve;
  // the other lines of files that look the same come before the texts, but never take all the room
  const room = Math.max(0, max - sizeOf()) * BATCH.unlikeShare / Math.max(1, more.size);
  groups.forEach((group, g) => { if (more.has(group[0])) heads[g].push(...unlikeLines(more.get(group[0]), room, { phrase, clean, table: !!docs[group[0]].book, nameOf: (n) => number(group[n]) })); });
  const near = (lines) => { const kept = take(lines, max); return kept.length < lines.length ? [...kept.map(check), ...lines.slice(kept.length)] : lines.map(check); }; // what is behind the cap is never shown
  heads.forEach((h, g) => { heads[g] = h.map(check); bodies[g] = near(bodies[g]); });
  const shares = fairShares(bodies.map((b) => lengthOf(b)), max - sizeOf()), left = [];
  const sections = groups.flatMap(([i], g) => {
    let body = bodies[g];
    if (lengthOf(body) > shares[g]) {
      const short = docs[i].book && shares[g] > BATCH.oneChars / 10 ? table(docs[i], shares[g]).text.split('\n').filter(Boolean).map(check) : body;
      body = take(short, shares[g]);
      left.push(number(i));
      const there = new Set(body); // the page tells the person how much of a macro went out
      for (const h of hidden) if (h.doc === i && h.kind === 'code' && wanted.has(h.id)) h.shown = h.shown.split('\n').filter((l) => there.has(`\`${l}\``)).join('\n');
    }
    return ['', ...heads[g], ...body];
  });
  const lines = [...top, ...sections, ...(left.length ? ['', sayLeft(left)] : [])];
  return { text: (lengthOf(lines) > max ? take(lines, max) : lines).join('\n').trim(), hidden, left };
}

/** The lines files of one form have and the first one has not, those it has alone, and how many of them did not fit. `lists` = unlike */
function unlikeLines({ extra, lacks }, room, { phrase, clean, table, nameOf }) {
  const out = [];
  let left = 0;
  for (const [key, list] of [['batch.extra', extra], ['batch.lacks', lacks]]) {
    const lines = list.map(({ line, files }) => `${files.map(nameOf).join(', ')}: ${table ? line : `\`${clean(line, BATCH.lineChars * 2, true)}\``}`);
    const kept = take(lines, room - lengthOf(out) - phrase(key).length - 1);
    if (kept.length) out.push(phrase(key), ...kept);
    left += lines.length - kept.length;
  }
  return left ? [...out, phrase('batch.rest', { n: left })] : out;
}

/** Where a shared value stands: a column of a table (its name only when it may be shown), or the words in front of it in a document. */
function placeName(place, doc, { phrase, clean, labelOf, opened }) {
  if (place.label !== undefined) return place.label ? `\`${clean(place.label, LIMITS.textChars, true)}\`` : phrase('batch.text');
  const { title, letter, sheet } = place, usual = knownHeader(title) && !rawOf(doc.book).sheets[sheet].underTitle;
  const column = usual || opened(title) ? phrase('quote', { text: clean(title) }) : labelOf(title) || phrase('private.column', { n: letter });
  if (doc.kind === 'csv') return column;
  const name = doc.book.sheets[sheet].name;
  return `${knownHeader(name) || opened(name) ? phrase('quote', { text: clean(name) }) : labelOf(name) || phrase('private.sheet', { n: sheet + 1 })}, ${column}`;
}
