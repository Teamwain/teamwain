// core/intake/formula.mjs — a formula or a reference without names, texts and numbers of the file (T73d). It is taken apart into known pieces and put
// together again: what is no known piece does not get into the output (`…`), so a shape nobody thought of is hidden, not shown.
import { colLetters, colNumber, splitFormula } from './xlsx/cells.mjs';
import { FUNCTIONS } from './functions.mjs';
import { isSmall } from './xlsx/raw.mjs';

const MAX_COL = 16384, MAX_ROW = 1048576; // the last cell of a sheet: anything past it is a name, not an address
const AFTER = String.raw`(?![\p{L}\p{M}\p{N}_.(!?\\[])`;
const PIECES = {
  cell: new RegExp(String.raw`\$?([A-Z]{1,3})\$?([1-9]\d{0,6})${AFTER}`, 'uy'),
  cols: new RegExp(String.raw`\$?([A-Z]{1,3}):\$?([A-Z]{1,3})${AFTER}`, 'uy'),
  error: /#(?:REF!|N\/A|VALUE!|DIV\/0!|NAME\?|NUM!|NULL!|SPILL!|CALC!)/y,
  number: /(?<!\d)(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?(?![\p{L}\p{M}\p{N}_.])/uy,
  digits: /\d+/y,
  word: /[\p{L}_\\][\p{L}\p{M}\p{N}_.\\?]*/uy,
  sign: /[-+*/^&=<>(),;:{}%@#$!]|\s+/y,
};
// `:IDA92!` or `:'Ida'!` after a word: it is the first sheet of a range of sheets, even when it looks like the cell EVA85 (LibreOffice writes it without quotes)
const TO_SHEET = /\s*:\s*(?:'|[^\s:!()+*/,;&=<>^-]+!)/y;
const JOINING = new Set(['DATE', 'CONCAT', 'CONCATENATE', 'TEXTJOIN']); // small numbers right inside give one value together: a birth date, a phone number
const TABLE_PARTS = new Set(['#all', '#data', '#headers', '#totals', '#this row']);
const unescapeName = (s) => s.replace(/''/g, "'");
const functionOf = (word) => word.replace(/^_xlfn\.(?:_xlws\.)?/i, '').toUpperCase();
const quoted = (label) => `'${label}'`;

/**
 * Where numbers stand that are joined into one value: next to `&` or right inside DATE(…), brackets included. `ROUND(A1,2)&"x"` does not join its 2.
 * @returns {Set<number>} positions in the formula
 */
function joinedNumbers(formula) {
  const numbers = new Map(), segments = []; // a segment = an argument, or what stands between two comparisons
  const segment = (frame) => { frame.now = { joined: frame.joins, parent: frame.parent }; segments.push(frame.now); return frame; };
  const stack = [segment({ joins: false, parent: null })];
  let from = 0;
  splitFormula(formula).forEach((part, i) => {
    let word = '';
    for (const { 0: s, index } of i % 2 ? [] : part.matchAll(/[\p{L}_\\][\p{L}\p{M}\p{N}_.\\?]*|[\p{N}.][\p{L}\p{M}\p{N}_.]*|[(){},;&=<>]/gu)) {
      const top = stack.at(-1);
      if (s === '(' || s === '{') stack.push(segment({ joins: JOINING.has(functionOf(word)), parent: word ? null : top.now }));
      else if (s === ')' || s === '}') { if (stack.length > 1) stack.pop(); }
      else if (s === '&') top.now.joined = true;
      else if (/^[,;=<>]$/.test(s)) segment(top);
      else if (/^\p{N}/u.test(s)) numbers.set(from + index, top.now);
      word = /^[\p{L}_\\]/u.test(s) ? s : '';
    }
    from += part.length;
  });
  for (const s of segments) s.joined ||= Boolean(s.parent?.joined); // a parent always stands before its children
  return new Set([...numbers].filter(([, s]) => s.joined).map(([at]) => at));
}

/**
 * @param {string} formula as written in the file
 * @param {object} names what stands for a name (private.mjs): number, text, sheet, foreign, file, table, column, name, call -> shown text; isName; tick = the deadline
 * @param {number} max characters of the result; it ends between two pieces
 */
export function hideFormula(formula, names, max) {
  const out = [];
  let size = 0, at = 0, table = null, depth = 0, file = null;
  const match = (re) => { re.lastIndex = at; return re.exec(formula); };
  const nextIs = (c, i) => formula[i] === c;
  const toSheet = (i) => { TO_SHEET.lastIndex = i; return TO_SHEET.test(formula); };
  const joined = joinedNumbers(formula);

  /** One piece from `at`: [shown, length]; null = the rest cannot be read. */
  const piece = () => {
    const c = formula[at];
    if (c === '"') {
      let end = at + 1;
      while (end < formula.length && (formula[end] !== '"' || formula[++end] === '"')) end++;
      const inner = formula.slice(at + 1, end - 1);
      return [inner ? names.text(inner.replace(/""/g, '"')) : '""', end - at];
    }
    if (c === "'") return sheetPiece();
    if (c === '[') return bracketPiece();
    if (c === ']') { if (depth > 0) depth--; if (!depth) table = null; return [']', 1]; }
    let m = match(PIECES.cell);
    if (m && colNumber(m[1]) <= MAX_COL && Number(m[2]) <= MAX_ROW && (nextIs('!', at - 1) || !toSheet(at + m[0].length))) return [m[0], m[0].length];
    m = match(PIECES.cols);
    if (m && [m[1], m[2]].every((l) => colNumber(l) <= MAX_COL && !names.isName(l))) return [m[0], m[0].length];
    if ((m = match(PIECES.error))) return [m[0], m[0].length];
    if ((m = match(PIECES.number))) return [isSmall(m[0]) && !joined.has(at) ? m[0] : names.number(m[0]), m[0].length];
    if ((m = match(PIECES.digits))) return ['…', m[0].length]; // no number: the whole run in one step, else every digit reads the rest again
    if ((m = match(PIECES.word))) return [wordPiece(m[0], at + m[0].length), m[0].length];
    if ((m = match(PIECES.sign))) return [m[0].trim() ? m[0] : ' ', m[0].length];
    return ['…', 1];
  };

  /** 'Jana''s sheet'!  '[1]Jana'!  'C:\dir\[file.xlsx]Jana'!  'Jan:Feb'! */
  const sheetPiece = () => {
    let end = at + 1;
    while (end < formula.length && (formula[end] !== "'" || formula[end + 1] === "'")) end += formula[end] === "'" ? 2 : 1;
    if (end >= formula.length || !nextIs('!', end + 1)) return null;
    const inner = unescapeName(formula.slice(at + 1, end));
    const other = /^[^[\]]*\[([^\]]*)\](.*)$/s.exec(inner);
    const from = other && other[1] !== '0' ? other[1] : null; // the file as written
    const sheets = (other ? other[2] : inner).split(':').map((s) => (from ? names.foreign(from, s) : names.sheet(s)));
    return [quoted(`${from ? `[${names.file(from)}]` : ''}${sheets.join(':')}`), end + 1 - at];
  };

  /** The column of a table, `[#This Row]`, or `[1]` = another file. */
  const bracketPiece = () => {
    if (depth || table !== null) {
      const open = /\[@?(?=\[)/y;
      const outer = match(open);
      if (outer) { depth++; return [outer[0], outer[0].length]; }
    }
    let end = at + 1;
    while (end < formula.length && formula[end] !== ']' && formula[end] !== '[') end += formula[end] === "'" ? 2 : 1;
    if (!nextIs(']', end)) return null;
    let inner = formula.slice(at + 1, end);
    const length = end + 1 - at;
    if (table === null) {
      if (inner === '0') return ['[0]', length];
      file = inner;
      return [`[${names.file(inner)}]`, length];
    }
    const of = table;
    if (!depth) table = null;
    if (inner === '' || TABLE_PARTS.has(inner.toLowerCase())) return [`[${inner}]`, length];
    const row = inner[0] === '@' ? '@' : '';
    inner = inner.slice(row.length).replace(/'(.)/gs, '$1');
    return [`[${row}${inner ? names.column(of, inner) : ''}]`, length];
  };

  const wordPiece = (word, after) => {
    const from = file;
    file = null;
    const first = from ? nextIs(']', at - 1) && toSheet(after) : (nextIs(':', after) || toSheet(after)) && names.isSheet(word) && !names.isName(word);
    if (nextIs('!', after) || first) {
      if (from && nextIs(':', after)) file = from;
      return quoted(from ? names.foreign(from, word) : names.sheet(word));
    }
    if (nextIs('(', after)) {
      const known = functionOf(word);
      return FUNCTIONS.has(known) ? known : names.call(word);
    }
    if (/^(?:TRUE|FALSE)$/i.test(word)) return word.toUpperCase();
    if (nextIs('[', after)) { table = word; return names.table(word); }
    return names.name(word);
  };

  while (at < formula.length) {
    names.tick();
    const got = piece();
    const [shown, length] = got ?? ['…', formula.length - at]; // a quote or a bracket that does not close: nothing after it is safe to read
    const width = names.width(shown);
    if (size + width > max) { out.push('…'); break; }
    if (shown !== '…' || out.at(-1) !== '…') { out.push(shown); size += width; }
    at += length;
  }
  return out.join('').trim();
}

/** 'C4:F9' -> the letter of its column number `i` (from 0). */
export function columnOf(ref, i) {
  const first = /^\$?([A-Z]{1,3})/.exec(ref)?.[1];
  return first ? colLetters(colNumber(first) + i) : null;
}
