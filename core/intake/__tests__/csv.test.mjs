// T73d (#839): a .csv gives the same result as a workbook. All people here are made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readCsv } from '../csv.mjs';
import { privateDescription } from '../private.mjs';
import { plain } from '../xlsx/raw.mjs';
import { LIMITS, describeExcel, readExcel } from '../xlsx/index.mjs';
import { workbook } from './build.mjs';

const bytes = (s) => new TextEncoder().encode(s);
const open = (data, o) => readCsv(typeof data === 'string' ? bytes(data) : data, { includeValues: true, ...o });
const samples = async (data) => (await open(data)).sheets[0].samples;

test('semicolon, comma and tab; decimal commas do not confuse them; `sep=` is not data', async () => {
  for (const d of [';', ',', '\t']) {
    const { sheets: [s] } = await open(`Jméno${d}Cena\r\nJana${d}12\r\nPetr${d}7\r\n`);
    assert.deepEqual([s.rows, s.cols, s.headerRow, s.columns.map((c) => [c.name, c.type]), s.samples[0]], [3, 2, 1, [['Jméno', 'text'], ['Cena', 'number']], ['Jana', '12']], JSON.stringify(d));
  }
  assert.deepEqual((await samples('Jméno;Cena\nJana;1,5\nPetr;2,5'))[0], ['Jana', '1,5']);
  assert.deepEqual((await samples('sep=,\nCena,Datum\n1,"2;3"'))[0], ['1', '2;3']);
});

test('quotes hold the delimiter, a line break and a doubled quote', async () => {
  const [row] = await samples('Název;Popis;Cena\n"Šroub; M8";"první\nřádek a ""x""";12\n');
  assert.deepEqual(row, ['Šroub; M8', 'první řádek a x', '12']);
  assert.equal((await open('Cena\n"nezavřená;\n1')).sheets[0].rows, 2);
});

test('UTF-8 with BOM, UTF-16 and Windows-1250', async () => {
  const text = 'Příjmení;Cena\něščřž;1\n';
  const table = { ř: 0xf8, í: 0xed, ě: 0xec, š: 0x9a, č: 0xe8, ž: 0x9e };
  for (const data of [bytes(`\ufeff${text}`), new Uint8Array(Buffer.from(`\ufeff${text}`, 'utf16le')), Uint8Array.from(text, (c) => table[c] ?? c.charCodeAt(0))]) {
    const { sheets: [s] } = await open(data);
    assert.deepEqual([s.columns[0].name, s.samples[0][0]], ['Příjmení', 'ěščřž']);
  }
});

test('types of columns from the way they are written', async () => {
  const { sheets: [s] } = await open('a;b;c;d;e\n1 234,50;21 %;12. 5. 2026;300 Kč;x\n-7;3%;2026-05-12;€ 5;y');
  assert.deepEqual(s.columns.map((c) => c.type), ['number', 'percent', 'date', 'money', 'text']);
});

test('the same shape as a workbook, no value by default, nothing private in the private text', async () => {
  const text = 'Jméno;Plat Nováka;E-mail\nJana Tajná;45 200;jana@example.com\nPetr Tajný;312;x\n';
  const book = await readCsv(bytes(text), { keepValues: true });
  const excel = await readExcel(workbook({ sheets: [{ name: 'A', rows: [['a']] }] }));
  assert.deepEqual([Object.keys(book).sort(), Object.keys(book.sheets[0]).sort()], [Object.keys(excel).sort(), Object.keys(excel.sheets[0]).sort()]);
  for (const lang of ['cs', 'en', 'de']) {
    const all = plain(JSON.stringify(book) + describeExcel(book, lang) + privateDescription(book, { lang }).text);
    for (const value of ['tajn', 'jana', 'petr', '45', '200', '312', 'novak', 'example']) assert.ok(!all.includes(value), `${lang}: ${value}`);
  }
  const counted = await readCsv(bytes(`Cena\n${'1\n'.repeat(118)}120\n`), { keepValues: true });
  assert.ok(!privateDescription(counted).text.includes('120'), 'the number of rows equals a cell');
  const { hidden } = privateDescription(book, { lang: 'cs' });
  assert.deepEqual(hidden.map((h) => [h.kind, h.original]), [['column', 'Plat Nováka']]);
});

test('the limits of the reader hold: size, time, cells, columns; a binary file is refused', async () => {
  const refused = (data, code, o) => assert.rejects(readCsv(data, o), (e) => e.name === 'IntakeError' && e.code === code, code);
  await refused(bytes('a;b'), 'tooBig', { limits: { ...LIMITS, fileBytes: 2 } });
  await refused(new Uint8Array([1, 0, 2, 0]), 'notCsv');
  await refused(new Uint8Array(), 'empty');
  await refused('a;b', 'notCsv');
  let time = 0;
  await refused(bytes('1;2\n'.repeat(5000)), 'timeout', { now: () => (time += 9000) });
  const long = (await readCsv(bytes(`${'1;'.repeat(9)}1\n`.repeat(LIMITS.cells / 10 + 1)))).sheets[0];
  assert.deepEqual([long.cut, long.rows], [['cells'], LIMITS.cells / 10 + 1]);
  const wide = (await readCsv(bytes(`${'1;'.repeat(LIMITS.columns)}987654`), { keepValues: true }));
  assert.deepEqual([wide.sheets[0].columns.length, wide.sheets[0].cut], [LIMITS.columns, ['columns']]);
});
