// core/intake/batch/people.mjs — what in the text of a document may say who somebody is (T100e, #1120): names, addresses, contacts, personal numbers, accounts. Browser and Node.
// There is no list of surnames, so it works the other way round, as with tables: a word with a capital letter that is not known to be an ordinary one (vocabulary.mjs) is hidden. It rather hides too much, the person can show anything.
import { knownHeader } from '../xlsx/cells.mjs';
import { plain } from '../xlsx/raw.mjs';
import { beforePrice, GOES_ON, hidesAll, isCard, isPass, isPrice, shapesIn } from './shapes.mjs';
import { commonWord, firstName, germanThing, isGerman, isNumbered, labelKind, polite } from './vocabulary.mjs';

const WORD = /\p{L}[\p{L}\p{M}'’]*/gu;
const PARTICLES = new Set('van der den de del della di da do dos das von zu la le el af av ten ter und y e i'.split(' '));
/** The number of a house behind a name, where it ends; `at` = no number, or one that belongs to something else: a price, a date, a year, a telephone. */
function houseEnd(cell, at, free) {
  const m = /^ ?(?!(?:\d{1,2}\/)?(?:19|20)\d\d(?!\d))\d{1,4}(?:[a-zA-Z](?![\p{L}\p{N}]))?(?:\/\d{1,4}[a-zA-Z]?)?/u.exec(cell.slice(at)), to = at + (m ? m[0].length : 0);
  if (!m || !free(at, to) || GOES_ON.test(cell.slice(to))) return at;
  return /^ \d/.test(cell.slice(to)) && free(to, to + 2) ? at : to; // "12 500", but "12 110 00 Praha" is a house and a postcode
}
/** The form of a company right behind its name. */
const COMPANY = /^,? ?(?:g?GmbH|KG|AG|OHG|UG|e\. ?K|s\. ?r\. ?o|spol\.|a\. ?s\.|v\. ?o\. ?s|Ltd|Limited|LLC|Inc|PLC|Corp|S\.?A\.?R\.?L|SAS|S\.?p\.?A|S\.?r\.?l|S\.L|B\.?V|N\.?V|AB|ApS|A\/S|Oy|sp\. ?z)(?!\p{L})/u;
const isCapital = (w) => /^\p{Lu}/u.test(w);
const isShout = (w) => w.length > 1 && w === w.toUpperCase();
const starts = (before) => /^[^\p{L}\p{N}]*$/u.test(before) || /[.!?:;•–—]\s*[^\p{L}\p{N}]*$/u.test(before);

/** The words of a cell with a place for each. A word stuck to a digit ("M8", "S235", "OBJ-2026") is a code, not a name. */
const wordsOf = (cell) => [...cell.matchAll(WORD)].map((m) => ({ word: m[0], from: m.index, to: m.index + m[0].length })).filter(({ from, to }) => !/\d/.test(cell[from - 1] ?? '') && !(to - from <= 4 ? /^[-/]?\d/ : /^\d/).test(cell.slice(to, to + 2)));

/** Does the second word go on where the first ended? A dot counts only after an initial or a title ("J. Novák", "Ing. Novák"). */
function joined(cell, a, b) { const gap = cell.slice(a.to, b.from); return /^(?: |\u00a0|-| ?& ?|)$/.test(gap) || (/^\. ?$/.test(gap) && a.word.length <= 5 && isCapital(a.word)); }

/** Names in one cell that were not found by their shape. `o`: free(from, to) = nothing else is hidden there, small = words that also stand in the documents with a small letter, names = words of names that are certain, german. */
function namesIn(cell, o) {
  const words = wordsOf(cell).filter((w) => o.free(w.from, w.to)), found = [];
  /** After "Herr" or a first name, and in front of "GmbH", any word is a name. */
  const certain = (i) => {
    const { word, from, to } = words[i], last = words[i - 1];
    if (!isCapital(word)) return false;
    if (COMPANY.test(cell.slice(to))) return true;
    if (!last || !joined(cell, last, words[i])) return false;
    return polite(last.word) || (isCapital(last.word) && firstName(last.word) && !cell.slice(last.to, from).includes('.'));
  };
  const known = (i) => {
    const { word, from } = words[i], last = words[i - 1];
    if (certain(i)) return false;
    if (commonWord(word) || knownHeader(word) || labelKind(word) || (isShout(word) && word.length <= 2)) return true;
    return o.german && germanThing(word, last && /^ $/.test(cell.slice(last.to, from)) && !/, ?$/.test(cell.slice(0, last.from)) ? last.word : '');
  };
  for (let i = 0; i < words.length; i++) {
    if (!isCapital(words[i].word)) continue;
    let end = i;
    for (let j = i + 1; j < words.length && joined(cell, words[j - 1], words[j]); j++) {
      if (isCapital(words[j].word)) end = j; else if (!PARTICLES.has(words[j].word)) break;
    }
    let from = i, to = end;
    while (from <= to && known(from)) from++;
    while (to >= from && (known(to) || !isCapital(words[to].word))) to--;
    const seen = (n) => !certain(n) && !firstName(words[n].word) && o.small.has(plain(words[n].word)) && !o.names.has(plain(words[n].word));
    const ordinary = from === to ? words[from].word.length < 2 || (starts(cell.slice(0, words[from].from)) || isShout(words[from].word)) && seen(from)
      : isShout(words.slice(from, to + 1).map((w) => w.word).join('')) && words.slice(from, to + 1).every((_, n) => seen(from + n));
    if (from <= to && !ordinary) {
      const end = words[to].to, house = houseEnd(cell, end, o.free);
      found.push({ from: words[from].from, to: house, kind: house > end ? 'address' : 'name' });
    }
    i = end;
  }
  return found;
}

/** Only a real date with a whole year ("20-15-37" is a sort code, "22-33-44" a telephone), or an amount: "12 500", "1.250,50", "850 Kč". Behind "Účet" or "Telefon" it is what was paid, not the number of an account. */
const ONLY_DATE = /^(?:(?:0?[1-9]|[12]\d|3[01])([./]) ?(?:0?[1-9]|1[0-2])\1 ?(?:19|20)\d\d|(?:19|20)\d\d-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01]))$/;
const ONLY_AMOUNT = /^(?:\d{1,2}[ \u00a0.]\d{3}|\d{1,3}(?:[ \u00a0.]?\d{3})*,\d{1,2}|\d{1,3}(?:[ \u00a0.]?\d{3})*(?:,(?:\d{1,2}|-))? ?(?:Kč|CZK|€|EUR|\$|USD|£|GBP|zł|PLN|kr))$/i;
const notNumber = (kind, value) => kind === 'pass' ? !isPass(value) : kind === 'card' ? !isCard(value) : (kind === 'chat' && !/^[^\p{L}]*\d(?:[ ()./-]*\d){5}/u.test(value))
  || (['account', 'phone', 'chat'].includes(kind) && (ONLY_DATE.test(value.trim()) || ONLY_AMOUNT.test(value.trim())));
