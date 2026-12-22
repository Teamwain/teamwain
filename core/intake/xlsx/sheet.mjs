// core/intake/xlsx/sheet.mjs — one worksheet: size, header, column types, samples, formula patterns, data validation (T73a).
import { LIMITS } from './limits.mjs';
import { parseXml } from './xml.mjs';
import { address, colLetters, columnKind, formulaPattern, hideStrings, knownHeader } from './cells.mjs';

const VALIDATION_TYPES = new Set(['any', 'none', 'whole', 'decimal', 'list', 'date', 'time', 'textLength', 'custom']);

function collect(bytes, shared, styles, opt) {
  const cells = new Map(); // row -> Map(col -> {type, value, formula, bold})
  const formulas = new Map(); // pattern -> {pattern, cell, example, count}
  const sharedPatterns = new Map();
  const validations = [];
  const filterRows = new Set(); // first rows of autofilters
  let maxRow = 0, maxCol = 0, count = 0, truncated = false, rowNo = 0, colNo = 0, plain = 0;
  let cell = null, field = null, buffer = '', validation = null;
  const flush = () => {
    const { pos, t, style, v = '', f, si } = cell;
    // a long formula is real work: the time is checked between cells, not only between XML tokens
    if (f || ++plain % 1024 === 0) opt.tick?.();
    if (f) {
      const pattern = formulaPattern(f, pos.row, pos.col);
      const hit = formulas.get(pattern) ?? { pattern, cell: colLetters(pos.col) + pos.row, example: f, count: 0 };
      hit.count++;
      formulas.set(pattern, hit);
      if (si !== undefined) sharedPatterns.set(si, hit);
    } else if (si !== undefined && sharedPatterns.has(si)) sharedPatterns.get(si).count++;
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
    if (!cells.has(pos.row)) cells.set(pos.row, new Map());
    cells.get(pos.row).set(pos.col, { type, value, formula: Boolean(f || si !== undefined), bold: styles.bold[style] });
  };
  parseXml(bytes, {
    open(name, a) {
      if (name === 'row') { rowNo = Number(a.r) || rowNo + 1; colNo = 0; }
      else if (name === 'c') {
        // `r` is optional: without it the cell follows the previous one
        const pos = a.r ? address(a.r) : { row: rowNo || 1, col: colNo + 1 };
        if (pos) colNo = pos.col;
        cell = pos && ++count <= LIMITS.cells ? { pos, t: a.t, style: Number(a.s ?? 0) } : null;
        if (count > LIMITS.cells) truncated = true;
      } else if (name === 'autoFilter') filterRows.add(firstRow(a.ref));
      else if (name === 'dataValidation') validation = { type: a.type ?? 'any', range: a.sqref ?? '', source: '' };
      if (name === 'f' && cell && a.t === 'shared') cell.si = a.si;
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
  return { cells, formulas: [...formulas.values()], validations, maxRow, maxCol, truncated, filterRows };
}

/** 'B3:D9' -> 3; the row a filter or a table starts on. */
export const firstRow = (ref) => address(String(ref ?? '').split(':')[0].replace(/\$/g, ''))?.row;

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
  if (!values.every((c) => c.type === 'text' && !c.formula && c.value.length <= 60 && !/@|\d{5}|:/.test(c.value))) return null;
  const texts = values.map((c) => c.value.trim().toLowerCase());
  if (new Set(texts).size !== texts.length) return null;
  if (data.filterRows.has(first) || tableRows.has(first)) return first;
  // a form: the first column holds one label under another
  const isLabel = (v) => v !== undefined && v.length <= 60 && (knownHeader(v) || v.trim().endsWith(':'));
  if (rows.slice(0, 10).filter((r) => isLabel(data.cells.get(r).get(1)?.value)).length > 1) return null;
  const boldOnlyHere = values.every((c) => c.bold) && ![...data.cells.get(rows[1]).values()].every((c) => c.bold);
  return boldOnlyHere || texts.every(knownHeader) ? first : null;
}

/** @returns {object} description of one sheet; strings from the file are already cleaned. */
export function readSheet(bytes, { shared, styles, includeValues, clean, tableRows = new Set(), ...opt }) {
  const data = collect(bytes, shared, styles, opt);
  const rows = [...data.cells.keys()].sort((a, b) => a - b);
  const header = headerRow(data, rows, tableRows);
  const body = rows.filter((r) => r !== header);
  const width = Math.min(data.maxCol, LIMITS.columns);
  const columns = [];
  for (let col = 1; col <= width; col++) {
    const present = body.slice(0, 500).map((r) => data.cells.get(r).get(col)).filter(Boolean);
    const title = header ? data.cells.get(header).get(col)?.value ?? '' : '';
    if (!present.length && !title) continue;
    const tally = {};
    for (const c of present) tally[c.type] = (tally[c.type] ?? 0) + 1;
    const type = Object.entries(tally).sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'empty';
    columns.push({ col, letter: colLetters(col), name: includeValues || knownHeader(title) ? clean(title) : '', type, computed: present.length > 0 && present.every((c) => c.formula), kind: columnKind(title, type, present.map((c) => c.value)) });
  }
  const samples = body.slice(0, LIMITS.sampleRows).map((r) => columns.map(({ col, kind }) => {
    const c = data.cells.get(r).get(col);
    if (!c) return null;
    return includeValues ? clean(c.value) : { placeholder: kind };
  }));
  const shown = (f) => clean(includeValues ? f : hideStrings(f), LIMITS.formulaChars, true);
  return {
    rows: data.maxRow, cols: data.maxCol, headerRow: header, columns: columns.map(({ col, ...c }) => c), samples,
    formulas: data.formulas.sort((a, b) => b.count - a.count).slice(0, LIMITS.formulaPatterns).map((f) => ({ cell: f.cell, example: shown(f.example), count: f.count })),
    validations: data.validations.slice(0, LIMITS.validations).map((v) => {
      const inline = v.type === 'list' && v.source.startsWith('"');
      const options = inline ? v.source.slice(1, -1).split(',') : [];
      // both stand outside of quotes in the description: only the shapes Excel itself writes
      const range = /^[A-Z0-9$: ]*$/.test(v.range) ? clean(v.range, LIMITS.textChars, true) : '?';
      return { range, type: VALIDATION_TYPES.has(v.type) ? v.type : '?', source: inline ? '' : shown(v.source), options: options.length, values: includeValues ? options.slice(0, 20).map((o) => clean(o)) : [] };
    }),
    cut: [data.truncated && 'cells', data.maxCol > LIMITS.columns && 'columns', data.formulas.length > LIMITS.formulaPatterns && 'formulas', data.validations.length > LIMITS.validations && 'validations'].filter(Boolean),
  };
}
