// core/intake/xlsx/sheet.mjs — one worksheet: size, header, column types, samples, formula patterns, data validation (T73a).
import { LIMITS } from './limits.mjs';
import { parseXml } from './xml.mjs';
import { address, colLetters, columnKind, formLabel, formulaPattern, hideStrings, knownHeader } from './cells.mjs';
import { sensitiveTopics } from '../sensitive.mjs';
import { Tail, tableOf } from './table.mjs';

const VALIDATION_TYPES = new Set(['any', 'none', 'whole', 'decimal', 'list', 'date', 'time', 'textLength', 'custom']);

function collect(bytes, shared, styles, opt) {
  const cells = new Map(); // row -> Map(col -> {type, value, formula, bold})
  const formulas = new Map(); // pattern -> {pattern, cell, example, count}
  const sharedPatterns = new Map();
  const validations = [];
  const filterRows = new Set(); // first rows of autofilters
  const spills = new Map(); // col -> [first row, last row] of formulas over more cells; only the first cell of such a range has the formula
  const tail = opt.rows ? new Tail() : undefined; // `rows`: the end of a sheet over the cap too, and the text of each formula
  let maxRow = 0, maxCol = 0, count = 0, truncated = false, rowNo = 0, colNo = 0, plain = 0;
  let cell = null, field = null, buffer = '', validation = null;
  const flush = () => {
    const { pos, t, style, v = '', f, si, over } = cell;
    // a long formula is real work: the time is checked between cells, not only between XML tokens
    if (f || ++plain % 1024 === 0) opt.tick?.();
    if (t !== 's') opt.seen?.add(v); // the shared strings are added once, all of them
    if (over && !tail) return;
    let pattern; // the entry of `formulas` this cell belongs to
    if (f && !over) {
      const key = formulaPattern(f, pos.row, pos.col);
      const hit = formulas.get(key) ?? { pattern: key, cell: colLetters(pos.col) + pos.row, example: f, count: 0 };
      hit.count++;
      formulas.set(key, hit);
      pattern = hit;
      if (si !== undefined) sharedPatterns.set(si, hit);
    } else if (si !== undefined && !over && sharedPatterns.has(si)) { pattern = sharedPatterns.get(si); pattern.count++; }
    let type = 'number', value = v;
    if (t === 's') { type = 'text'; value = shared[Number(v)] ?? ''; }
    else if (t === 'inlineStr' || t === 'str') type = 'text';
    else if (t === 'b') type = 'boolean';
    else if (t === 'd') type = 'date';
    else type = styles.kinds[style] ?? 'number';
    if (value === '' && !f && si === undefined) return; // only formatting
    maxRow = Math.max(maxRow, pos.row);
    maxCol = Math.max(maxCol, pos.col);
    if (pos.col > LIMITS.columns) return;
    const found = { type, value, formula: Boolean(f || si !== undefined), bold: styles.bold[style], pattern, ...(tail && { text: f, like: sharedPatterns.get(si)?.cell }) };
    if (over) { tail.add(pos.row, pos.col, found); return; }
    if (!cells.has(pos.row)) cells.set(pos.row, new Map());
    cells.get(pos.row).set(pos.col, found);
  };
  parseXml(bytes, {
    open(name, a) {
      if (name === 'row') { rowNo = Number(a.r) || rowNo + 1; colNo = 0; }
      else if (name === 'c') {
        // `r` is optional: without it the cell follows the previous one
        const pos = a.r ? address(a.r) : { row: rowNo || 1, col: colNo + 1 };
        if (pos) colNo = pos.col;
        const over = ++count > LIMITS.cells;
        cell = pos && (!over || opt.seen || tail) ? { pos, t: a.t, style: Number(a.s ?? 0), over } : null;
        if (over) truncated = true;
      } else if (name === 'autoFilter') filterRows.add(firstRow(a.ref));
      else if (name === 'dataValidation') validation = { type: a.type ?? 'any', range: a.sqref ?? '', source: '' };
      if (name === 'f' && cell && a.t === 'shared') cell.si = a.si;
      if (name === 'f' && cell && (a.t === 'array' || a.t === 'dataTable')) addSpill(spills, a.ref);
      if (['v', 'f', 't', 'formula1', 'sqref'].includes(name)) { field = name; buffer = ''; }
    },
    text(s) { if (field && buffer.length < LIMITS.sourceChars) buffer = (buffer + s).slice(0, LIMITS.sourceChars); },
    close(name) {
      if (name === 'c' && cell) { flush(); cell = null; }
      else if (name === 'v' && cell) cell.v = buffer.slice(0, LIMITS.cellChars);
      else if (name === 't' && cell) cell.v = ((cell.v ?? '') + buffer).slice(0, LIMITS.cellChars);
      else if (name === 'f' && cell) cell.f = buffer;
      else if (name === 'formula1' && validation) validation.source ||= buffer;
      else if (name === 'sqref' && validation) validation.range = buffer;
      else if (name === 'dataValidation' && validation) { validations.push(validation); validation = null; }
      field = null;
    },
  }, opt);
  return { cells, formulas: [...formulas.values()], validations, maxRow, maxCol, truncated, filterRows, spills, tail };
}

