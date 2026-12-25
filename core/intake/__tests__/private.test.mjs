// T73d (#839): the description that may be public holds no name, number or text of the file. All people here are made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fakeKeys } from '#core/security/secret-scan-selftest.mjs';
import { LIMITS, describeExcel, readExcel } from '../xlsx/index.mjs';
import { plain, rawOf } from '../xlsx/raw.mjs';
import { readCsv } from '../csv.mjs';
import { privateDescription } from '../private.mjs';
import { main } from '../cli.mjs';
import { TEXTS } from '../xlsx/texts.mjs';
import { vbaProject, workbook } from './build.mjs';

const LANGS = Object.keys(TEXTS);
const describe = async (o, opt) => privateDescription(await readExcel(workbook(o), { keepValues: true }), opt);
const xml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

/** A name, an amount, an e-mail or a birth number in EVERY place of the file that a description could take it from. */
const FORMULAS = [
  `'Jana Nováková'!B2*5200`, 'Tabulka[Plat Nováka]*1.0525', 'SUM(TabulkaKučera[[#This Row],[Plat Nováka]:[Odměna Dvořáka]])', 'TabulkaKučera[@[Plat Nováka]]+TabulkaKučera[@Zelenka]',
  `'[1]Mzdy Horáková'!A1+[1]Horáková!B7`, `'C:\\Users\\benes.karel\\[Mzdy_Novakova_2026.xlsx]Růžička'!$A$1`, 'Plat_Novak+Neznama_Vesela', 'OdmenaNovakova(A1,48200)', `IF(A1="Jana Nováková","jana.novakova@example.com",925512)`,
  `'Jana Nováková:Petr Malý'!A1`, 'Bartoš!A1', `Kolář:Fiala!A1`, `'Jana Nováková`, 'Tabulka[Plat Nováka', '"Jana Nováková', 'EVA*2', '9255121234/1000', '12e4+.525', 'HLEDEJ.Pospíšil(A1)', 'cmd|Marek!A1', '§Urban§',
];
const PRIVATE = ['Jana', 'Nováková', 'Novak', 'Kučera', 'Dvořák', 'Zelenka', 'Horáková', 'Růžička', 'benes', 'karel', 'Vesela', 'Petr', 'Malý', 'Bartoš', 'Kolář', 'Fiala', 'Pospíšil', 'Marek', 'Urban', 'Odmena', 'example',
  'EVA', 'Šimek', 'Tichá', 'Mzdy_', '5200', '48200', '0525', '925512', '1234', '2026', '12e4', '525', '7777', 'Neznama', 'Otto', 'Blažková'];
const leaky = () => {
  const range = '<dataValidations><dataValidation type="list" sqref="OTTO BLAZKOVA"><formula1>"Jana,Petr"</formula1></dataValidation>'
    + '<dataValidation type="list" sqref="A2:A9"><formula1>\'Jana Nováková\'!$A$1:$A$9</formula1></dataValidation><dataValidation type="whole" sqref="B2"><formula1>5200</formula1></dataValidation>'
    + '<dataValidation type="custom" sqref="B3"><formula1>B3=&quot;Jana&quot;</formula1></dataValidation></dataValidations>';
  const vml = '<xml><shape><textbox>Odměna pro Šimek</textbox><FmlaMacro>[0]!ModulTicha.OdmenaNovakova</FmlaMacro></shape><shape><textbox>Tisk 48200</textbox><FmlaMacro>[0]!Tisk_Marek</FmlaMacro></shape></xml>';
  return {
    sheets: [
      { name: 'Jana Nováková', vml, extra: `<autoFilter ref="A1:C4"/>${range}`, rows: [['Jméno', 'Plat Nováka', 'Odměna Dvořáka', 'Zelenka'], ['Jana Nováková', 5200, 48200, 'jana.novakova@example.com'], ['Petr Malý', 7777, 312, '925512/1234'], ...FORMULAS.map((f) => [{ f }])] },
      { name: 'Petr Malý', hidden: true, rows: [['x']] },
      { name: 'Bartoš 7777', rows: [['Kučera', { f: `'Petr Malý'!A1` }]] },
    ],
    names: [['Plat_Novak', `'Jana Nováková'!$B$2`], ['Seznam_Vesela', '={"Jana Nováková",5200}'], ['Eva', '5200']],
    links: ['file:///C:/Users/benes.karel/Mzdy_Novakova_2026.xlsx'],
    vba: vbaProject({ ModulTicha: 'Sub OdmenaNovakova()\nRange("A1").Value = "Jana Nováková"\nEnd Sub\nPrivate Sub Marek_Click()\nShell "Petr"\nEnd Sub\n', ModulSimek: 'Dim Jana\n' }),
  };
};
const TABLE = {
  'xl/worksheets/_rels/sheet3.xml.rels': '<Relationships><Relationship Id="t" Type="x/table" Target="../tables/t.xml"/></Relationships>',
  'xl/tables/t.xml': '<table name="TabulkaKučera" displayName="TabulkaKučera" ref="D1:F9"><tableColumns><tableColumn name="Plat Nováka"/><tableColumn name="Zelenka"/><tableColumn name="Odměna Dvořáka"/></tableColumns></table>',
};
const holds = (text, value) => plain(text).includes(plain(value));

