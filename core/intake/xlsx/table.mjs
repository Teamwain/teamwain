// core/intake/xlsx/table.mjs — the rows of a sheet for an example a person gave (T98, #962): the first and the last ones, each formula with its result.
// Only for `rows: true` (cli.mjs --rows); the description for a preview never comes here. What is left out is always said. Browser and Node.
import { LIMITS } from './limits.mjs';
import { colLetters } from './cells.mjs';

/** The end of a sheet over the cap of cells: only the newest rows are kept, so memory stays small and the last row (a total) is never lost. */
export class Tail {
  rows = new Map();
  lost = new Set(); // rows whose cells were let go; a part of such a row may be among the kept cells

  add(row, col, cell) {
    if (!this.rows.has(row)) {
      this.rows.set(row, new Map());
      if (this.rows.size > LIMITS.tableTail) {
        const [oldest] = this.rows.keys();
        this.rows.delete(oldest);
        this.lost.add(oldest);
      }
    }
    this.rows.get(row).set(col, cell);
  }
}

const isBlank = (c) => !c.formula && c.value.trim() === '';

/** One row as an object: letter of the column -> text, or { value, formula } with the result Excel saved (null = none saved). */
function rowOf(number, cells, clean) {
  const list = [...cells].filter(([, c]) => !isBlank(c)).sort(([a], [b]) => a - b);
  const render = (max) => {
    const out = { row: number };
    let cut = 0;
    const text = (s) => { const t = clean(s, max, true); if (t.length > max) cut++; return t; };
    for (const [col, c] of list) {
      const value = c.value === '' ? null : text(c.value);
      const date = c.type === 'date' && { type: 'date' };
      const formula = c.formula && { formula: c.text ? `=${text(c.text)}` : c.like ? `as in ${c.like}` : 'not readable' };
      out[colLetters(col)] = formula || date ? { value, ...date, ...formula } : value;
    }
    return { out, cut, chars: JSON.stringify(out).length };
  };
  const whole = render(LIMITS.tableCellChars);
  return whole.chars <= LIMITS.tableRowChars ? whole : render(Math.max(10, Math.floor(LIMITS.tableRowChars / list.length / 3)));
}

/** @returns {{ head: object[], tail: object[], total: number, last: number, lastColumn: number }} `total` = rows with content, null when some were let go */
export function tableOf(data, clean) {
  const all = new Map(data.cells);
  for (const [r, cells] of data.tail?.rows ?? []) all.set(r, new Map([...(all.get(r) ?? []), ...cells]));
  for (const r of data.tail?.lost ?? []) all.delete(r);
  const rows = [...all.keys()].filter((r) => [...all.get(r).values()].some((c) => !isBlank(c))).sort((a, b) => a - b);
  const short = rows.length <= LIMITS.tableHead + LIMITS.tableTail;
  const render = (list) => list.map((r) => rowOf(r, all.get(r), clean));
  return {
    head: render(short ? rows : rows.slice(0, LIMITS.tableHead)), tail: short ? [] : render(rows.slice(-LIMITS.tableTail)),
    total: data.tail?.lost.size ? null : rows.length, last: rows.at(-1) ?? 0, lastColumn: data.maxCol,
  };
}

const chars = (t) => [...t.head, ...t.tail].reduce((n, r) => n + r.chars, 0);

/** Lets go rows from the middle of the longest tables until all of them fit; the first and the last row of every sheet stay. */
function fit(tables) {
  const sizes = new Map(tables.map((t) => [t, chars(t)]));
  let sum = [...sizes.values()].reduce((a, b) => a + b, 0);
  while (sum > LIMITS.tableChars) {
    const t = tables.filter((x) => x.head.length + x.tail.length > 2).sort((a, b) => sizes.get(b) - sizes.get(a))[0];
    if (!t) return;
    if (!t.tail.length) t.tail = t.head.splice(Math.ceil(t.head.length / 2));
    const gone = t.head.length >= t.tail.length ? t.head.pop() : t.tail.shift();
    sizes.set(t, sizes.get(t) - gone.chars);
    sum -= gone.chars;
  }
}

/** The tables of a book as lines of text; the first line says whether anything is missing, `alsoMissing` = outside of the tables (rest.mjs). Every string is cleaned already. */
export function tableText(book, alsoMissing = []) {
  const tables = book.sheets.map((s) => ({ ...s.table, head: [...s.table.head], tail: [...s.table.tail] }));
  fit(tables);
  const missing = book.unread.includes('sheets') ? [`sheets after number ${LIMITS.sheets}`] : [];
  const lines = tables.flatMap((t, i) => {
    const name = `Sheet ${i + 1} "${book.sheets[i].name}"`;
    const shown = t.head.length + t.tail.length;
    const gap = t.total === null || shown < t.total;
    const from = t.head.at(-1)?.out.row, to = t.tail[0]?.out.row;
    const cut = [...t.head, ...t.tail].reduce((n, r) => n + r.cut, 0);
    if (gap) missing.push(`${name}: rows between ${from} and ${to}`);
    if (t.lastColumn > LIMITS.columns) missing.push(`${name}: columns after ${colLetters(LIMITS.columns)}`);
    if (cut) missing.push(`${name}: ends of ${cut} long texts (marked with …)`);
    const json = (r) => JSON.stringify(r.out);
    return ['', `${name}: ${gap ? `${shown} rows shown${t.total === null ? '' : ` of ${t.total}`}` : `all ${shown} rows`}, the last one is row ${t.last}.`,
      ...t.head.map(json), ...(gap ? [`(rows between ${from} and ${to} are NOT shown)`] : []), ...t.tail.map(json)];
  });
  missing.push(...alsoMissing);
  return [missing.length ? `ONLY A PART IS SHOWN. Missing: ${missing.join('; ')}.` : 'All rows and columns are shown.',
    'A date from Excel may be a number of days. A formula with the value null has no saved result.', ...lines].join('\n');
}
