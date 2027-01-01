// core/intake/private.mjs — the description of a file that may be read by anybody: no names, no numbers, no texts of the file (T73d, #839).
// What we do not know we hide. Layer 1 replaces: every name gets a label ("List 1", "Makro 2"), one name one label, formulas too (formula.mjs).
// Layer 2 checks: the finished text is compared with everything the cells hold (xlsx/raw.mjs) and a match is hidden, whatever layer 1 thought of it.
// Only a place the person uncovered (`reveal`) gets past both. Browser and Node; nothing is sent.
import { redactMacro, redactSecrets } from '../redact/index.mjs';
import { FUNCTIONS } from './functions.mjs';
import { columnOf, hideFormula } from './formula.mjs';
import { knownHeader } from './xlsx/cells.mjs';
import { cleaner } from './xlsx/clean.mjs';
import { describeParts } from './xlsx/describe.mjs';
import { LIMITS, deadline } from './xlsx/limits.mjs';
import { MIN_PART, RUN, fingerprint, isSmall, plain, rawOf } from './xlsx/raw.mjs';
import { TEXTS, say } from './xlsx/texts.mjs';

// An uncovered text travels as a mark, so layer 2 does not hide it again. The file cannot forge one: clean() drops private-use characters.
const MARK = /\ue000(\d+)\ue001/g;
const MARKS = /(\ue000\d+\ue001)/;
/** One name written twice. Case does not matter in Excel, diacritics do: "Novák" and "Novak" are two sheets. */
const key = (s) => String(s).replace(/_x([0-9a-f]{4})_/gi, (_, h) => String.fromCharCode(parseInt(h, 16))).normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();
const LEFT_NAMES = 10;
/** Hidden places that are no names: the same text in another file does not get a label of its own (batch/describe.mjs). */
export const NOT_SHARED = new Set(['text', 'match', 'number', 'function', 'code']);

/**
 * The hidden places and what is shown instead of each. An `id` is made of what it stands for, never of an order: an order moves with the language or
 * with another uncovered place, and an old id would then uncover something the person never saw.
 * Only its fingerprint goes out, so an address or a log with an id does not hold the text.
 */
function places(reveal, clean, shared) {
  const wanted = new Set(reveal), list = [], labelOf = [], open = [], byWhat = new Map();
  return {
    list,
    /** @returns the text for the description: the label, or a mark when the person uncovered the place */
    hide(what, kind, original, own) {
      const label = (!NOT_SHARED.has(kind) && shared(original)) || own;
      let i = byWhat.get(what);
      if (i === undefined) {
        const value = clean(original), id = `${kind}:${fingerprint(what)}`;
        open.push(wanted.has(id));
        i = list.push({ id, kind, original: value, shown: wanted.has(id) ? value : label }) - 1;
        labelOf.push(label);
        byWhat.set(what, i);
      }
      return open[i] ? `\ue000${i}\ue001` : label;
    },
    expand: (text) => text.replace(MARK, (_, i) => list[Number(i)].shown),
    // the cut of a formula must not depend on what is uncovered
    width: (text) => text.replace(MARK, (_, i) => labelOf[Number(i)]).length,
  };
}

