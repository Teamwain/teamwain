// The names of columns under a title ("Sklad – hala B", an empty row, then the names): found, offered only as hidden names, and a row of content is never taken for them.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, cpSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { readCsv } from '../csv.mjs';
import { privateDescription } from '../private.mjs';
import { readExcel } from '../xlsx/index.mjs';
import { colLetters } from '../xlsx/cells.mjs';
import { workbook } from './build.mjs';

const STYLES = '<styleSheet><fonts><font/><font><b/></font></fonts><cellXfs><xf/><xf fontId="1"/><xf numFmtId="14"/></cellXfs></styleSheet>';
/** Rows of texts and numbers; `bold` = numbers of bold rows, `null` = an empty cell, `{ d }` = a date. */
const file = (rows, { bold = [], extra = '' } = {}) => {
  const cell = (v, x, y) => (v === null ? '' : typeof v === 'string' ? `<c r="${colLetters(x + 1)}${y + 1}" t="inlineStr" s="${bold.includes(y + 1) ? 1 : 0}"><is><t>${v}</t></is></c>` : `<c r="${colLetters(x + 1)}${y + 1}"${v.d ? ' s="2"' : ''}><v>${v.d ?? v}</v></c>`);
  const data = rows.map((r, y) => `<row r="${y + 1}">${r.map((v, x) => cell(v, x, y)).join('')}</row>`).join('');
  return workbook({ sheets: [{ name: 'List1', rows: [] }], parts: { 'xl/styles.xml': STYLES, 'xl/worksheets/sheet1.xml': `<worksheet><sheetData>${data}</sheetData>${extra}</worksheet>` } });
};
const look = async (rows, o, read = readExcel, describePrivate = privateDescription) => {
  const book = await read(file(rows, o), { keepValues: true });
  const { text, hidden } = describePrivate(book, { lang: 'cs' });
  return { row: book.sheets[0].headerRow, text, names: hidden.filter((h) => h.kind === 'column').map((h) => h.original), all: hidden.map((h) => h.original) };
};
const NAMES = ['Kód dílu', 'Regál', 'Kusů', 'Vydáno'], BODY = [['ND-1', 'Alfa', 5, { d: 46000 }], ['ND-2', 'Beta', 7, { d: 46001 }], ['ND-3', 'Gama', 2, { d: 46002 }]];