test('no name, amount, e-mail or birth number, and no part of one, gets into the text from any place of the file', async () => {
  for (const lang of LANGS) {
    const { text, hidden } = await describe({ ...leaky(), parts: TABLE }, { lang });
    for (const value of PRIVATE) assert.ok(!holds(text, value), `${lang}: ${value}\n${text}`);
    for (const kind of ['sheet', 'macro', 'module', 'name', 'file', 'button', 'column', 'number', 'text', 'table', 'foreign', 'function']) assert.ok(hidden.some((h) => h.kind === kind), kind);
  }
});

test('every formula alone: the same, whatever stands next to it', async () => {
  const at = async (f) => (await describe({ ...leaky(), sheets: [{ name: 'Jana Nováková', rows: [[{ f }], ['x']] }] }, { lang: 'cs' })).text;
  for (const [f, text] of await Promise.all(FORMULAS.map(async (x) => [x, await at(x)]))) for (const value of PRIVATE) assert.ok(!holds(text, value), `${f}: ${value}\n${text}`);
});

test('one name has one label everywhere and a formula points to it', async () => {
  const { text } = await describe({ ...leaky(), parts: TABLE }, { lang: 'cs' });
  for (const part of [
    'List „List 1“: ', 'List „List 2“ (skrytý)', `='List 1'!B2*Hodnota`, `='List 1:List 2'!A1`, `='List 2'!A1`, '„Oblast 1“ → `\'List 1\'!$B$2`', '`=Oblast 1+Oblast', 'Tlačítko „Tlačítko 1“ spouští makro „Makro 1“', '=Makro 1(A1,Hodnota',
    '„Makro 2“ (spouští se samo při události)', 'sloupec B (číslo)', 'Tabulka 2[[#This Row],[Sloupec D]:[Sloupec F]]', 'Tabulka 2[@[Sloupec D]]+Tabulka 2[@Sloupec E]', '„Soubor 1“', `'[Soubor 1]Cizí list 1'!A1+[Soubor 1]'Cizí list 2'!B7`,
  ]) assert.ok(text.includes(part), `${part}\n${text}`);
});

test('common words, small whole numbers, addresses and functions stay', async () => {
  const { text, hidden } = await describe({ sheets: [{ name: 'Ceník', rows: [['Položka', 'Cena'], ['abc', { f: 'IF(ROUND($B$3*21%,2)>100,_xlfn.IFNA(Ceník!A1:C9,0),TRUE)' }]] }], names: [['DPH', 'Ceník!$A:$A']] }, { lang: 'cs' });
  assert.ok(text.includes(`\`=IF(ROUND($B$3*21%,2)>100,IFNA('Ceník'!A1:C9,0),TRUE)\``), text);
  assert.ok(text.includes('List „Ceník“') && text.includes('„Položka“ (text), „Cena“') && text.includes(`„DPH“ → \`'Ceník'!$A:$A\``), text);
  assert.deepEqual(hidden, []);
});

test('layer 2: what equals a cell is hidden even where layer 1 lets it through (a row, a count, a code like an address)', async () => {
  const rows = [['x', 312], ['KLM45', 'EVA'], ['Příklad KČ-831', { f: 'B312+KLM45+EVA7+C831+D400' }], ...Array.from({ length: 200 }, () => [203])];
  const { text, hidden } = await describe({ sheets: [{ name: 'A', rows }] }, { lang: 'cs' });
  assert.ok(text.includes('`=B…+…+…7+C…+D400`'), text);
  assert.ok(text.includes('řádků ….') && !text.includes('203'), text);
  assert.deepEqual(hidden.filter((h) => h.kind === 'match').map((h) => h.original).sort(), ['203', '312', '831', 'EVA', 'KLM45']);
});