/** Layer 1: labels of the names of this file. */
function labels(book, raw, phrase, { hide, width }, clean, tick) {
  const maps = new Map(); // kind -> Map(key -> number)
  const number = (kind, k) => {
    if (!maps.has(kind)) maps.set(kind, new Map());
    const map = maps.get(kind);
    if (!map.has(k)) map.set(k, map.size + 1);
    return map.get(k);
  };
  const label = (kind, k, original) => {
    const n = number(kind, k);
    return knownHeader(original) ? clean(original) : hide(`${kind}:${k}`, kind, original, phrase(`private.${kind}`, { n }));
  };
  // the lists of the file first, in its order: "List 2" is the second sheet even when a formula on the first one names it
  raw.sheets.forEach((s, i) => number('sheet', s.name === '' ? `\0${i}` : key(s.name)));
  raw.names.forEach((n) => number('name', key(n.name)));
  const fileKey = (i) => `${i + 1}/${key(book.externalLinks[i])}`;
  book.externalLinks.forEach((_, i) => number('file', fileKey(i)));
  const procedures = book.macros.modules.flatMap((m, i) => m.procedures.map((p) => ({ module: i, name: p.name })));
  const macros = new Map(); // "name" and "module.name" -> key of the first such macro; a map, a formula may call thousands
  for (const { module, name } of procedures) {
    const k = `${module}/${key(name)}`;
    number('macro', k);
    for (const called of [key(name), `${key(book.macros.modules[module].name)}.${key(name)}`]) if (!macros.has(called)) macros.set(called, k);
  }
  const tables = new Map(raw.sheets.flatMap((s, sheet) => s.tables.map((table) => [key(table.name), { ...table, sheet }])));
  const columnsOf = new Map(); // table -> Map(key of a column -> its order)
  const orderOf = (table, title) => {
    if (!columnsOf.has(table)) columnsOf.set(table, new Map(table.columns.map((c, i) => [key(c), i]).reverse()));
    return columnsOf.get(table).get(key(title));
  };
  const known = (kind, k) => maps.get(kind)?.has(k);

  /** May the name of a column be shown without asking? Under a title the row of names is our guess, so there none may (sheet.mjs, headerUnderTitle). */
  const usual = (sheet, title) => knownHeader(title) && !raw.sheets[sheet].underTitle;
  const column = (sheet, letter, title) => (usual(sheet, title) ? clean(title) : hide(`column:${sheet + 1}:${letter}:${key(title)}`, 'column', title, phrase('private.column', { n: letter })));
  const sheet = (name) => label(known('sheet', key(name)) ? 'sheet' : 'foreign', key(name), name);
  const macro = (name) => {
    const [own, module] = name.split('.').reverse();
    return label('macro', macros.get(module ? `${key(module)}.${key(own)}` : key(own)) ?? macros.get(key(own)) ?? `?/${key(name)}`, own);
  };
  return {
    column, macro, sheet, usual,
    sheetAt: (i) => (raw.sheets[i].name === '' ? phrase('private.sheet', { n: i + 1 }) : sheet(raw.sheets[i].name)),
    macroAt: (module, name) => label('macro', `${module}/${key(name)}`, name),
    moduleAt: (i, name) => label('module', `${i + 1}/${key(name)}`, name),
    button: (id, original) => { const n = number('button', id); return original === '' ? phrase('private.button', { n }) : label('button', id, original); },
    fileAt: (i) => label('file', fileKey(i), book.externalLinks[i]),
    formula: {
      sheet,
      isSheet: (name) => known('sheet', key(name)),
      isName: (name) => known('name', key(name)) || tables.has(key(name)),
      foreign: (file, name) => (name === '' ? '' : label('foreign', `${file}/${key(name)}`, name)),
      file: (name) => {
        const i = /^\d+$/.test(name) ? raw.files[Number(name) - 1] : book.externalLinks.findIndex((l) => key(l) === key(name));
        return book.externalLinks[i] === undefined ? label('file', `?${key(name)}`, name) : label('file', fileKey(i), book.externalLinks[i]);
      },
      table: (name) => label('table', key(name), name),
      name: (name) => label(tables.has(key(name)) && !known('name', key(name)) ? 'table' : 'name', key(name), name),
      call: (name) => (macros.has(key(name.split('.').pop())) ? macro(name) : label('function', key(name), name)),
      column: (table, title) => {
        const of = tables.get(key(table));
        const order = of && orderOf(of, title);
        const letter = order !== undefined && columnOf(of.ref, order);
        return letter ? column(of.sheet, letter, title) : label('lost', key(title), title);
      },
      number: (n) => label('number', String(Number(n)), n),
      text: (value) => `"${hide(`text:${value}`, 'text', value, '…')}"`,
      width, tick,
    },
  };
}

/** The book with labels instead of names; the same shape, so the same sentences describe it. */
function replaceNames(book, raw, name, shared) {
  const formula = (text) => hideFormula(text, name.formula, LIMITS.formulaChars);
  return {
    ...book,
    sheets: book.sheets.map((s, i) => ({
      ...s,
      name: name.sheetAt(i),
      columns: s.columns.map((c) => {
        const title = s.headerRow ? raw.sheets[i].titles.get(c.letter) ?? '' : '';
        const shown = title.trim() === '' ? '' : name.column(i, c.letter, title);
        // an unnamed column is described by its letter, in the same words as the label
        return { ...c, name: name.usual(i, title) || shown.startsWith('\ue000') || shared(title) ? shown : '' };
      }),
      formulas: s.formulas.map((f, n) => ({ ...f, example: formula(raw.sheets[i].formulas[n]) })),
      validations: s.validations.map((v, n) => ({ ...v, range: formula(v.range), source: v.source && formula(raw.sheets[i].sources[n]) })),
      buttons: s.buttons.map((b, n) => ({ label: name.button(`${i + 1}/${n + 1}/${key(b.label)}`, b.label), macro: name.macro(b.macro) })),
    })),
    names: book.names.map((n, i) => ({ ...n, name: name.formula.name(raw.names[i].name), ref: formula(raw.names[i].ref) })),
    externalLinks: book.externalLinks.map((_, i) => name.fileAt(i)),
    macros: {
      ...book.macros,
      modules: book.macros.modules.map((m, i) => ({
        ...m,
        name: m.procedures.length ? '' : name.moduleAt(i, m.name),
        procedures: m.procedures.map((p) => ({ ...p, name: name.macroAt(i, p.name) })),
      })),
    },
  };
}

