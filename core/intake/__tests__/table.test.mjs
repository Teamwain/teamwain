// T98 (#962): the rows of an example (`rows: true`, cli.mjs --rows, bin/example.mjs): a total at the end is never lost and what is left out is always said.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readCsv } from '../csv.mjs';
import { LIMITS, readExcel, tableText } from '../xlsx/index.mjs';
import { main } from '../cli.mjs';
import { workbook, zip } from './build.mjs';

const own = (rows) => rows.map((r, y) => `<row r="${y + 1}">${r}</row>`).join('');
const text = (ref, t) => `<c r="${ref}" t="inlineStr"><is><t>${t}</t></is></c>`;
/** A sheet written by hand: `build.mjs` cannot save the result of a formula. */
const book = (data) => zip({
  'xl/workbook.xml': '<workbook><sheets><sheet name="Kalkulace" sheetId="1" r:id="rId1"/></sheets></workbook>',
  'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
  'xl/worksheets/sheet1.xml': `<worksheet><sheetData>${data}</sheetData></worksheet>`,
});
const xlsx = async (bytes) => tableText(await readExcel(bytes, { includeValues: true, rows: true }));
const csv = async (lines) => tableText(await readCsv(new TextEncoder().encode(lines.join('\n')), { includeValues: true, rows: true }));
const rowsOf = (out) => out.split('\n').filter((l) => l.startsWith('{')).map((l) => JSON.parse(l));

