// T73a (#790, review round 3): small hostile files that must not eat memory or processor time. Each test guards a result AND a time or a step count.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { redactSecrets } from '#core/redact/index.mjs';
import { LIMITS, readExcel } from '../xlsx/index.mjs';
import { openCfb } from '../xlsx/cfb.mjs';
import { parseXml } from '../xlsx/xml.mjs';
import { hideStrings, splitFormula } from '../xlsx/cells.mjs';
import { cfb, vbaProject, workbook } from './build.mjs';

const timed = async (ms, fn) => {
  const from = Date.now();
  const out = await fn();
  assert.ok(Date.now() - from < ms, `took ${Date.now() - from} ms`);
  return out;
};
/** Runs a script with a small heap: an unbounded allocation kills only the child. */
const smallHeap = (body) => {
  const script = `
    const load = (p) => import(new URL(p, ${JSON.stringify(import.meta.url)}).href);
    const { readExcel } = await load('../xlsx/index.mjs');
    const { openCfb } = await load('../xlsx/cfb.mjs');
    const { cfb, workbook } = await load('./build.mjs');
    ${body}`;
  const run = spawnSync(process.execPath, ['--max-old-space-size=256', '--input-type=module', '-e', script], { encoding: 'utf8', timeout: 20_000 });
  assert.equal(run.status, 0, run.stderr.slice(-500));
};
const code = (fn) => { try { fn(); } catch (e) { return e.code; } return 'read'; };

/** A compound file of `count` sectors of 512 bytes; `put(sector, offset, value)` and the header fields are up to the test. */
function rawCfb(count) {
  const b = Buffer.alloc((count + 1) * 512, 0);
  Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(b);
  b.writeUInt16LE(9, 30);
  b.fill(0xff, 76, 512);
  for (const [at, v] of [[48, 1], [56, 4096], [60, 0xfffffffe], [68, 0xfffffffe]]) b.writeUInt32LE(v >>> 0, at);
  return b;
}

test('compound file: a FAT or DIFAT sector named twice and a looping chain are refused at once', async () => {
  const twice = rawCfb(200);
  twice.writeUInt32LE(0, 76);
  twice.writeUInt32LE(0, 80); // the same FAT sector again
  twice.writeUInt32LE(0xfffffffe, 512 + 4);
  const loop = rawCfb(200);
  loop.writeUInt32LE(0, 76);
  loop.writeUInt32LE(1, 512 + 4); // FAT[1] = 1
  const difat = rawCfb(200);
  difat.writeUInt32LE(0, 68);
  difat.fill(0xff, 512, 1024);
  difat.writeUInt32LE(0, 1024 - 4); // the DIFAT sector points at itself
  for (const bytes of [twice, loop, difat]) await timed(2000, () => assert.equal(code(() => openCfb(new Uint8Array(bytes))), 'broken'));
  // the review file: 10 million FAT entries and FAT[0] = 0 must not fit into a small heap either
  smallHeap(`
    const b = Buffer.alloc(150 * 512, 0);
    Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(b);
    b.writeUInt16LE(9, 30);
    for (const [at, v] of [[48, 0], [56, 4096], [60, 0xfffffffe], [68, 1]]) b.writeUInt32LE(v, at);
    for (let s = 1; s <= 140; s++) b.writeUInt32LE(s < 140 ? s + 1 : 0xfffffffe, (s + 2) * 512 - 4);
    try { openCfb(new Uint8Array(b)); process.exit(3); } catch (e) { if (e.code !== 'broken') process.exit(4); }`);
});

test('compound file: streams that share sectors are read only up to a budget; deep storages are refused', async () => {
  const bytes = Buffer.from(cfb({ A: Buffer.alloc(40_000, 1), B: Buffer.from('b') }));
  const streams = openCfb(new Uint8Array(bytes));
  let reads = 0;
  assert.equal(code(() => { for (; reads < 1000; reads++) streams.get('A')(); }), 'tooBig');
  assert.ok(reads <= 3, String(reads));
  let tree = { S: Buffer.from('x') };
  for (let i = 0; i < 20; i++) tree = { ['n'.repeat(30)]: tree };
  assert.equal(code(() => openCfb(cfb(tree))), 'tooDeep');
});

