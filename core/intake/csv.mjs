// core/intake/csv.mjs — `readCsv(bytes)`: a .csv / .txt table -> the same result as readExcel, one sheet (T73d). Browser and Node; nothing is sent.
import { IntakeError, LIMITS, deadline } from './xlsx/limits.mjs';
import { cleaner } from './xlsx/clean.mjs';
import { describeCells } from './xlsx/sheet.mjs';
import { FORMAT } from './xlsx/index.mjs';
import { Seen, keepRaw } from './xlsx/raw.mjs';
import { Tail } from './xlsx/table.mjs';

const DELIMITERS = [';', '\t', ','];
const SAMPLE = { chars: 64 * 1024, rows: 50 };

/** UTF-8 with or without BOM, UTF-16 with BOM ("Unicode text" of Excel), else the Windows code page of Central Europe. */
export function decode(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return new TextDecoder('windows-1250').decode(bytes); }
}

/** Calls `on(row, col, value)` for every field and `end(row, cols)` for every line; `end` returns false to stop. A quote opens only at the start of a field. */
function parse(text, delimiter, on, end = () => true) {
  let row = 1, col = 1, at = 0;
  while (at < text.length) {
    let value = '';
    if (text[at] === '"') {
      const parts = [];
      let size = 0;
      for (at++; at < text.length; at++) {
        let quote = text.indexOf('"', at);
        if (quote < 0) quote = text.length;
        if (size < LIMITS.cellChars) parts.push(text.slice(at, Math.min(quote, at + LIMITS.cellChars)));
        size += quote - at + 1;
        at = quote + 1;
        if (text[at] !== '"') break;
        parts.push('"');
      }
      value = parts.join('');
    }
    const from = at;
    while (at < text.length && text[at] !== delimiter && text[at] !== '\n' && text[at] !== '\r') at++;
    value = (value + text.slice(from, Math.min(at, from + LIMITS.cellChars))).slice(0, LIMITS.cellChars);
    on(row, col, value);
    if (text[at] === delimiter) { at++; col++; continue; }
    if (end(row, col) === false) return;
    at += text[at] === '\r' && text[at + 1] === '\n' ? 2 : 1;
    row++;
    col = 1;
  }
}

/** The one that cuts most lines into the same number (over 1) of fields. */
function bestDelimiter(text) {
  const sample = text.slice(0, SAMPLE.chars);
  let best = { delimiter: DELIMITERS[0], share: 0, rows: 0 };
  for (const delimiter of DELIMITERS) {
    const tally = new Map();
    let rows = 0;
    parse(sample, delimiter, () => {}, (row, cols) => { tally.set(cols, (tally.get(cols) ?? 0) + 1); rows = row; return row < SAMPLE.rows; });
    const [cols = 1, count = 0] = [...tally].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0] ?? [];
    const share = cols > 1 ? count / rows : 0;
    if (share > best.share) best = { delimiter, share, rows };
  }
  return best;
}
const findDelimiter = (text) => bestDelimiter(text).delimiter;
/** Is a text without a name of a table (.txt, a listing of another program) one? Nearly every line has to have the same number of fields, else it is read as a document. */
export function looksLikeTable(text) {
  const { share, rows } = bestDelimiter(text);
  return rows > 1 && share >= 0.8;
}

const NUMBER = String.raw`[-+]?(?:\d{1,3}(?:[ \u00a0\u202f.,']\d{3})+|\d+)(?:[.,]\d+)?`;
const TYPES = [
  ['date', /^(?:\d{1,2}[./-] ?\d{1,2}[./-] ?\d{2,4}|\d{4}-\d{2}-\d{2})(?:[ T]\d{1,2}:\d{2}(?::\d{2})?)?$/],
  ['number', new RegExp(`^${NUMBER}$`)],
  ['percent', new RegExp(String.raw`^${NUMBER}\s?%$`)],
  ['money', new RegExp(String.raw`^(?:(?:Kč|CZK|€|EUR|\$|£)\s?${NUMBER}|${NUMBER}\s?(?:Kč|CZK|€|EUR|\$|£))$`, 'i')],
];
const typeOf = (v) => (v.length <= 40 && TYPES.find(([, re]) => re.test(v))?.[0]) || 'text';

/** @param {Uint8Array} bytes @param {object} [o] the options of `readExcel` @throws {IntakeError} */
export async function readCsv(bytes, { includeValues = false, keepValues = false, rows = false, redact, limits = LIMITS, now } = {}) {
  if (!(bytes instanceof Uint8Array)) throw new IntakeError('notCsv');
  if (!bytes.length) throw new IntakeError('empty');
  if (bytes.length > limits.fileBytes) throw new IntakeError('tooBig');
  const tick = deadline(limits.millis, now);
  let text = decode(bytes);
  if (text.includes('\0')) throw new IntakeError('notCsv');
  const named = /^sep=([;,\t])\r?\n/i.exec(text); // a line for Excel, not data
  if (named) text = text.slice(named[0].length);
  const seen = keepValues ? new Seen(bytes.length) : null;
  const cells = new Map(), tail = rows ? new Tail() : undefined;
  let count = 0, maxRow = 0, maxCol = 0, truncated = false;
  parse(text, named?.[1] ?? findDelimiter(text), (row, col, value) => {
    if (++count % 1024 === 0) tick();
    if (value.trim() === '') return;
    seen?.add(value);
    maxRow = row;
    maxCol = Math.max(maxCol, col);
    const cell = () => ({ type: typeOf(value.trim()), value, formula: false, bold: false });
    if (count > LIMITS.cells) { truncated = true; if (col <= LIMITS.columns) tail?.add(row, col, cell()); return; }
    if (col > LIMITS.columns) return;
    if (!cells.has(row)) cells.set(row, new Map());
    cells.get(row).set(col, cell());
  });
  // text above numbers or dates is a header; whether its words may be shown is not decided here
  const [first, ...rest] = [...cells.keys()].slice(0, SAMPLE.rows);
  const tableRows = new Set(rest.some((r) => [...cells.get(r).values()].some((c) => c.type !== 'text')) ? [first] : []);
  const data = { cells, formulas: [], validations: [], maxRow, maxCol, truncated, filterRows: new Set(), tail };
  const { raw, ...sheet } = describeCells(data, { includeValues, clean: cleaner(redact, tick), tableRows, keep: keepValues, table: rows, tick });
  return keepRaw({
    format: FORMAT, valuesIncluded: includeValues, sheets: [{ name: 'CSV', hidden: false, ...sheet, buttons: [] }],
    names: [], externalLinks: [], connections: false, unread: [], macros: { status: 'none', modules: [] },
  }, raw && { seen, sheets: [{ name: '', tables: [], ...raw }], names: [], files: [] });
}
