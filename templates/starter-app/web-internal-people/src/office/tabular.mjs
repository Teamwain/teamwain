// A table out of an Excel or CSV file (T103e, #1203): the names of columns and the rows, values as text or numbers. Formulas come as the result Excel saved, nothing is computed and no macro is read.
import { decode } from '../../../../../core/intake/csv.mjs';
import { address, formatKind } from '../../../../../core/intake/xlsx/cells.mjs';
import { parseXml } from '../../../../../core/intake/xlsx/xml.mjs';
import { openZip } from '../../../../../core/intake/xlsx/zip.mjs';

export const LIMITS = Object.freeze({ columns: 40, far: 120, rows: 20_000, chars: 5_000_000, cell: 2000, name: 60 });
/** A text that is too long ends with a mark, so nobody takes a part of it for the whole. */
export const long = (text) => (text.length > LIMITS.cell ? `${text.slice(0, LIMITS.cell - 4)} […]` : text);
/** A name of a column the way it is kept: marks nobody sees (a soft hyphen, a letter put together of two) would make two names of one. */
export const tidy = (v) => String(v ?? '').normalize('NFC').replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim();
const DAY = 86_400_000, EPOCH = Date.UTC(1899, 11, 30), EPOCH_1904 = Date.UTC(1904, 0, 1); // Excel on older Macs counts the days from 1904
const TOP = 30; // the names of the columns stand somewhere in the first rows, a title may be above them
const stop = (why) => { throw Object.assign(new Error(why), { name: 'NoTable', why }); };

async function sheetNames(zip) {
  const sheets = [], targets = new Map();
  let from = EPOCH;
  parseXml(await zip.read('xl/workbook.xml'), { open(n, a) { if (n === 'workbookPr' && /^(?:1|true)$/.test(a.date1904 ?? '')) from = EPOCH_1904; if (n === 'sheet') sheets.push({ name: a.name, id: a['r:id'], hidden: (a.state ?? 'visible') !== 'visible' }); } });
  parseXml(await zip.read('xl/_rels/workbook.xml.rels'), { open(n, a) { if (n === 'Relationship') targets.set(a.Id, a.Target); } });
  return Object.assign(sheets.map((s) => ({ ...s, part: `xl/${String(targets.get(s.id) ?? '').replace(/^\/?(?:xl\/)?/, '')}` })), { from });
}
async function texts(zip) {
  const out = [];
  if (!zip.has('xl/sharedStrings.xml')) return out;
  let now = null, inT = false, skip = false;
  parseXml(await zip.read('xl/sharedStrings.xml'), { open(n) { if (n === 'si') now = ''; else if (n === 'rPh') skip = true; else if (n === 't') inT = true; }, text(s) { if (inT && !skip && now !== null) now += s; }, close(n) { if (n === 'si') { out.push(long(now)); now = null; } else if (n === 'rPh') skip = false; else if (n === 't') inT = false; } });
  return out;
}
/** For each cell style: is it a date? */
async function dates(zip) {
  const codes = new Map(), kinds = [];
  let inCells = false;
  if (zip.has('xl/styles.xml')) parseXml(await zip.read('xl/styles.xml'), { open(n, a) { if (n === 'numFmt') codes.set(Number(a.numFmtId), a.formatCode); else if (n === 'cellXfs') inCells = true; else if (inCells && n === 'xf') kinds.push(formatKind(Number(a.numFmtId ?? 0), codes.get(Number(a.numFmtId))) === 'date'); }, close(n) { if (n === 'cellXfs') inCells = false; } });
  return kinds;
}
const dateText = (n, from) => { const d = new Date(from + Math.round(n * DAY)); return Number.isNaN(d.getTime()) ? String(n) : d.toISOString().slice(0, n % 1 ? 16 : 10); };

async function excelRows(bytes, sheet) {
  const zip = openZip(bytes), all = await sheetNames(zip), found = sheet ? all.find((s) => s.name === sheet) : all.find((s) => !s.hidden);
  if (!found || !zip.has(found.part)) stop('sheet');
  const [shared, isDate] = [await texts(zip), await dates(zip)], rows = [];
  let row = null, cell = null, field = false, value = '', last = 0, cut = false;
  parseXml(await zip.read(found.part), {
    open(n, a) {
      if (n === 'row') { row = []; last = 0; } else if (n === 'c') { const col = a.r ? address(a.r)?.col : last + 1; cell = { col, t: a.t, s: Number(a.s ?? 0) }; last = col; value = ''; } else if (n === 'v' || n === 't') field = true;
    },
    text(s) { if (field && value.length <= LIMITS.cell) value += s; },
    close(n) {
      if (n === 'v' || n === 't') field = false;
      else if (n === 'c') { if (value !== '' && cell.col > LIMITS.far) cut = true; else if (value !== '') row[cell.col - 1] = cell.t === 's' ? shared[Number(value)] ?? '' : cell.t === 'b' ? value === '1' : cell.t === 'str' || cell.t === 'inlineStr' || cell.t === 'e' || cell.t === 'd' ? long(value) : isDate[cell.s] ? dateText(Number(value), all.from) : Number(value); cell = null; }
      else if (n === 'row') { rows.push(Array.from(row, (v) => v ?? null)); row = null; }
    },
  });
  return { rows, sheets: all.filter((s) => !s.hidden).map((s) => s.name), cut };
}