test('a text of millions of entities is cut before it is unescaped', async () => {
  const seen = [];
  parseXml(Buffer.from(`<a>${'&amp;'.repeat(100_000)}</a><b><![CDATA[${'x'.repeat(200_000)}]]></b>`), { text: (s) => seen.push(s) });
  assert.ok(seen[0].length >= LIMITS.sourceChars && seen[0].length <= LIMITS.rawTextChars / 5);
  assert.match(seen[0], /^&+$/); // no half of an entity is left
  assert.equal(seen[1].length, LIMITS.rawTextChars);
  smallHeap(`
    const out = await readExcel(workbook({ sheets: [{ name: 'A', rows: [['x']] }], parts: {
      'xl/sharedStrings.xml': '<sst><si><t>' + '&amp;'.repeat(7_800_000) + '</t></si></sst>' } }));
    if (out.sheets.length !== 1) process.exit(3);`);
});

test('formulas of 8192 apostrophes or brackets are scanned once; the time is checked between cells', async () => {
  for (const unit of ["'", "['", '"', "''x", '[']) {
    const formula = unit.repeat(Math.ceil(8192 / unit.length)).slice(0, 8192);
    await timed(3000, () => { for (let i = 0; i < 300; i++) assert.equal(splitFormula(formula).join(''), formula); });
  }
  assert.equal(hideStrings(`'a' & "Jana" & 'x"y'!A1 & [a'"b] & "Petr`), `'a' & "…" & 'x"y'!A1 & [a'"b] & "…"`);
  assert.equal(hideStrings(`'a"Jana"`), `'a"…"`);
  const rows = Array.from({ length: 2000 }, () => [{ f: "'".repeat(8192) }]);
  const bytes = workbook({ sheets: [{ name: 'A', rows }] });
  const out = await timed(10_000, () => readExcel(bytes));
  assert.equal(out.sheets[0].formulas[0].count, 2000);
  // 2000 cells are about 14 000 XML tokens: only a check per cell sees the clock move this often
  let ticks = 0;
  await readExcel(bytes, { now: () => (ticks++, 0) });
  assert.ok(ticks > 2000, String(ticks));
});

test('the redaction of the caller cannot run past the deadline', async () => {
  let time = 0, calls = 0;
  const redact = (s) => { calls++; time += 1000; return redactSecrets(s); };
  const bytes = workbook({ sheets: [{ name: 'A', rows: [Array(50).fill('x')] }] });
  await assert.rejects(readExcel(bytes, { redact, now: () => time, includeValues: true }), (e) => e.code === 'timeout');
  assert.ok(calls <= LIMITS.millis / 1000 + 2, String(calls));
  const modules = Object.fromEntries(Array.from({ length: 1 }, (_, i) => [`M${i}`, `Sub A${i}()\n  x = 1\nEnd Sub\n`]));
  let sources = 0;
  time = 0;
  await assert.rejects(readExcel(workbook({ sheets: [{ name: 'A', rows: [] }], vba: vbaProject(modules) }), {
    includeValues: true, now: () => time, redact: (s) => { if (s.includes('Sub A')) { sources++; time += 30_000; } return s; },
  }), (e) => e.code === 'timeout');
  assert.equal(sources, 1);
});

test('one button saved as VML and as DrawingML is listed once', async () => {
  const rels = '<Relationships><Relationship Id="b" Type="x/vmlDrawing" Target="../drawings/v.vml"/><Relationship Id="a" Type="x/drawing" Target="../drawings/d.xml"/></Relationships>';
  const out = await readExcel(workbook({ sheets: [{ name: 'A', rows: [['x']] }], parts: {
    'xl/worksheets/_rels/sheet1.xml.rels': rels,
    'xl/drawings/d.xml': '<wsDr><sp macro="[0]!Tisk"></sp></wsDr>',
    'xl/drawings/v.vml': '<xml><shape><textbox>Vytisknout</textbox><FmlaMacro>[0]!Tisk</FmlaMacro></shape></xml>',
  } }));
  assert.deepEqual(out.sheets[0].buttons, [{ label: 'Vytisknout', macro: 'Tisk' }]);
});