function addSpill(spills, ref) {
  const [from, to] = String(ref ?? '').split(':').map((part) => address(part.replace(/\$/g, '')));
  if (!from || !to) return; // one cell
  for (let col = from.col; col <= Math.min(to.col, LIMITS.columns); col++) {
    if (!spills.has(col)) spills.set(col, []);
    spills.get(col).push([from.row, to.row]);
  }
}

/** 'B3:D9' -> 3; the row a filter or a table starts on. */
export const firstRow = (ref) => address(String(ref ?? '').split(':')[0].replace(/\$/g, ''))?.row;

const HEADER_CHARS = 60; // a longer text is a sentence, not the name of a column

/** A form: the first column holds one label under another. */
function isForm(data, rows) {
  const isLabel = (v) => v !== undefined && v.length <= HEADER_CHARS && (formLabel(v) || v.trim().endsWith(':'));
  return rows.slice(0, 10).filter((r) => isLabel(data.cells.get(r).get(1)?.value)).length > 1;
}

/**
 * Is the first row a header? When in doubt it is not. Privacy does not rest on this guess: without
 * `includeValues` only the known names of columns are shown (readSheet).
 */
function headerRow(data, rows, tableRows) {
  const first = rows[0];
  const row = data.cells.get(first);
  if (!row || rows.length < 2) return null;
  const values = [...row.values()];
  // the length goes first: nothing below may run on a huge string
  if (!values.every((c) => c.type === 'text' && !c.formula && c.value.length <= HEADER_CHARS && !/@|\d{5}|:/.test(c.value))) return null;
  const texts = values.map((c) => c.value.trim().toLowerCase());
  if (new Set(texts).size !== texts.length) return null;
  if (data.filterRows.has(first) || tableRows.has(first)) return first;
  if (isForm(data, rows)) return null;
  const boldOnlyHere = values.every((c) => c.bold) && ![...data.cells.get(rows[1]).values()].every((c) => c.bold);
  return boldOnlyHere || texts.every((v) => knownHeader(v) || formLabel(v)) ? first : null; // a word we do not show (Price) still makes a header
}

const TITLE_ROWS = 10; // a title and notes may stand above the names of columns

const filled = (row) => [...row].filter(([, c]) => c.value.length > HEADER_CHARS || c.value.trim() !== ''); // the length goes first, as above

/** A note beside a title: "k 1. 1. 2026", "ke dni 5.1.", "strana 1", "page 2 of 3", "as of 1 January 2026", "Stand 1.1.2026". It starts with the word: "Stav k 1. 1. 2026" is a column. */
const NOTE = /^(?!stand:? \d{4}$)(?:(?:strana|str\.?|str[aá]nka|page|seite)\s*\d|(?:k|ke|ke dni|ze dne|dne|as of|stand:?|zum|vom)\s(?:\D{0,15}\d{1,2}\s?[./-]\s?\d{1,2}(?!\d)|\D{0,15}(?:\d{1,2},? \D{0,12})?(?:19|20)\d\d$))/i;
const YEAR = /(?<!\d)(?:19|20)\d\d(?!\d)/;

/**
 * Is a row with more cells a title with notes ("Přehled 2026 | k 1. 1. 2026") and `next` the names of columns? When in doubt it is not: a row of
 * content taken for names would bring false warnings. So all of this must hold: at most one cell is not a note, no kind of note is there twice
 * ("Majetek | k 1. 1. | k 31. 12." are columns), a bare date or number is a note only beside a title with a year, `next` has only short texts
 * without digits, one of them is a usual name of a column, and there is a row below. A usual name that is a sensitive topic itself ("Mzdy",
 * "Docházka") does not count, it may be content. Numbers below prove nothing: content has them too.
 */