const LABEL = /^([^:：\d]{2,40}?)\s*[:：]\s*(.*)$/u, NUMBERED = /^([^:：\d]{2,40}?\d{1,2})\s*[:：]\s*(.*)$/u;
/** Three digits behind the word for a number are that number, whatever words stand around them ("22-33-44 (mobil)"); a year may be a heading of the next column. */
const holdsNumber = (kind, value) => !['name', 'address', 'email'].includes(kind) && value.replace(/\D/g, '').length > 2 && !/^\D*(?:19|20)\d\d\D*$/.test(value);
const onlyLabels = (cell) => (labelKind(cell) !== '' && !isNumbered(cell)) || LABEL.test(cell) || wordsOf(cell).every(({ word }) => commonWord(word) || knownHeader(word));

/** Behind "Adresa 1" may also be a size or a count, so only a value with a word we do not know is a name or an address. */
const saysWho = (label, kind, value) => !isNumbered(label) || !['name', 'address'].includes(kind) || wordsOf(value).some((w) => w.word.length > 1 && !UNITS.has(w.word) && !ordinary(w));
const UNITS = new Set(['mm', 'cm', 'dm', 'kg']);
/** An account in its own cell is read as if the word stood in front of it in one text: only then all the groups of its digits are known. */
const SAID = 'account ';
/** The whole value behind a label like "Zákazník:", also when it stands in the next cell or on the next line. */
function labelled(lines) {
  const whole = new Map(), put = (at, from, kind) => whole.set(at, { from, said: !from && kind === 'account' ? SAID : '', kind: { pass: 'id', card: 'id', chat: 'phone' }[kind] ?? kind }); // "line/cell" -> { from, said, kind }
  lines.forEach((cells, l) => cells.forEach((cell, c) => {
    const m = LABEL.exec(cell) ?? NUMBERED.exec(cell), label = m ? m[1] : cell, kind = labelKind(label);
    if (!kind) return;
    if (m && m[2]) { if (!notNumber(kind, m[2]) && saysWho(label, kind, m[2]) && !(isNumbered(label) && whole.has(`${l}/${c}`))) put(`${l}/${c}`, cell.length - m[2].length, kind); return; }
    const next = cells.findIndex((v, i) => i > c && v), at = next > 0 ? [l, next] : cells.length === 1 && lines[l + 1] ? [l + 1, 0] : null;
    const value = at && lines[at[0]][at[1]];
    if (value && !notNumber(kind, value) && saysWho(label, kind, value) && (kind !== 'name' && /\d/.test(value) && !/\p{L}/u.test(value) || (holdsNumber(kind, value) && !LABEL.test(value)) || !onlyLabels(value))) put(at.join('/'), 0, kind);
  }));
  return whole;
}