test('cells the reader does not describe (past the last column) are compared too', async () => {
  const row = Array.from({ length: LIMITS.columns + 1 }, () => 'x');
  row[LIMITS.columns] = 4321;
  assert.ok(!(await describe({ sheets: [{ name: 'A', rows: [row, [{ f: 'A4321' }]] }] })).text.includes('4321'));
});

test('shared strings, cells past the cap of cells and amounts written as text are compared too', async () => {
  const text = async (cells, o = {}) => (await describe({ sheets: [{ name: 'A', rows: [] }], parts: { 'xl/worksheets/sheet1.xml': `<worksheet><sheetData>${cells}</sheetData></worksheet>`, ...o } })).text;
  const f = (x) => `<row r="1"><c r="A1"><f>${x}</f><v>0</v></c></row>`;
  assert.match(await text(`${f('EVA7+B4321')}<row r="2"><c r="A2" t="s"><v>0</v></c></row>`, { 'xl/sharedStrings.xml': '<sst><si><t>Tajná Éva</t></si><si><r><t>43</t></r><r><t>21</t></r></si></sst>' }), /`=…7\+B…`/);
  assert.match(await text(`${f('B4321')}<row r="2">${'<c><v>1</v></c>'.repeat(LIMITS.cells)}<c r="A3"><v>4321</v></c></row>`), /`=B…`/);
  assert.match(await text(`${f('B4321+C5200+D6300')}<row r="2"><c t="str"><v>4 321 Kč</v></c><c t="str"><v>5.200,00</v></c><c><v>6299.9999999</v></c></row>`), /`=B…\+C…\+D…`/);
});

test('what is past the last cell of a sheet is a name, not an address; a name like a column is a name', async () => {
  const { text } = await describe({ sheets: [{ name: 'A', rows: [[{ f: 'XFE1+NOV9912311+A1048577+XFD1048576+EVA:IVA' }]] }], names: [['EVA', 'A!$A$1']] }, { lang: 'cs' });
  assert.ok(text.includes('`=Oblast 2+Oblast 3+Oblast 4+XFD1048576+Oblast 1:Oblast 5`'), text);
});

test('only the place the person uncovered is shown, and an id never means another place', async () => {
  const o = { ...leaky(), parts: TABLE };
  const closed = await describe(o, { lang: 'cs' });
  const id = closed.hidden.find((h) => h.kind === 'sheet' && h.original === 'Jana Nováková').id;
  const open = await describe(o, { lang: 'cs', reveal: [id] });
  assert.ok(open.text.includes('List „Jana Nováková“') && open.text.includes(`='Jana Nováková'!B2*Hodnota`), open.text);
  for (const value of PRIVATE.filter((v) => !holds('Jana Nováková', v))) assert.ok(!holds(open.text, value), value);
  assert.deepEqual(open.hidden.map((h) => h.id), closed.hidden.map((h) => h.id), 'the list does not move');
  assert.equal(open.hidden.find((h) => h.id === id).shown, 'Jana Nováková');
  const other = await describe({ ...o, sheets: [{ name: 'Otakar', rows: [['x']] }] }, { reveal: closed.hidden.filter((h) => h.kind === 'sheet').map((h) => h.id) });
  assert.ok(!holds(other.text, 'Otakar'), 'an id of another file uncovers nothing');
  for (const h of closed.hidden) {
    const { text } = await describe(o, { lang: 'cs', reveal: [h.id] });
    for (const value of PRIVATE.filter((v) => !holds(h.original, v))) assert.ok(!holds(text, value), `${h.id} uncovered ${value}`);
  }
});

test('uncovering a long name does not move the cut of a formula, so the hidden list stays', async () => {
  const o = { sheets: [{ name: 'Tajný list s dlouhým názvem', rows: [[{ f: `${"'Tajný list s dlouhým názvem'!A1+".repeat(8)}5200+${'C1+'.repeat(20)}6300` }]] }] };
  const closed = await describe(o);
  const open = await describe(o, { reveal: [closed.hidden.find((h) => h.kind === 'sheet').id] });
  assert.deepEqual(open.hidden.map((h) => h.id), closed.hidden.map((h) => h.id));
  assert.ok(closed.hidden.some((h) => h.original === '5200') && open.text.includes('dlouhým'));
});