/** A number of a CSV file, or the text as it is. `1.234` is a thousand in one country and one and a bit in another: what cannot be told stays a text, never a wrong number. */
function numberIn(v, mark) {
  const sign = v.startsWith('-') ? -1 : 1, s = sign < 0 ? v.slice(1) : v, point = mark === ',' ? '.' : ',', thousand = mark === ',' ? ',' : '.';
  if (/^\d{1,15}$/.test(s)) return /^0\d/.test(s) ? v : sign * Number(s);
  const [whole, part, more] = s.split(point), groups = whole.split(thousand);
  if (more === undefined && groups.length > 1 && groups.every((g, i) => (i ? /^\d{3}$/ : /^[1-9]\d{0,2}$/).test(g)) && /^\d{1,10}$/.test(part ?? '')) return sign * Number(`${groups.join('')}.${part}`);
  const [, a, dot, b] = /^(\d{1,15})([.,])(\d{1,10})$/.exec(s) ?? [];
  return a === undefined || /^0\d/.test(a) || ((dot === thousand || mark === '\t') && b.length === 3) ? v : sign * Number(`${a}.${b}`);
}

function csvRows(bytes) {
  const text = decode(bytes).replace(/^\uFEFF/, ''), first = text.slice(0, 20_000).replace(/"(?:[^"]|"")*"/g, '').split(/\r?\n/).filter((l) => l.trim()).slice(0, 20); // a mark inside quotes divides nothing
  const mark = [';', '\t', ','].map((d) => [d, first.map((l) => l.split(d).length).sort((a, b) => b - a)[Math.floor(first.length / 2)] ?? 1]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = [];
  let row = [], at = 0;
  while (at < text.length) {
    let v = '';
    if (text[at] === '"') { at += 1; for (;;) { const q = text.indexOf('"', at); v += text.slice(at, q < 0 ? undefined : q); at = q < 0 ? text.length : q + 1; if (text[at] !== '"') break; v += '"'; at += 1; } }
    const end = at; while (at < text.length && text[at] !== mark && text[at] !== '\n' && text[at] !== '\r') at += 1;
    v = long((v + text.slice(end, at)).trim());
    row.push(v === '' ? null : numberIn(v, mark));
    if (text[at] === mark) { at += 1; if (at === text.length) row.push(null); continue; }
    at += text[at] === '\r' && text[at + 1] === '\n' ? 2 : 1;
    rows.push(row); row = [];
  }
  return { rows, sheets: [] };
}

const filled = (r) => r.filter((v) => v !== null && String(v).trim() !== '').length, clean = (v) => tidy(v).slice(0, LIMITS.name).trim();
const isYear = (v) => Number.isInteger(v) && v >= 1900 && v <= 2100;
/** The names in one row: `[place, name]`, each name once. */
function namesIn(row) {
  const names = new Map();
  (row ?? []).forEach((v, i) => { const name = clean(v); if (name && !names.has(name.toLowerCase())) names.set(name.toLowerCase(), [i, name]); });
  return [...names.values()]; // more than anybody may choose are said on the page, not left out
}

/** Everything in one sheet; `cut` = something stands further to the right than we read. @returns {Promise<{ rows: (string|number|boolean|null)[][], sheets: string[], cut: boolean }>} throws `NoTable` with `why` = sheet, many */
export async function readGrid(bytes, { sheet = '', csv = false } = {}) {
  const { rows, sheets, cut = false } = csv ? csvRows(bytes) : await excelRows(bytes, sheet);
  if (rows.length > LIMITS.rows + TOP) stop('many');
  if (JSON.stringify(rows).length > LIMITS.chars) stop('many');
  return { rows, sheets, cut };
}
/** Our guess where the names of the columns are (0 = the first row), -1 = nowhere. Only a guess: a file without names has a person in its first row, so an administrator confirms it before anything is offered. */
export function guessNames(rows) {
  const full = rows.map(filled), width = Math.max(0, ...full.slice(0, 200));
  return rows.findIndex((r, i) => i < TOP && full[i] >= Math.max(1, Math.ceil(width * 0.6)) && r.every((v) => v === null || typeof v === 'string' || isYear(v)) && r.some((v) => typeof v === 'string'));
}
/** The names an administrator confirms: those in the row `top`, or letters when the file has none (`top` = -1). */
export const namesAt = (rows, top) => (top < 0 ? Array.from({ length: Math.min(702, Math.max(0, ...rows.slice(0, 200).map((r) => r.length))) }, (_, i) => String.fromCharCode(...(i < 26 ? [65 + i] : [64 + Math.floor(i / 26), 65 + (i % 26)]))) : namesIn(rows[top]).map(([, name]) => name));
/** The confirmed columns and nothing else: a column somebody adds to the file later is not offered to anybody until an administrator looks at it. `top` = -1 for a file without names. `twice` = the confirmed names that stand there more than once: the first one is read. Throws `NoTable` names = a confirmed column is not there. */
export function tableOf(rows, names, top) {
  if (top < 0) { const place = (n) => [...n].reduce((sum, c) => sum * 26 + c.charCodeAt(0) - 64, 0) - 1; return { columns: names, rows: rows.filter((r) => filled(r) > 0).map((r) => names.map((n) => r[place(n)] ?? null)) }; }
  for (let i = 0; i < Math.min(TOP, rows.length); i += 1) {
    const at = new Map(namesIn(rows[i]).map(([place, name]) => [name.toLowerCase(), place]));
    if (names.every((n) => at.has(n.toLowerCase()))) return { columns: names, twice: names.filter((n) => rows[i].filter((v) => clean(v).toLowerCase() === n.toLowerCase()).length > 1), rows: rows.slice(i + 1).filter((r) => filled(r) > 0).map((r) => names.map((n) => r[at.get(n.toLowerCase())] ?? null)) };
  }
  return stop('names');
}