function isTitleRow(cells, next, below) {
  if (!next || !below || next.length < Math.max(2, cells.length)) return false;
  const short = ([, c]) => c.value.length <= HEADER_CHARS;
  if (!cells.every(short) || !next.every((cell) => short(cell) && cell[1].type === 'text' && !/\d/.test(cell[1].value))) return false;
  const values = cells.map(([, c]) => ({ text: c.value.trim(), bare: c.type !== 'text' || /^[\d\s./-]+$/.test(c.value) }));
  const notes = values.filter((v) => v.bare || NOTE.test(v.text)), rest = values.filter((v) => !notes.includes(v));
  if (rest.length > 1 || rest.some((v) => formLabel(v.text))) return false;
  if (new Set(notes.map((v) => (v.bare ? '' : v.text.toLowerCase().split(/[\s\d.:]/)[0]))).size !== notes.length) return false;
  if (notes.some((v) => v.bare) && !rest.some((v) => YEAR.test(v.text))) return false;
  return next.some(([, c]) => knownHeader(c.value) && !sensitiveTopics({ columns: [[c.value]] }).length);
}

const isType = (c) => ['number', 'money', 'percent', 'date'].includes(c.type);

/** How many of the columns `cols` hold numbers or dates (at least two, at most a fifth of the cells is something else, like a total). */
function typedColumns(data, body, cols) {
  return cols.filter((col) => {
    const cells = body.map((r) => data.cells.get(r).get(col)).filter((c) => c && c.value.trim() !== '');
    const typed = cells.filter(isType).length;
    return typed >= 2 && typed >= cells.length * 0.8;
  }).length;
}

/**
 * The names of columns under a title: "Sklad 2026", an empty row, then "Kód | Kusů". Asked only when the first row is no header itself.
 * In doubt null (the reader then goes on as without a title), because a row of content must not be taken for names. So all of this must hold:
 * every row above has one cell or at most half of the cells of this one; this row has only short, different texts and covers every column of the
 * row below; and something proves it: a filter or a table of Excel starts here, it alone is bold, all its words are usual names, or it stands above
 * numbers or dates (two such columns, or one and a usual name) and has no digit itself. Even a wrong guess shows nothing: here all the names, usual ones too, stay hidden until the person uncovers them.
 */
function headerUnderTitle(data, rows) {
  if (data.filterRows.has(rows[0])) return null;
  const top = rows.filter((r) => filled(data.cells.get(r)).length).slice(0, TITLE_ROWS + 2);
  let widest = 0;
  for (const [i, r] of top.slice(0, TITLE_ROWS + 1).entries()) {
    const cells = filled(data.cells.get(r)), next = top[i + 1] && filled(data.cells.get(top[i + 1]));
    if (i > 0 && next && cells.length > 1 && (widest === 1 || widest * 2 <= cells.length)) {
      const values = cells.map(([, c]) => c), texts = values.map((c) => c.value.trim().toLowerCase());
      const clear = values.every((c) => c.type === 'text' && !c.formula && c.value.length <= HEADER_CHARS && !/@|\d{5}|:/.test(c.value))
        && new Set(texts).size === texts.length && next.length > 1 && next.every(([col]) => cells.some(([own]) => own === col)) && !isForm(data, rows);
      if (!clear) return null;
      const bold = values.every((c) => c.bold) && !next.every(([, c]) => c.bold);
      const body = rows.filter((row) => row > r).slice(0, 500), typed = typedColumns(data, body, cells.map(([col]) => col));
      const above = !texts.some((v) => /\d/.test(v)) && (typed > 1 || (typed === 1 && texts.some(knownHeader)));
      return data.filterRows.has(r) || bold || texts.every(knownHeader) || above ? r : null;
    }
    widest = Math.max(widest, cells.length);
  }
  return null;
}

/**
 * Where the names of columns may be when the header is not known. Only `raw` holds these texts, all of them short.
 * `firstRow` = the first row with more cells: letter -> text, like `titles`. `above` = the rows above it: with one cell (a title, a note) or a title with notes.
 * `at` = the number of that row. A list with one column has no table under a title: only its first row counts, the rest is content.
 */
