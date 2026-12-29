// T73a (#790): a hostile or damaged file is refused with a code, never a crash. The reader is pure (browser and Node).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { LIMITS, readExcel } from '../xlsx/index.mjs';
import { decompress, readVba } from '../xlsx/vba.mjs';
import { cfb, vbaProject, workbook, zip } from './build.mjs';

const book = (parts, o) => workbook({ sheets: [{ name: 'A', rows: [['x']] }], parts, ...o });
const refused = (bytes, code, o) => assert.rejects(readExcel(bytes, o), (e) => e.name === 'IntakeError' && e.code === code, code);
const limits = (o) => ({ limits: { ...LIMITS, ...o } });

test('zip bomb: declared size, a lying header, too many parts', async () => {
  const big = 'a'.repeat(200_000);
  await refused(book({ 'xl/big.xml': big }), 'bomb', limits({ entryBytes: 100_000 }));
  await refused(book({ 'xl/a.xml': big, 'xl/b.xml': big }), 'bomb', limits({ totalBytes: 300_000 }));
  await refused(zip({ 'xl/workbook.xml': big }, { declared: { 'xl/workbook.xml': 10 } }), 'bomb');
  await refused(book({ a: '1', b: '2' }), 'tooMany', limits({ entries: 3 }));
  await refused(book(), 'tooBig', limits({ fileBytes: 100 }));
});

test('paths out of the package, XML entities, deep XML and the time budget', async () => {
  for (const name of ['../evil', 'xl/../../evil', '/etc/passwd', 'C:/x', 'xl\\x']) await refused(book({ [name]: 'x' }), 'unsafePath');
  await refused(book({ 'xl/workbook.xml': '<!DOCTYPE a [<!ENTITY x SYSTEM "file:///etc/passwd">]><workbook>&x;</workbook>' }), 'entity');
  await refused(book({ 'xl/workbook.xml': '<a>'.repeat(300) }), 'tooDeep');
  let time = 0;
  await refused(book(), 'timeout', { now: () => (time += 15_000) });
});

test('damaged files, the old format and an encrypted workbook', async () => {
  const good = book();
  await refused(good.subarray(0, good.length - 30), 'broken');
  const flipped = good.slice();
  flipped.fill(0xff, 40, 60);
  await refused(flipped, 'broken');
  await refused(new Uint8Array([1, 2, 3, 4]), 'notExcel');
  await refused(zip({ 'word/document.xml': '<a/>' }), 'notExcel');
  await refused(zip({ 'xl/workbook.bin': 'x' }), 'xlsb');
  await refused(cfb({ Workbook: Buffer.alloc(100) }), 'oldXls');
  await refused(cfb({ EncryptedPackage: Buffer.alloc(100) }), 'encrypted');
});

test('one huge shared string used by many header cells stays within a small heap', () => {
  const script = `
    const { readExcel } = await import(${JSON.stringify(new URL('../xlsx/index.mjs', import.meta.url).href)});
    const { zip } = await import(${JSON.stringify(new URL('./build.mjs', import.meta.url).href)});
    const cells = Array.from({ length: 52 }, (_, i) => '<c r="' + (i < 26 ? '' : 'A') + String.fromCharCode(65 + (i % 26)) + '1" t="s"><v>0</v></c>').join('');
    await readExcel(zip({
      'xl/workbook.xml': '<workbook><sheets><sheet name="A" r:id="r1"/></sheets></workbook>',
      'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="r1" Type="x/worksheet" Target="s.xml"/></Relationships>',
      'xl/sharedStrings.xml': '<sst><si><t>' + 'A'.repeat(16 * 1024 * 1024) + '</t></si></sst>',
      'xl/s.xml': '<worksheet><sheetData><row>' + cells + '</row><row><c r="A2"><v>1</v></c></row></sheetData></worksheet>',
    }));`;
  const run = spawnSync(process.execPath, ['--max-old-space-size=256', '--input-type=module', '-e', script], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr.slice(-500));
});

test('a huge number format repeated by many styles does not stall the reader', async () => {
  const styles = `<styleSheet><numFmts><numFmt numFmtId="164" formatCode="${'[$-'.repeat(20_000)}"/></numFmts><cellXfs>${'<xf numFmtId="164"/>'.repeat(100)}</cellXfs></styleSheet>`;
  const from = Date.now();
  await readExcel(book({ 'xl/styles.xml': styles }));
  assert.ok(Date.now() - from < 5000);
});

test('one drawing referenced many times is read once, buttons are capped and said', () => {
  const script = `
    const { readExcel } = await import(${JSON.stringify(new URL('../xlsx/index.mjs', import.meta.url).href)});
    const { workbook } = await import(${JSON.stringify(new URL('./build.mjs', import.meta.url).href)});
    const rels = Array.from({ length: 40 }, (_, i) => '<Relationship Id="r' + i + '" Type="x/vmlDrawing" Target="../drawings/d.vml"/>').join('');
    const names = Array.from({ length: 20 }, (_, i) => ({ name: 'S' + i, rows: [] }));
    const parts = { 'xl/drawings/d.vml': '<xml>' + Array.from({ length: 100000 }, (_, i) => '<shape><FmlaMacro>M' + i + '</FmlaMacro></shape>').join('') + '</xml>' };
    for (let i = 1; i <= 20; i++) parts['xl/worksheets/_rels/sheet' + i + '.xml.rels'] = '<Relationships>' + rels + '</Relationships>';
    const out = await readExcel(workbook({ sheets: names, parts }));
    if (out.sheets[0].buttons.length !== 40 || !out.unread.includes('buttons')) process.exit(3);`;
  const run = spawnSync(process.execPath, ['--max-old-space-size=256', '--input-type=module', '-e', script], { encoding: 'utf8', timeout: 15_000 });
  assert.equal(run.status, 0, run.stderr.slice(-500));
});

test('columns over the cap are cut and said', async () => {
  const wide = await readExcel(workbook({ sheets: [{ name: 'A', rows: [Array.from({ length: LIMITS.columns + 1 }, () => 1)] }] }));
  assert.deepEqual([wide.sheets[0].columns.length, wide.sheets[0].cut], [LIMITS.columns, ['columns']]);
});

test('MS-OVBA decompression: the example of the specification (copy tokens)', () => {
  const packed = Buffer.from('012fb000236161616263646582660070616768696a013808616b6c00306d6e6f70067102700410727374757610777879 7a003c'.replace(/ /g, ''), 'hex');
  assert.equal(Buffer.from(decompress(packed)).toString(), '#aaabcdefaaaaghijaaaaaklaaamnopqaaaaaaaaaaaarstuvwxyzaaa');
});

test('a long module goes through the regular sectors; a random damage never throws', () => {
  const source = `Sub A()\n${'  x = 1\n'.repeat(2000)}End Sub\n`;
  const good = vbaProject({ Module1: source });
  assert.equal(readVba(good).modules[0].source, source);
  for (let at = 0; at < good.length; at += 97) {
    const bad = good.slice();
    bad.fill(0xfe, at, at + 9);
    assert.ok(['ok', 'locked', 'broken'].includes(readVba(bad).status));
  }
});

test('the library loads in a browser: no node: or #core imports, nothing is evaluated or sent', () => {
  const dir = join(import.meta.dirname, '..', 'xlsx');
  for (const file of readdirSync(dir)) {
    const source = readFileSync(join(dir, file), 'utf8');
    assert.ok(!/from '(node:|#)|\bimport\(|\beval\(|new Function|\bfetch\(|Buffer\./.test(source), file);
  }
});