const MARKS = String.raw`(?:tel|telefon|mob|mobil|phone|fax|e-?mail|web|www|ičo?|dič|nip|vat|s\. ?r\. ?o|a\. ?s|gmbh|ltd|kg|ag)`;
const FRONT = new RegExp(String.raw`^(?:[^\p{L}\p{N}]+|${MARKS}(?![\p{L}\p{N}])[.:]*)`, 'iu'), BACK = new RegExp(String.raw`(?:[^\p{L}\p{N}]+|(?<![\p{L}\p{N}])${MARKS}[.:]*)$`, 'iu');
/** Without the signs, "tel." and "s.r.o." around it. */
function core(text) {
  let from = 0, to = text.length;
  for (let m; (m = FRONT.exec(text.slice(from, to))); ) from += m[0].length;
  for (let m; (m = BACK.exec(text.slice(from, to))); ) to -= m[0].length;
  return { from, to };
}
const MOST_WORDS = 4;
/** The parts of a value: they end at a comma, but not at the one inside "15 125,50". */
const PARTS = /(?:(?! [-–—] )(?:[^,;()]|(?<=\d),(?=\d)))+/gu;
const ordinary = ({ word }) => commonWord(word) || knownHeader(word) || labelKind(word) !== '';
/** Beside a number that stays ("VS: 20260147", "k úhradě 15 125,50 Kč") only the words may go, and only when they look like a name: a first name, or two words we do not know. One such word with a number of a house at the end is an address ("lipová 12"). */
function besideNumber(text) {
  const last = wordsOf(text).findLast((w) => w.word.length > 2), house = last && !ordinary(last) ? houseEnd(text, last.to, () => true) : 0;
  if (house > last?.to && !/[\p{L}\p{N}]/u.test(text.slice(house))) return [{ from: last.from, to: house, kind: 'address' }, ...namesBeside(text.slice(0, last.from))];
  return namesBeside(text);
}
function namesBeside(text) {
  const all = wordsOf(text);
  return [...text.matchAll(/[^\d]+/gu)].flatMap((m) => {
    const words = all.filter((w) => w.from >= m.index && w.to <= m.index + m[0].length), odd = words.filter((w) => !ordinary(w) && w.word.length > 2);
    return odd.length > 1 || odd.some((w) => firstName(w.word)) ? [{ from: odd[0].from, to: odd.at(-1).to, kind: 'name' }] : [];
  });
}
/** What stands beside the number behind its label ("Telefon: 603 123 456 (Jan Novák)"): names as in any text, and a few words that may be one without a capital letter. A longer part is a sentence. */
function besides(cell, from, kind, own, dates, names) {
  const out = [...names], over = (list, a, b) => list.filter((s) => a < s.to && b > s.from);
  let first = true;
  for (const m of cell.slice(from).matchAll(PARTS)) {
    const a = from + m.index, b = a + m[0].length;
    if (!/[\p{L}\p{N}]/u.test(m[0])) continue;
    if (over(names, a, b).length) { first = false; continue; } // "jednatel Karel Zelenka": the word in front of a name says what they are
    const taken = over([...own, ...(first && !over(own, a, b).length ? [] : dates)], a, b).sort((x, y) => x.from - y.from);
    let at = a;
    for (const t of [...taken, { from: b, to: b }]) {
      const text = cell.slice(at, Math.max(at, t.from)), c = core(text), words = wordsOf(text.slice(c.from, c.to));
      const value = first && !taken.length; // the value itself, in a shape we do not know
      if (!value && /\d/.test(text)) out.push(...besideNumber(text).map((s) => ({ from: at + s.from, to: at + s.to, kind: s.kind })));
      else if (c.to > c.from && (value || (words.length && words.length <= MOST_WORDS && !words.every(ordinary)))) out.push({ from: at + c.from, to: at + c.to, kind: value ? kind : 'name' });
      at = Math.max(at, t.to);
    }
    first = false;
  }
  return out;
}
/** The value behind a label in its parts: "jan novák, tel. 603 123 456" is a name and a number, so each is found again where it stands alone. Dates in it stay. */
function partsOf(cell, { from, kind }, { found, dates }, names) {
  const own = found.filter((s) => s.from >= from), out = [...found.filter((s) => s.to <= from), ...own];
  if (kind !== 'name' && kind !== 'address') { // one number, whatever stands around it
    if (!own.length) return [...out, { from, to: from + cell.slice(from, from + beforePrice(cell.slice(from))).trimEnd().length, kind }];
    // "22-82-42 a Jan, WhatsApp 603 123 456": the value itself has a shape we do not know, only a later number was found
    // and in "NIP: 123-456-78-90 601 234 567" it ends where the found one starts; right in front of that one, one digit is enough behind the word for an account or a person
    const front = cell.slice(from, Math.min(...own.map((s) => s.from))), lead = /^[^\p{L}\d]*(\d[\d ()./-]{3,}\d)/u.exec(front) ?? (kind === 'id' || kind === 'account' ? /^[^\p{L}\d]*(\d[\d ./-]{0,3})(?<=[\d ])$/u.exec(front.trimEnd()) : null), start = lead && from + lead[0].length - lead[1].length;
    if (lead && !notNumber(kind, lead[1]) && ![...own, ...dates].some((s) => s.from < start + lead[1].length && s.to > start)) own.push({ from: start, to: start + lead[1].length, kind }), out.push(own.at(-1));
    const all = [...out, ...besides(cell, from, kind, own, dates, names().filter((s) => s.from >= from))];
    if (!own.some((s) => hidesAll(s, cell))) return all;
    let to = from + cell.slice(from, from + beforePrice(cell.slice(from))).trimEnd().length;
    for (const s of all.sort((a, b) => a.from - b.from)) if (s.from >= from && s.from < to) to = Math.max(to, s.to);
    return to > from ? [...all.filter((s) => s.to <= from || s.from >= to), { from, to, kind }] : all;
  }
  const taken = [...own, ...dates.filter((d) => d.from >= from), { from: cell.length, to: cell.length }].sort((a, b) => a.from - b.from);
  let at = from;
  for (const t of taken) {
    for (const m of cell.slice(at, t.from).matchAll(/(?:(?! [-–—] )[^,;()])+/gu)) {
      const c = core(m[0]);
      if (c.to > c.from && !isPrice(m[0])) out.push({ from: at + m.index + c.from, to: at + m.index + c.to, kind });
    }
    at = Math.max(at, t.to);
  }
  return out;
}