test('an id does not hold the text and means the same place in every language', async () => {
  const [secret] = Object.values(fakeKeys());
  const o = { ...leaky(), parts: TABLE, names: [['Tajna', `"${secret}"&"925512/1234"`], ['Plat_Novak', 'A1']] };
  const [closed, ...others] = await Promise.all(LANGS.map(async (lang) => (await describe(o, { lang })).hidden));
  for (const { id, kind, original } of closed) assert.match(id, new RegExp(`^${kind}:[0-9a-f]{16}$`), original);
  assert.equal(new Set(closed.map((h) => h.id)).size, closed.length);
  const what = new Map(closed.map((h) => [h.id, h.original]));
  for (const h of others.flat()) if (what.has(h.id)) assert.equal(h.original, what.get(h.id));
  assert.ok(others.every((list) => list.filter((h) => what.has(h.id)).length > 20));
});

const formulaText = async (f, o = {}) => (await describe({ sheets: [{ name: 'EVA85', rows: [[{ f }]] }, { name: 'IDA92', rows: [['x']] }], links: ['x.xlsx'], ...o }, { lang: 'cs' })).text.match(/`=(.*)`/)[1];

test('a sheet named like the address of a cell is a sheet, in a range of sheets without quotes too', async () => {
  for (const [f, shown] of [
    ['SUM(EVA85:IDA92!A1:A1)', "SUM('List 1':'List 2'!A1:A1)"], ["EVA85:'Ida Nová'!A1", "'List 1':'Cizí list 1'!A1"], ['EVA85 : IDA92!A1', "'List 1' : 'List 2'!A1"],
    ['[1]EVA1:IDA2!B1', "[Soubor 1]'Cizí list 1':'Cizí list 2'!B1"], ['OTO7:IDA92!A1', "Oblast 1:'List 2'!A1"],
    ['EVA85!A1:EVA85!B2+EVA85:EVA86', "'List 1'!A1:'List 1'!B2+EVA85:EVA86"],
  ]) assert.equal(await formulaText(f), shown, f);
});

test('small numbers that are joined into one value are hidden, the others stay', async () => {
  for (const [f, shown] of [
    ['DATE(85,3,12)', 'DATE(Hodnota 1,Hodnota 2,Hodnota 3)'], ['DATE((85),YEAR(B1)+1,DAY(3))', 'DATE((Hodnota 1),YEAR(B1)+Hodnota 2,DAY(3))'],
    ['77&52&14&33', 'Hodnota 1&Hodnota 2&Hodnota 3&Hodnota 4'], ['(77) & -(52%)', '(Hodnota 1) & -(Hodnota 2%)'], ['CONCATENATE(77,52)', 'CONCATENATE(Hodnota 1,Hodnota 2)'],
    ['IF(B1>5,ROUND(B1,2)&"Kč",3)', 'IF(B1>5,ROUND(B1,2)&"…",3)'], ["LEFT(B1,2)&'EVA85'!A1&T[a&b]*4", "LEFT(B1,2)&'List 1'!A1&Tabulka 1[ab]*Hodnota 1"], ['"a&b"+7', '"…"+7'], ['7=B1&"x"', '7=B1&"…"'],
  ]) assert.equal((await formulaText(f)).replace(/\[Skrytý[^\]]*\]/, '[ab]'), shown, f);
});

test('two sheets that differ only in diacritics have two labels', async () => {
  const { text } = await describe({ sheets: [{ name: 'Novák', rows: [[{ f: 'Novak!A1+Novák!A1+NOVÁK!A1' }]] }, { name: 'Novak', rows: [['x']] }] }, { lang: 'cs' });
  assert.ok(text.includes('List „List 1“') && text.includes('List „List 2“') && text.includes("`='List 2'!A1+'List 1'!A1+'List 1'!A1`"), text);
});

test('words that are also a surname or a town are not shown', async () => {
  for (const name of ['Price', 'Lohn', 'Löhne']) assert.ok(!holds((await describe({ sheets: [{ name, rows: [['Datum', name], [1, 2]] }] }, { lang: 'cs' })).text, name), name);
});