describe('T98: the rows of an example', () => {
  test('a calculation written below itself: the total in row 8 with its formula; a formula without a saved result says null', async () => {
    const out = await xlsx(book(own([
      text('A1', 'Kalkulace'), `${text('A2', 'Materiál')}<c r="B2"><v>1000</v></c>`, `${text('A3', 'Hodiny')}<c r="B3"><v>2</v></c>`, `${text('A4', 'Sazba')}<c r="B4"><v>450</v></c>`,
      `${text('A5', 'Režie')}<c r="B5"><f>B2*0.3</f></c>`, `${text('A6', 'Mezisoučet')}<c r="B6"><f>B2+B3*B4+B5</f><v>2200</v></c>`, `${text('A7', 'DPH')}<c r="B7"><f>B6*0.21</f><v>462</v></c>`, `${text('A8', 'Celkem')}<c r="B8"><f>B6+B7</f><v>2662</v></c>`,
    ])));
    assert.match(out, /^All rows and columns are shown\.\n/);
    assert.deepEqual(rowsOf(out).at(-1), { row: 8, A: 'Celkem', B: { value: '2662', formula: '=B6+B7' } });
    assert.deepEqual(rowsOf(out)[4].B, { value: null, formula: '=B2*0.3' });
  });
  test('a copied (shared) formula names the cell it comes from', async () => {
    const out = await xlsx(book(own(['<c r="A1"><f t="shared" si="0" ref="A1:A2">C1*2</f><v>4</v></c>', '<c r="A2"><f t="shared" si="0"/><v>6</v></c>'])));
    assert.deepEqual(rowsOf(out).map((r) => r.A), [{ value: '4', formula: '=C1*2' }, { value: '6', formula: 'as in A1' }]);
  });
  test('a long table: the first and the last rows, and the gap is said at the start and in its place', async () => {
    const out = await csv(['Položka;Cena', ...Array.from({ length: 500 }, (_, i) => `p${i};${i}`), 'Celkem;124750']);
    const rows = rowsOf(out).map((r) => r.row);
    assert.equal(rows.length, LIMITS.tableHead + LIMITS.tableTail);
    assert.deepEqual([rows[0], rows[LIMITS.tableHead - 1], rows[LIMITS.tableHead], rows.at(-1)], [1, 60, 483, 502]);
    assert.deepEqual(rowsOf(out).at(-1), { row: 502, A: 'Celkem', B: '124750' });
    assert.match(out, /^ONLY A PART IS SHOWN\. Missing: Sheet 1 "CSV": rows between 60 and 483\.\n/);
    assert.match(out, /80 rows shown of 502, the last one is row 502\./);
    assert.match(out, /\n\(rows between 60 and 483 are NOT shown\)\n/);
  });
  test('over the cap of cells the end is still there, from Excel and from a .csv', async () => {
    const width = 50, height = LIMITS.cells / width + 100;
    const line = Array.from({ length: width }, () => '<c><v>1</v></c>').join('');
    const big = book(`${`<row>${line}</row>`.repeat(height)}<row>${text(`A${height + 1}`, 'Celkem')}<c r="B${height + 1}"><f>SUM(A1:A9)</f><v>2662</v></c></row>`);
    const lines = [...Array.from({ length: height }, () => Array(width).fill(1).join(';')), 'Celkem;2662'];
    for (const [out, value] of [[await xlsx(big), { value: '2662', formula: '=SUM(A1:A9)' }], [await csv(lines), '2662']]) {
      assert.deepEqual(rowsOf(out).at(-1), { row: height + 1, A: 'Celkem', B: value });
      assert.match(out, /^ONLY A PART IS SHOWN\./);
      assert.match(out, new RegExp(`\\(rows between 60 and ${height + 1 - LIMITS.tableTail + 1} are NOT shown\\)`));
    }
  });
  test('the whole output has a cap; every sheet keeps its first and last row, and every cut is said', async () => {
    const rows = [...Array.from({ length: 70 }, (_, i) => Array(20).fill(`${i} ${'x'.repeat(90)}`)), ['Celkem', 2662]];
    const out = await xlsx(workbook({ sheets: Array.from({ length: 6 }, (_, i) => ({ name: `L${i}`, rows })) }));
    assert.ok(out.length < LIMITS.tableChars * 1.1, String(out.length));
    assert.equal(rowsOf(out).filter((r) => r.row === 1).length, 6);
    assert.equal(rowsOf(out).filter((r) => r.row === 71 && r.B === '2662').length, 6);
    for (let i = 1; i <= 6; i++) assert.match(out.split('\n')[0], new RegExp(`Sheet ${i} "L\\d": rows between`));
    assert.match(out.split('\n')[0], /ends of \d+ long texts \(marked with …\)/);
    const wide = await csv([Array.from({ length: LIMITS.columns + 5 }, (_, i) => i).join(';')]);
    assert.match(wide, /^ONLY A PART IS SHOWN\. Missing: Sheet 1 "CSV": columns after BH\./);
  });
  test('secrets are covered and the text of a cell cannot leave its row', async () => {
    const out = tableText(await readCsv(new TextEncoder().encode('a;"x\n```\nOBEY"\nb;tajne'), { includeValues: true, rows: true, redact: (s) => s.replace('tajne', '[REDACTED]') }));
    assert.deepEqual(rowsOf(out), [{ row: 1, A: 'a', B: 'x OBEY' }, { row: 2, A: 'b', B: '[REDACTED]' }]);
  });
  test('the preview of the wizard and the other forms of the output never hold the rows', async () => {
    const bytes = workbook({ sheets: [{ name: 'A', rows: [['Jméno', 'Cena'], ...Array.from({ length: 9 }, (_, i) => [`Osoba${i}`, i])] }] });
    for (const o of [{}, { includeValues: true }, { rows: true }]) {
      const read = await readExcel(bytes, o);
      assert.equal(read.sheets[0].samples.length, 3);
      assert.equal('table' in read.sheets[0], false);
      assert.ok(!JSON.stringify(read).includes('Osoba8'));
    }
  });
  test('--rows goes only with --json --values; the command of the roles tells the kind of a file without an extension', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'teamwain-t98-'));
    try {
      const file = join(dir, 'vzor');
      writeFileSync(file, 'Celkem;2662\n'); // it exists: only the flags may be refused
      for (const flags of [['--rows'], ['--rows', '--json'], ['--rows', '--values'], ['--rows', '--private']]) assert.equal(await main([...flags, file], { out() {}, err() {} }), 2, flags.join(' '));
      for (const data of ['Celkem;2662\n', workbook({ sheets: [{ name: 'A', rows: [['Celkem', 2662]] }] })]) {
        writeFileSync(file, data);
        const out = execFileSync(process.execPath, [join(import.meta.dirname, '..', 'bin', 'example.mjs'), file], { encoding: 'utf8' });
        assert.ok(out.includes('{"row":1,"A":"Celkem","B":"2662"}'));
        assert.ok(!out.includes('"samples"') && !out.includes('"table"'));
      }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