function firstTexts(data, rows) {
  const texts = (cells) => cells.filter(([, c]) => c.type === 'text' && c.value.length <= HEADER_CHARS).map(([col, c]) => [colLetters(col), c.value]);
  const isTable = rows.some((r) => filled(data.cells.get(r)).length > 1);
  const top = []; // the rows with something in them, one more: what is below the last one
  for (const r of rows) {
    const cells = filled(data.cells.get(r));
    if (cells.length) top.push({ r, cells });
    if (top.length === TITLE_ROWS + 1) break;
  }
  const above = [];
  for (const [i, { r, cells }] of top.slice(0, TITLE_ROWS).entries()) {
    const isTitle = isTable && (cells.length === 1 || (!data.filterRows.has(r) && !isForm(data, rows) && isTitleRow(cells, top[i + 1]?.cells, top[i + 2]?.cells)));
    if (!isTitle) return { at: r, firstRow: new Map(texts(cells)), above };
    above.push(...texts(cells).map(([, text]) => text));
  }
  return { at: null, firstRow: new Map(), above };
}

/** What `raw` keeps of the first rows: nothing when the header the reader found holds the names of columns. */
function keptTexts(data, rows, header) {
  if (header !== null && header !== rows[0]) { // under a title: the title still helps to recognise a sensitive topic
    const texts = (r) => filled(data.cells.get(r)).filter(([, c]) => c.type === 'text' && c.value.length <= HEADER_CHARS);
    return { underTitle: true, firstRow: new Map(texts(header).map(([col, c]) => [colLetters(col), c.value])), above: rows.filter((r) => r < header).flatMap((r) => texts(r).map(([, c]) => c.value)) };
  }
  const { at, firstRow, above } = firstTexts(data, rows);
  return header !== null && at === header ? { firstRow: new Map(), above: [] } : { firstRow, above };
}

/** The cells (from the top) without those a formula of another cell fills. */
function outside(cells, spills) {
  if (!spills) return cells;
  const ranges = [...spills].sort((a, b) => a[0] - b[0]);
  let next = 0, end = 0;
  return cells.filter(({ r, c }) => {
    while (next < ranges.length && ranges[next][0] <= r) end = Math.max(end, ranges[next++][1]);
    return c.formula || r > end;
  });
}

/**
 * Columns where most cells hold the same formula and some hold a typed value instead of it: { letter, count, cell, of }. The value itself is not said.
 * A text counts only between two such formulas (else it may be a title or a note), and without a header nothing above the first one does (2024 | 2025 are names).
 * The first cell of a column never counts, a running total starts with a typed value. A result of a formula over more cells (`spills`) is not typed.
 */
function overwritten(data, body, columns, header, tick) {
  const byColumn = new Map(columns.map(({ col }) => [col, []]));
  body.forEach((r, i) => {
    if (i % 1024 === 0) tick();
    for (const [col, c] of data.cells.get(r)) if (c.formula || c.value.trim() !== '') byColumn.get(col)?.push({ r, c });
  });
  return columns.flatMap(({ col, letter }) => {
    tick();
    const cells = outside(byColumn.get(col), data.spills?.get(col));
    const tally = new Map();
    for (const { c } of cells) if (c.pattern) tally.set(c.pattern, (tally.get(c.pattern) ?? 0) + 1);
    const [usual, of] = [...tally].reduce((best, one) => (one[1] > best[1] ? one : best), [null, 0]);
    if (of < 3 || of * 2 <= cells.length) return [];
    const rows = cells.filter(({ c }) => c.pattern === usual).map(({ r }) => r), first = rows[0], last = rows.at(-1);
    const typed = cells.filter(({ r, c }) => !c.formula && (r > first || (header !== null && r > cells[0].r)) && (c.type !== 'text' || (r > first && r < last)));
    return typed.length ? [{ letter, count: typed.length, cell: letter + typed[0].r, of }] : [];
  });
}

/** The different short values of every column, only to find what several files have in common (batch/links.mjs); they stay in `raw`. */
function valuesOf(data, body, columns, tick) {
  const values = new Map(columns.map(({ letter }) => [letter, new Set()]));
  body.forEach((r, i) => {
    if (i % 1024 === 0) tick();
    for (const { col, letter } of columns) {
      const own = values.get(letter), v = data.cells.get(r).get(col)?.value.trim();
      if (v && v.length <= LIMITS.textChars && own.size < LIMITS.columnValues) own.add(v);
    }
  });
  return values;
}