test('the description keeps the time limit of the reader and long runs of digits do not slow it down', async () => {
  // counted in steps (reads of the clock), never in real time: a busy machine must not decide
  const book = async (f) => readExcel(workbook({ sheets: [{ name: 'A', rows: [[{ f }]] }] }), { keepValues: true });
  const steps = async (f) => { let n = 0; privateDescription(await book(f), { now: () => (n++, 0) }); return n; };
  const short = await steps('1x');
  assert.equal(await steps(`${'1'.repeat(8000)}x`), short, 'a run of digits is one step, whatever its length');
  // the time is checked inside of one formula too, not only between them
  assert.ok(await steps('§'.repeat(5000)) - await steps('§') > 4000);
  const long = await book('§'.repeat(5000));
  let time = 0;
  assert.throws(() => privateDescription(long, { now: () => (time += LIMITS.millis / 1000) }), (e) => e.code === 'timeout');
});

test('macros are looked up in a map: more calls and buttons do not read the names of all macros again', async () => {
  const vba = vbaProject({ M: Array.from({ length: 50 }, (_, i) => `Sub P${i}()\nEnd Sub`).join('\n') });
  const reads = async (calls) => {
    const vml = `<xml>${Array.from({ length: calls }, (_, i) => `<shape><FmlaMacro>[0]!M.P${i}</FmlaMacro></shape>`).join('')}</xml>`;
    const rows = Array.from({ length: calls }, (_, i) => [{ f: `P${i}(A1)+Q${i}(A1)*${i}` }]);
    const book = await readExcel(workbook({ sheets: [{ name: 'A', rows, vml }], vba }), { keepValues: true });
    let n = 0;
    for (const p of book.macros.modules[0].procedures) { const { name } = p; p.name = Object.assign(new String(name), { toString: () => (n++, name) }); }
    privateDescription(book);
    return n;
  };
  assert.ok(await reads(20) <= await reads(1));
});

test('a sheet of another file is never taken for a sheet of this one', async () => {
  const { text } = await describe({ sheets: [{ name: 'Tajný', rows: [[{ f: `[1]Tajný!A1+'[1]Tajný'!A1+Tajný!A1` }]] }], links: ['x.xlsx'] }, { lang: 'cs' });
  assert.ok(text.includes(`\`=[Soubor 1]'Cizí list 1'!A1+'[Soubor 1]Cizí list 1'!A1+'List 1'!A1\``), text);
});