/** The words of all documents that stand somewhere with a small letter. */
export function smallWords(documents) {
  const small = new Set();
  for (const line of documents.flat()) {
    const { free } = shapesIn(line);
    for (const { word, from, to } of wordsOf(line)) if (!isCapital(word) && free(from, to)) small.add(plain(word));
  }
  return small;
}

/**
 * @param {string[]} lines of one document, cells parted by tabs @param {Set<string>} small smallWords of all the documents
 * @returns {Array<Array<Array<string | { kind: string, value: string }>>>} for each line its cells, for each cell its pieces: plain text, or a thing to hide
 */
export function findPeople(lines, small) {
  const table = lines.map((l) => l.split('\t')), whole = labelled(table), german = isGerman(lines.slice(0, 400).join(' '));
  const shapesOf = table.map((cells, l) => cells.map((cell, c) => {
    const said = whole.get(`${l}/${c}`)?.said ?? '', { found, dates, free } = shapesIn(said + cell), back = (s) => ({ ...s, from: s.from - said.length, to: s.to - said.length });
    return said ? { found: found.map(back), dates: dates.map(back), free: (from, to) => free(from + said.length, to + said.length) } : { found, dates, free };
  }));
  const spans = (names) => table.map((cells, l) => cells.map((cell, c) => {
    const all = whole.get(`${l}/${c}`), shapes = shapesOf[l][c];
    const inText = () => namesIn(cell, { free: shapes.free, small, german, names });
    if (all) return partsOf(cell, all, shapes, inText);
    return [...shapes.found, ...inText()];
  }));
  // a word that is certainly a part of a name somewhere ("paní Malá") is one also at the start of a sentence
  const names = new Set(spans(new Set()).flatMap((cells, l) => cells.flatMap((list, c) => list.filter((s) => s.kind === 'name').flatMap((s) => wordsOf(table[l][c].slice(s.from, s.to)).filter((w) => w.word.length > 2).map((w) => plain(w.word))))));
  return spans(names).map((cells, l) => cells.map((list, c) => {
    const cell = table[l][c], out = [];
    let at = 0;
    for (const s of list.sort((a, b) => a.from - b.from)) {
      if (s.from > at) out.push(cell.slice(at, s.from));
      out.push({ kind: s.kind, value: cell.slice(s.from, s.to) });
      at = s.to;
    }
    if (at < cell.length) out.push(cell.slice(at));
    return out;
  }));
}