/** @returns {object} description of one sheet; strings from the file are already cleaned. */
export function readSheet(bytes, { shared, styles, includeValues, clean, tableRows = new Set(), ...opt }) {
  const data = collect(bytes, shared, styles, opt);
  for (const r of tableRows) data.filterRows.add(r); // a table made in Excel says where the names are, as a filter does; for a .csv `tableRows` is only a guess
  return describeCells(data, { includeValues, clean, tableRows, keep: Boolean(opt.seen), table: opt.rows, tick: opt.tick });
}

/** The part after the cells are read; a .csv comes here too. `keep` = also `raw`: names and formulas as written (raw.mjs), the caller takes them out; `table` = also the rows (table.mjs). */
export function describeCells(data, { includeValues, clean, tableRows = new Set(), keep = false, table = false, tick = () => {} }) {
  const rows = [...data.cells.keys()].sort((a, b) => a - b);
  const alone = rows.length > 1 && filled(data.cells.get(rows[0])).length === 1; // one cell above a table is its title, even a bold one
  const header = (alone ? headerUnderTitle(data, rows) : null) ?? headerRow(data, rows, tableRows) ?? headerUnderTitle(data, rows);
  const under = header !== null && header !== rows[0];
  const body = rows.filter((r) => header === null || r > header); // what stands above the names is no row of the table
  const width = Math.min(data.maxCol, LIMITS.columns);
  const columns = [], titles = new Map();
  for (let col = 1; col <= width; col++) {
    const present = body.slice(0, 500).map((r) => data.cells.get(r).get(col)).filter(Boolean);
    const title = header ? data.cells.get(header).get(col)?.value ?? '' : '';
    if (!present.length && !title) continue;
    titles.set(colLetters(col), title);
    const tally = {};
    for (const c of present) tally[c.type] = (tally[c.type] ?? 0) + 1;
    const type = Object.entries(tally).sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'empty';
    columns.push({ col, letter: colLetters(col), name: includeValues || (knownHeader(title) && !under) ? clean(title) : '', type, computed: present.length > 0 && present.every((c) => c.formula), kind: columnKind(title, type, present.map((c) => c.value)) });
  }
  const values = keep ? valuesOf(data, body, columns, tick) : null;
  const samples = body.slice(0, LIMITS.sampleRows).map((r) => columns.map(({ col, kind }) => {
    const c = data.cells.get(r).get(col);
    if (!c) return null;
    return includeValues ? clean(c.value) : { placeholder: kind };
  }));
  const formulas = data.formulas.sort((a, b) => b.count - a.count).slice(0, LIMITS.formulaPatterns);
  const typed = overwritten(data, body, columns, header, tick);
  const validations = data.validations.slice(0, LIMITS.validations);
  const shown = (f) => clean(includeValues ? f : hideStrings(f), LIMITS.formulaChars, true);
  return {
    rows: data.maxRow, cols: data.maxCol, headerRow: header, columns: columns.map(({ col, ...c }) => c), samples,
    formulas: formulas.map((f) => ({ cell: f.cell, example: shown(f.example), count: f.count })),
    ...(typed.length && { overwritten: typed }),
    validations: validations.map((v) => {
      const inline = v.type === 'list' && v.source.startsWith('"');
      const options = inline ? v.source.slice(1, -1).split(',') : [];
      // both stand outside of quotes in the description: only the shapes Excel itself writes
      const range = /^[A-Z0-9$: ]*$/.test(v.range) ? clean(v.range, LIMITS.textChars, true) : '?';
      return { range, type: VALIDATION_TYPES.has(v.type) ? v.type : '?', source: inline ? '' : shown(v.source), options: options.length, values: includeValues ? options.slice(0, 20).map((o) => clean(o)) : [] };
    }),
    cut: [data.truncated && 'cells', data.maxCol > LIMITS.columns && 'columns', data.formulas.length > LIMITS.formulaPatterns && 'formulas', data.validations.length > LIMITS.validations && 'validations'].filter(Boolean),
    ...(table && includeValues && { table: tableOf(data, clean) }),
    ...(keep && { raw: { titles, values, ...keptTexts(data, rows, header), formulas: formulas.map((f) => f.example), sources: validations.map((v) => v.source) } }),
  };
}