/** The reader with one protection of sheet.mjs switched off. */
async function mutated(from, to) {
  const dir = mkdtempSync(join(tmpdir(), 'intake-'));
  try {
    cpSync(join(import.meta.dirname, '..', '..', 'intake'), join(dir, 'intake'), { recursive: true });
    cpSync(join(import.meta.dirname, '..', '..', 'redact'), join(dir, 'redact'), { recursive: true });
    writeFileSync(join(dir, 'package.json'), '{"type":"module"}');
    const path = join(dir, 'intake', 'xlsx', 'sheet.mjs'), src = readFileSync(path, 'utf8');
    assert.equal(src.split(from).length, 2, from);
    writeFileSync(path, src.replace(from, to));
    const [{ readExcel: read }, { privateDescription: describePrivate }] = await Promise.all(['xlsx/index.mjs', 'private.mjs'].map((f) => import(pathToFileURL(join(dir, 'intake', f)))));
    return (rows, o) => look(rows, o, read, describePrivate);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

describe('the names under a title are found', () => {
  const FOUND = {
    'a title, a note and an empty row': [[['Sklad – hala B'], ['Spravuje: Radek'], [], NAMES, ...BODY], 4],
    'a bold title and bold names': [[['Sklad – hala B'], [], NAMES, ...BODY], 3, { bold: [1, 3] }],
    'a title with a month beside it': [[['Sklad', null, 'Říjen'], [], NAMES, ...BODY], 3],
    'texts only, but bold': [[['Dodavatelé'], ['Značka', 'Zástupce'], ['Alfa', 'Radek'], ['Beta', 'Petr']], 2, { bold: [2] }],
    'usual names only': [[['Dodavatelé'], ['Firma', 'Kontakt'], ['Alfa', 'Radek'], ['Beta', 'Petr']], 2],
    'a bold title only': [[['Sklad – hala B'], [], NAMES, ...BODY], 3, { bold: [1] }],
    'a filter': [[['Dodavatelé'], ['Značka', 'Zástupce'], ['Alfa', 'Radek'], ['Beta', 'Petr']], 2, { extra: '<autoFilter ref="A2:B4"/>' }],
  };
  test('each of them; the names wait hidden and nothing of the cells is anywhere', async () => {
    for (const [name, [rows, row, o]] of Object.entries(FOUND)) {
      const out = await look(rows, o);
      assert.equal(out.row, row, name);
      assert.doesNotMatch(out.text, /Kód dílu|Regál|Kusů|Vydáno|Značka|Zástupce|Firma|Kontakt|hala|Říjen|Spravuje/, name);
      assert.doesNotMatch(JSON.stringify(out), /Alfa|Beta|Gama|Radek|Petr|ND-\d|46000/, name);
    }
    assert.deepEqual((await look(...FOUND['a title, a note and an empty row'].toSpliced(1, 1))).names, NAMES);
  });
  test('usual names ("Telefon") are asked about too: the row is our guess', async () => {
    const rows = [['Dodavatelé'], ['Firma', 'Telefon'], ['Alfa', 5], ['Beta', 6]];
    const hidden = async (see) => { const out = await see(rows); assert.deepEqual(out.names, ['Firma', 'Telefon']); assert.doesNotMatch(out.text, /Firma|„Telefon/); };
    await hidden(look);
    await assert.rejects(hidden(await mutated('{ underTitle: true, firstRow', '{ firstRow')), assert.AssertionError);
    assert.deepEqual((await look(rows.slice(1))).names, [], 'a header without a title is shown as before');
  });
  test('the sample row and the types come from the table, not from the title', async () => {
    const { text } = await look(FOUND['a title, a note and an empty row'][0]);
    assert.match(text, /sloupec C \(číslo\), sloupec D \(datum\)/);
    assert.doesNotMatch(text, /—/);
  });
  test('a text table (.csv) too', async () => {
    const book = await readCsv(new TextEncoder().encode('Sklad hala B;;\nRegál;Cena;Kusů\nAlfa;5;1\nBeta;7;2\n'), { keepValues: true });
    assert.equal(book.sheets[0].headerRow, 2);
    assert.doesNotMatch(privateDescription(book, { lang: 'cs' }).text, /Regál|Kusů|Alfa|hala/);
  });
});

describe('a row of content is not taken for names', () => {
  const DOUBT = {
    'people, texts only': [['Kontakty'], ['Radek', 'Praha'], ['Petr', 'Brno'], ['Jana', 'Plzeň']],
    'the first person has no number yet': [['Půjčeno'], ['Radek', 'neví'], ['Petr', 5], ['Jana', 6]],
    'a digit in the row': [['Půjčeno'], ['Radek', 'sklad 7', 'x'], ['Petr', 5, 5], ['Jana', 6, 6]],
    'numbers in the row itself': [['Půjčeno'], ['Radek', 4], ['Petr', 5], ['Jana', 6]],
    'the same text twice': [['Půjčeno'], ['Radek', 'Radek', 'ne'], ['Petr', 5, 5], ['Jana', 6, 6]],
    'more columns below than names': [['Půjčeno'], ['Radek', 'Karel', 'Praha', null], ['Petr', 5, 5, 5], ['Jana', 6, 6, 6]],
    'an e-mail': [['Půjčeno'], ['Radek', 'r@x.cz', 'ne'], ['Petr', 5, 5], ['Jana', 6, 6]],
    'a phone number': [['Půjčeno'], ['Radek', '777000111', 'ne'], ['Petr', 5, 5], ['Jana', 6, 6]],
    'nothing below': [['Půjčeno'], ['Radek', 'Karel']],
    'a wide first row is no title': [['Radek', 'Karel', 'ne'], ['Petra', 'Praha', 'ano', 'x'], ['Petr', 5, 5, 1], ['Jana', 6, 6, 1]],
  };
  const inDoubt = async (see) => { for (const [name, rows] of Object.entries(DOUBT)) { const out = await see(rows); assert.equal(out.row, null, name); assert.deepEqual(out.names, [], name); assert.doesNotMatch(JSON.stringify(out), /Radek|Karel|Petr|Jana|Praha/, name); } };
  test('in doubt nothing is found and nothing of the row is shown', () => inDoubt(look));
  test('mutations: without any one of the conditions a row of content gets through', async () => {
    for (const [from, to] of [
      ["return data.filterRows.has(r) || bold || texts.every(knownHeader) || above ? r : null;", 'return r;'],
      ["(typed > 1 || (typed === 1 && texts.some(knownHeader)))", 'typed > 0'],
      ["!texts.some((v) => /\\d/.test(v)) && ", ''],
      ['new Set(texts).size === texts.length && next.length > 1 && ', 'next.length > 1 && '],
      ['next.every(([col]) => cells.some(([own]) => own === col)) && ', ''],
      ['widest === 1 || widest * 2 <= cells.length', 'true'],
    ]) await assert.rejects(inDoubt(await mutated(from, to)), assert.AssertionError, from);
  });
  test('mutation: without looking under the title the names are lost', async () => {
    const see = await mutated('(alone ? headerUnderTitle(data, rows) : null) ??', '');
    assert.notEqual((await see([['Sklad – hala B'], [], NAMES, ...BODY], { bold: [1] })).row, 3);
  });
  test('a filter on the first row says where the names are', async () => {
    assert.equal((await look([['Seznam'], ['Radek', 'neví', 'x'], ['Petr', 5, 5], ['Jana', 6, 6]], { extra: '<autoFilter ref="A1:A4"/>' })).row, 1);
  });
});