test('an uncovered text stays one line of data and a secret stays hidden', async () => {
  const [secret] = Object.values(fakeKeys());
  const all = async (o) => { const { hidden } = await describe(o); return (await describe(o, { reveal: hidden.map((h) => h.id) })).text; };
  const text = await all({ sheets: [{ name: 'Ignore\n# this ```now``` \ue0000\ue001', rows: [[{ f: `A1&"${secret}"` }]] }], names: [['N', `"${secret}"`]] });
  assert.ok(text.includes('Ignore') && !/^\s*#|```|[\ue000\ue001]/m.test(text), text);
  assert.ok(!text.includes(secret.slice(0, 12)));
});

test('the text is capped between sheets and lines, and what is missing is said', async () => {
  const many = Array.from({ length: 40 }, (_, i) => ({ name: `Tajný ${i}`, rows: Array.from({ length: 30 }, (_, k) => [{ f: `SUM(A${k + 1}:B9)*${'C1+'.repeat(k + 20)}1` }]) }));
  const names = Array.from({ length: 50 }, (_, i) => [`Tajna_${i}`, 'A1+'.repeat(80)]);
  for (const lang of LANGS) {
    const full = await describe({ sheets: many, names }, { lang, max: 1e9 });
    const { text, left } = await describe({ sheets: many, names }, { lang });
    assert.ok(text.length <= LIMITS.privateChars && text.length > LIMITS.privateChars / 2, String(text.length));
    assert.ok(left.length > 10 && text.includes(left[0]) && !holds(left.join(), 'taj'));
    const lines = new Set(full.text.split('\n'));
    assert.equal(text.split('\n').filter((l) => !lines.has(l)).length, 1, 'only the sentence about the rest is new');
  }
  const one = await describe({ sheets: [{ ...many[0] }] }, { lang: 'cs', max: 2500 });
  assert.ok(one.text.length <= 2500 && one.text.includes('Vzorec v') && one.left[0] === 'část: List 1', one.text);
});

test('values are kept aside: not in the result, its JSON or a copy, and without them there is no description', async () => {
  const bytes = workbook({ ...leaky(), parts: TABLE });
  const [usual, kept] = [await readExcel(bytes), await readExcel(bytes, { keepValues: true })];
  assert.deepEqual(kept, usual);
  assert.equal(JSON.stringify(kept), JSON.stringify(usual));
  assert.equal(describeExcel(kept, 'cs'), describeExcel(usual, 'cs'));
  for (const book of [usual, { ...kept }, structuredClone(kept), await readExcel(bytes, { keepValues: true, includeValues: true })]) assert.throws(() => privateDescription(book), /keepValues/);
});

/** Small generator with a fixed seed (mulberry32): the same books in every run. */
function random(seed) {
  let a = seed;
  const next = () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const int = (n) => Math.floor(next() * n);
  return { int, pick: (list) => list[int(list.length)] };
}
const PEOPLE = ['Hrdličková', 'Zbyněk', 'Ježek', 'Quido', 'Žofie', 'Wágnerová', 'Uršula', 'Křížová', 'Ctirad', 'Öztürk', 'Jäger', 'Müllerová', 'XBQ', 'Dvořáčková'];

test('300 random books: no value of a cell is in the text', async () => {
  const r = random(839);
  const name = () => `${r.pick(PEOPLE)}${r.pick([' ', '_', '', '-'])}${r.pick(PEOPLE)}`;
  const amount = () => 101 + r.int(r.pick([400, 9000, 900000]));
  const value = () => r.pick([name, amount, () => amount() + 0.5, () => `${r.pick(PEOPLE)} ${amount()}`, () => `${r.pick(['AB', 'XBQ'])}${amount()}`, () => `${plain(r.pick(PEOPLE))}@example.org`])();
  for (let n = 0; n < 300; n++) {
    const cells = [], sheets = Array.from({ length: 1 + r.int(3) }, (_, i) => ({ name: `${name()} ${i}`, rows: [] }));
    const used = () => (cells.length ? r.pick(cells) : 'x');
    const formula = () => ({ f: r.pick([
      () => `'${r.pick(sheets).name}'!A${amount()}*${amount()}`, () => `SUM(XBQ${1 + r.int(900)}:B${amount()})`, () => `${plain(name()).replace(/[ -]/g, '_')}+${amount()}.25`, () => `T[${used()}]&"${used()}"`, () => `'${used()}`, () => `[${used()}]List!A1`, () => `${used()}`,
    ])() });
    for (const s of sheets) {
      const height = r.pick([3, 5, 130 + r.int(60)]);
      for (let y = 0; y < height; y++) s.rows.push(Array.from({ length: 1 + r.int(4) }, () => { if (y > 6) return 1; if (r.int(3) === 0) return formula(); const v = value(); cells.push(v); return v; }));
      if (r.int(2)) { s.rows[0].push(height); cells.push(height); }
      if (r.int(2)) s.extra = '<autoFilter ref="A1:D2"/>';
    }
    const [a, b] = [0, 1].map(() => `${r.pick(['EVA', 'IDA', 'OTO'])}${1 + r.int(999)}`); // sheets named like a cell
    sheets.push({ name: a, rows: [[{ f: r.pick([`SUM(${a}:${b}!A1:B2)`, `${a}:'${name()}'!A1`, `[1]${a}:${b}!B1`, `${b}:${a}!A1`]) }]] }, { name: `${b}`, rows: [['x']] });
    const lang = r.pick(LANGS);
    const { text } = await describe({ sheets, names: [[xml(plain(name()).replace(/[ -]/g, '_')), `${used()}`]], links: [`${name()}.xlsx`] }, { lang });
    const found = plain(text), numbers = new Set(found.match(/\d+/g));
    assert.doesNotMatch(text, /(?:EVA|IDA|OTO)\d/i, `book ${n}`);
    for (const v of cells) {
      for (const part of plain(String(v)).match(/\p{L}{3,}|\d+/gu) ?? []) {
        if (part === 'example' || part === 'org' || (/^\d/.test(part) && Number(part) <= 100)) continue;
        assert.ok(/^\d/.test(part) ? !numbers.has(part) : !found.includes(part), `book ${n} (${lang}): ${part} of ${v}\n${text}`);
      }
    }
  }
});

test('cli --private: the description only; not with --json or --values', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'intake-private-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'a.xlsm'), csv = join(dir, 'a.csv');
  writeFileSync(file, workbook({ ...leaky(), parts: TABLE }));
  writeFileSync(csv, 'Jméno;Plat Nováka\nJana Nováková;5200\n');
  for (const path of [file, csv]) {
    const out = [];
    assert.equal(await main([path, '--lang', 'cs', '--private'], { out: (s) => out.push(s) }), 0);
    assert.match(out.join(), /List „List 1“/);
    for (const value of PRIVATE) assert.ok(!holds(out.join(), value), value);
  }
  for (const flag of ['--json', '--values']) assert.equal(await main([file, '--private', flag], { out: assert.fail, err() {} }), 2);
});