/**
 * The text of each macro (T73f): a hidden place of its own, `original` = as much of the text as one macro may take, `macro` = its name, `lines` = all its lines.
 * Covered, only a sentence says that there is a text. Uncovered, it goes line by line in `backticks`, past layer 2, and what did not fit is said.
 * The room for all of them goes first to the macros that decide or count, then to the rest; everything is listed in the order of the file.
 */
function macroTexts(book, code, name, phrase, { reveal, clean, finish, max }) {
  const wanted = new Set(reveal), places = [], covered = [], open = [];
  let room = Math.min(LIMITS.macrosChars, Math.floor(max / 2));
  code.forEach((texts, i) => texts.forEach(({ text, lines, holds }, n) => {
    const own = book.macros.modules[i].procedures[n].name, id = `code:${fingerprint(`${i + 1}/${key(own)}/${text}`)}`, label = name.macroAt(i, own);
    // secrets go before any cut; the slice only spares the time, its torn end is far behind the cap
    const written = redactMacro(text.slice(0, LIMITS.macroChars * 10)).split('\n').map((l) => clean(l, LIMITS.macroLineChars, true)).filter(Boolean).map((l) => `\`${l}\``);
    const mine = take(written, LIMITS.macroChars);
    const place = { id, kind: 'code', macro: clean(own), lines, original: mine.map((l) => l.slice(1, -1)).join('\n') };
    places.push(place);
    if (!wanted.has(id)) {
      place.shown = finish(phrase('private.code', { name: label, what: phrase(`private.code.${holds}`), n: lines }));
      covered.push(place.shown);
      return;
    }
    open.push({ place, label, mine, rule: holds !== 'other', head: finish(phrase('private.codeText', { name: label, n: lines })), whole: mine.length === written.length && text.length <= LIMITS.macroChars * 10 });
  }));
  for (const o of [...open.filter((m) => m.rule), ...open.filter((m) => !m.rule)]) {
    o.kept = take(o.mine, room - o.head.length - 1);
    if (o.kept.length) room -= lengthOf([o.head, ...o.kept]);
    o.place.shown = o.kept.map((l) => l.slice(1, -1)).join('\n');
  }
  const shown = open.flatMap(({ head, kept }) => (kept.length ? [head, ...kept] : []));
  const cut = open.filter(({ whole, kept, mine }) => !whole || kept.length < mine.length)
    .map(({ label, place, kept }) => finish(phrase('private.codeLeft', { name: label, n: Math.max(1, place.lines - kept.length) })));
  const left = cut.length > LEFT_NAMES ? [...cut.slice(0, LEFT_NAMES), phrase('private.codeMore', { n: cut.length - LEFT_NAMES })] : cut;
  return { places, covered, shown, left };
}

/** Words that stand in every description, with any file: our own sentences and the functions of Excel. */
function ownWords(lang) {
  const texts = Object.entries(TEXTS[lang] ?? TEXTS.en).filter(([k]) => !/^(?:error|batch)\./.test(k)).map(([, v]) => v.replace(/\{\w+\}/g, ' '));
  const own = new Set();
  for (const text of [...texts, ...FUNCTIONS]) for (const [run] of plain(text).matchAll(RUN)) own.add(run);
  return own;
}

/** Layer 2: hides in `text` every word and number the cells hold. */
function checker(seen, own, { hide }) {
  const cover = (match) => hide(`match:${plain(match)}`, 'match', match, '…');
  const free = (word) => own.has(word) || knownHeader(word);
  const holdsPart = (word) => {
    for (let from = 0; from + MIN_PART <= word.length; from++) for (let to = from + MIN_PART; to <= word.length; to++) if (seen.has(word.slice(from, to))) return true;
    return false;
  };
  const part = (text) => {
    const word = plain(text);
    if (word.length < MIN_PART || isSmall(word) || free(word)) return text;
    return (/^\p{N}/u.test(word) ? seen.has(word) : holdsPart(word)) ? cover(text) : text;
  };
  const run = (text) => {
    const word = plain(text);
    if (word.length < MIN_PART || isSmall(word) || free(word)) return text;
    return seen.has(word) ? cover(text) : text.replace(/\p{N}+|[\p{L}\p{M}]+/gu, part);
  };
  return (text) => text.split(MARKS).map((s, i) => (i % 2 ? s : s.replace(RUN, run))).join('');
}