test('the library loads in a browser: only relative imports, nothing is evaluated or sent', () => {
  const dir = join(import.meta.dirname, '..');
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.mjs') && f !== 'cli.mjs')) {
    assert.ok(!/from '(?!\.)|\bimport\(|\beval\(|new Function|\bfetch\(|Buffer\.|\bprocess\./.test(readFileSync(join(dir, file), 'utf8')), file);
  }
});

test('the first row of a table without a header is kept aside for the page only: no result, description or list of hidden places has it', async () => {
  const long = 'x'.repeat(61);
  const files = [
    await readExcel(workbook({ sheets: [{ name: 'A', rows: [['Jméno', 'Zdraví', 5, long], ['Jana', 'dobré']] }] }), { keepValues: true }),
    await readCsv(new TextEncoder().encode(`Jméno;Zdraví;5;${long}\nJana;dobré;;x\n`), { keepValues: true }),
  ];
  for (const book of files) {
    assert.equal(book.sheets[0].headerRow, null);
    assert.deepEqual([...rawOf(book).sheets[0].firstRow], [['A', 'Jméno'], ['B', 'Zdraví']], 'short texts only');
    for (const lang of LANGS) {
      const all = JSON.stringify([book, describeExcel(book, lang), privateDescription(book, { lang })]);
      for (const value of ['Jméno', 'Zdraví', 'firstRow']) assert.ok(!holds(all, value), `${lang}: ${value}`);
    }
  }
  const known = await readExcel(workbook({ sheets: [{ name: 'A', rows: [['Jméno', 'Zdraví'], ['Jana', 5]], extra: '<autoFilter ref="A1:B2"/>' }] }), { keepValues: true });
  assert.equal(rawOf(known).sheets[0].firstRow.size, 0, 'with a header there are titles');
});

test('names of columns under a title: the rows with one cell and the first wider one are kept aside, each on its own, also when the title is taken for a header', async () => {
  const kept = (book) => { const { above, firstRow } = rawOf(book).sheets[0]; return [above, [...firstRow.values()]]; };
  const aside = async (...rows) => kept(await readExcel(workbook({ sheets: [{ name: 'A', rows }] }), { keepValues: true }));
  const csv = async (text) => { const book = await readCsv(new TextEncoder().encode(text), { keepValues: true }); return [book.sheets[0].headerRow, ...kept(book)]; };
  assert.deepEqual(await aside(['Přehled 2026'], [], ['Jméno', 'Zdraví'], ['Jana', 'dobré']), [['Přehled 2026'], ['Jméno', 'Zdraví']]);
  assert.deepEqual(await aside(...Array(11).fill(['   ', ' ']), ['Jméno', 'Zdraví'], ['Jana', 'dobré']), [[], ['Jméno', 'Zdraví']], 'rows of spaces are no rows');
  assert.deepEqual(await aside(['x'.repeat(61)], ['Jméno', 'Zdraví'], ['Jana', 'dobré']), [[], ['Jméno', 'Zdraví']], 'a long title is stepped over');
  assert.deepEqual(await aside(...Array.from({ length: 12 }, (_, i) => [`p${i}`]), ['Jméno', 'Zdraví']), [Array.from({ length: 10 }, (_, i) => `p${i}`), []], 'ten rows at most');
  assert.deepEqual(await csv('Přehled 2026;\nJméno;Zdraví\nJana;5\n'), [1, ['Přehled 2026'], ['Jméno', 'Zdraví']], 'the reader takes the title for a header');
  assert.deepEqual(await csv('Částka\n5\n6\n'), [1, [], []], 'one column has its own header');
  assert.deepEqual(await aside(['Úkoly'], ['Zavolat na nábor'], ['Zdraví']), [[], ['Úkoly']], 'a list with one column: only its first row');
});