const lengthOf = (lines) => lines.reduce((n, l) => n + l.length + 1, 0);
function take(lines, room) {
  let n = 0;
  for (let size = 0; n < lines.length && (size += lines[n].length + 1) <= room;) n++;
  return lines.slice(0, n);
}

/** Keeps the text under the cap: whole sheets, whole lines, and what is missing is said. */
function fit({ head, sheets, names, links, macros, tail }, code, sheetNames, phrase, max) {
  const left = [...code.left];
  const other = [];
  let room = Math.min(LIMITS.privateOtherChars, max / 4);
  for (const [kind, lines] of [['names', names], ['links', links], ['macros', [...macros, ...code.covered]]]) {
    const kept = take(lines, room);
    room -= lengthOf(kept);
    other.push(...kept);
    if (kept.length < lines.length) left.push(phrase(`private.${kind}`, { n: lines.length - kept.length }));
  }
  other.push(...code.shown);
  const sayLeft = (missing) => {
    const all = [...missing.slice(0, LEFT_NAMES), ...(missing.length > LEFT_NAMES ? [phrase('private.more', { n: missing.length - LEFT_NAMES })] : []), ...left];
    return all.length ? [phrase('private.left', { list: all.join(', ') })] : [];
  };
  // the longest sentence about missing sheets is reserved before the first sheet is taken
  const longest = [...sheetNames].sort((a, b) => b.length - a.length).map((name) => phrase('private.part', { name }));
  const total = max - lengthOf([...head, ...other, ...tail, '', ...sayLeft(longest)]);
  const missing = [], shown = [];
  room = total;
  sheets.forEach((lines, i) => {
    const whole = lengthOf(lines) + 1;
    if (whole <= room) { shown.push('', ...lines); room -= whole; return; }
    // one that would not fit even alone is cut between two lines, otherwise a file with one large sheet would say nothing
    const kept = whole > total ? take(lines, room - 1) : [];
    if (kept.length) { shown.push('', ...kept); room -= lengthOf(kept) + 1; }
    missing.push(kept.length ? phrase('private.part', { name: sheetNames[i] }) : sheetNames[i]);
  });
  return { text: [...head, ...shown, '', ...other, ...tail, ...sayLeft(missing)].join('\n'), left: [...missing, ...left] };
}

/**
 * @param {object} book result of `readExcel` / `readCsv` with `{ keepValues: true }`, the object itself, not a copy
 * @param {{ lang?: string, reveal?: string[], max?: number, shared?: (original: string) => string, limits?: object, now?: () => number }} [o] `reveal` = ids of hidden places the person uncovered,
 *   `shared` = the label of a name that stands in more files, so it is the same in all of them ('' = this file names it itself)
 * @returns {{ text: string, hidden: Array<{ id: string, kind: string, original: string, shown: string, macro?: string, lines?: number }>, left: string[] }}
 *   One of the kind `code` is the text of a macro: more lines, with `macro` = the name of the macro and `lines` = how many it has.
 *   `original` holds the text of the file: it is for the screen of the person only, never for a log or a request. `hidden` lists uncovered places too (`shown` = what the text says now).
 * @throws {IntakeError} `timeout` once `limits.millis` is spent, the same cap as for reading
 */
export function privateDescription(book, { lang = 'en', reveal = [], max = LIMITS.privateChars, shared = () => '', limits = LIMITS, now } = {}) {
  const raw = rawOf(book);
  if (!raw || book.valuesIncluded) throw new Error('privateDescription: the book must be read with { keepValues: true } and without includeValues');
  const phrase = (k, vars) => say(lang, { intro: 'private.intro', valuesHidden: 'private.values' }[k] ?? k, vars);
  const tick = deadline(limits.millis, now);
  const clean = cleaner(redactSecrets, tick);
  const place = places(reveal, clean, shared);
  const name = labels(book, raw, phrase, place, clean, tick);
  const parts = describeParts(replaceNames(book, raw, name, shared), lang, phrase);
  const check = checker(raw.seen, ownWords(lang), place);
  const finish = (s) => { tick(); return redactSecrets(place.expand(check(s))); };
  const done = Object.fromEntries(Object.entries(parts).map(([k, lines]) => [k, lines.map((l) => (Array.isArray(l) ? l.map(finish) : finish(l)))]));
  const code = macroTexts(book, raw.code ?? [], name, phrase, { reveal, clean, finish, max });
  const { text, left } = fit(done, code, book.sheets.map((_, i) => finish(name.sheetAt(i))), phrase, max);
  return { text, hidden: [...place.list, ...code.places], left };
}
