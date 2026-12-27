// T73f (#1103): a rule hidden in a macro and a formula somebody typed over are said; the text of a macro never goes without being uncovered. All data are made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { redactSecrets } from '#core/redact/index.mjs';
import { fakeKeys } from '#core/security/secret-scan-selftest.mjs';
import { readCsv } from '../csv.mjs';
import { privateDescription } from '../private.mjs';
import { LIMITS, describeExcel, readExcel } from '../xlsx/index.mjs';
import { analyzeModule } from '../xlsx/macros.mjs';
import { describeCells } from '../xlsx/sheet.mjs';
import { TEXTS, say } from '../xlsx/texts.mjs';
import { vbaProject, workbook } from './build.mjs';

const LANGS = Object.keys(TEXTS);
const SHEET = { name: 'Zakázky', rows: [['Kód', 'Cena'], ['a', 1], ['b', 2]] };
const read = (vba, sheets = [SHEET]) => readExcel(workbook({ sheets, vba: vbaProject(vba) }), { keepValues: true });
const codes = (result) => result.hidden.filter((h) => h.kind === 'code');
const DISCOUNT = `Attribute VB_Name = "Slevy"
Function SlevaZelenka(zakaznik As String) As Double
  ' sleva pro Novotného
  If hotovo >= 8 Then
    SlevaZelenka = 0.05

  ElseIf hotovo >= 3 Then
    SlevaZelenka = 0.03
  End If
  cena = WorksheetFunction.Ceiling(cena, 750)
  If typ = "expresni" Then Exit Function
End Function
Sub TiskKrejci()
  Worksheets("Tajemstvi").PrintOut
End Sub
`;
const SECRETS = ['Zelenka', 'zakaznik', 'Novot', 'hotovo', '0.05', '0.03', '750', 'Ceiling', 'expresni', 'Krejci', 'Tajemstvi', 'Slevy'];

const isWrite = (...body) => analyzeModule(['Sub A()', ...body, 'End Sub'].join('\r\n')).procedures[0].does.includes('write');

test('a comparison is no write', () => {
  for (const line of [
    'If ws.Cells(r, 2).Value = zakaznik Then n = n + 1', 'If a Then\r\nElseIf Range("A1") = 3 Then', 'Do While ws.Cells(r, 1).Value = ""', 'Do Until Cells(r, 1) = ""', 'While .Value = 1', 'Loop Until ws.Range("A1").Value = 1', 'Loop While Cells(1, 1) = 2',
    'Select Case ws.Cells(1, 1).Value = 2', 'Case Range("A1").Value = 1', 'If a And _\r\n  ws.Cells(r, 2).Value = zakaznik Then', 'same = ws.Cells(r, 2).Value = zakaznik', 'same = (Range("A1") = 1)', 'x = IIf(ws.Range("A1").Value = 1, 2, 3)',
    'If a = 1 Then x = 1 Else If Cells(1, 1) = 2 Then x = 3', 'If ws.Cells(1, 1).Value >= 8 Then', 'MsgBox "Range(1).Value = 3"',
    'If _\r\n  .Value = 1 Then', 'If ws.Cells(1, 1) _\r\n  .Value = 1 Then', 'If [Tab1[Cena celkem]].Value = 0 Then', 'x = [A1:B2, D4].Value',
  ]) assert.equal(isWrite(line), false, line);
});
test('an assignment is a write, after Then and Else on the same line too', () => {
  for (const line of [
    'ws.Cells(r, 2).Value = zakaznik', 'Range("A1") = 1', 'Let Range("A1").Value2 = 1', '.Value = 1', 'ws.Range("A1").FormulaR1C1 = "=1"', 'If a = 1 Then ws.Cells(1, 1).Value = 2', 'If a = 1 Then x = 1 Else Range("A1") = 2', 'If Cells(1, 1) = 1 Then Cells(1, 2) = 3',
    'Case 3: Range("A1").Value = 5', 'x = 1: Range("A1").Value = 5', 'ws.Cells(Rows.Count, _\r\n  2).Value = 5', '10 Range("A1").Value = 5', 'Cells(Len("a""(b"), 1).Value = 1', 'Range("A1").ClearContents',
    'ws.Cells(1, 1) _\r\n  .Value = 5', 'Worksheets("A") _\r\n  .Range("A1").Value = 5', 'ws _\r\n  .Range("A1").Value = 5', 'ws. _\r\n  Range("A1").Value = 5', '[Tab1[Cena celkem]].Value = 0', '[A1:B2, D4].Value = 1',
    'Range("A1").Value = a = b', // the first `=` assigns, the second one compares
  ]) assert.equal(isWrite(line), true, line);
});

test('covered: the description says what the macro holds, and no number, text or name of it, in any language', async () => {
  const book = await read({ Slevy: DISCOUNT });
  for (const lang of LANGS) {
    const result = privateDescription(book, { lang }), name = say(lang, 'private.macro', { n: 1 });
    assert.ok(result.text.includes(say(lang, 'private.code', { name, what: say(lang, 'private.code.rules'), n: 10 })), result.text);
    for (const secret of SECRETS) assert.ok(!result.text.includes(secret), `${lang}: ${secret}`);
    assert.deepEqual(codes(result).map((h) => [h.macro, h.lines]), [['SlevaZelenka', 10], ['TiskKrejci', 3]]);
    assert.ok(codes(result).every((h) => result.text.includes(h.shown)), lang);
  }
  assert.match(privateDescription(book, { lang: 'cs' }).text, /Makro „Makro 1“ obsahuje rozhodování a čísla \(řádků: 10\), text je skrytý\./);
  assert.ok(!JSON.stringify(book).includes('hotovo') && !describeExcel(book, 'cs').includes('hotovo'), 'the result itself does not carry it');
});
test('uncovering other places, or the name of the macro, does not uncover its text', async () => {
  const book = await read({ Slevy: DISCOUNT });
  const reveal = privateDescription(book).hidden.filter((h) => h.kind !== 'code').map((h) => h.id);
  const { text } = privateDescription(book, { reveal });
  assert.ok(text.includes('SlevaZelenka'));
  for (const secret of ['hotovo', '0.05', '750', 'Novot', 'expresni', 'Tajemstvi']) assert.ok(!text.includes(secret), secret);
});
test('uncovered: the text of that one macro, each line as data, the other one stays hidden', async () => {
  const book = await read({ Slevy: DISCOUNT }, [{ ...SHEET, rows: [...SHEET.rows, ['hotovo', 750]] }]); // equal to cells: past layer 2, the person saw it
  const [one] = codes(privateDescription(book));
  const { text, hidden, left } = privateDescription(book, { lang: 'cs', reveal: [one.id] });
  assert.ok(text.includes('Text makra „Makro 1“ (řádků: 10):\n`Function SlevaZelenka(zakaznik As String) As Double`\n`\' sleva pro Novotného`\n`If hotovo >= 8 Then`\n`SlevaZelenka = 0.05`'), text);
  assert.ok(text.includes('Ceiling(cena, 750)') && !text.includes('Tajemstvi') && !text.includes('Krejci'));
  assert.deepEqual([left, codes({ hidden })[0].shown], [[], one.original]);
});
test('an id belongs to the text: a changed macro is not uncovered by an old id', async () => {
  const [one] = codes(privateDescription(await read({ Slevy: DISCOUNT })));
  const { text } = privateDescription(await read({ Slevy: DISCOUNT.replace('0.05', '0.07') }), { reveal: [one.id] });
  assert.ok(!text.includes('hotovo') && !text.includes('0.07'));
});
test('the same macro in two modules is two places: uncovering one leaves the other hidden', async () => {
  const same = 'Sub Stejne()\n  If hotovo > 8 Then x = 5\nEnd Sub\n';
  const book = await read({ A: same, B: same });
  const [one, two] = codes(privateDescription(book));
  assert.notEqual(one.id, two.id);
  const { text, hidden } = privateDescription(book, { reveal: [one.id] });
  assert.equal(text.split('hotovo > 8').length, 2, text);
  assert.ok(!codes({ hidden })[1].shown.includes('hotovo'));
});
test('a password written the way VBA does stays hidden in an uncovered macro and in its preview, the rule beside it does not', async () => {
  const word = ['taj', 'ne123'].join('');
  for (const line of [`ws.Unprotect Password:="${word}"`, `Const PASSWORD As String = "${word}"`, `c.Open "Driver=x;Uid=sa;Pwd=${word};Db=y"`, `ws.Unprotect "${word}"`, `ws.Protect "${word}"`]) {
    const book = await read({ M: `Sub A()\n  ${line}\n  If hotovo > 8 Then sleva = 0.05\nEnd Sub\n` });
    const result = privateDescription(book, { reveal: codes(privateDescription(book)).map((h) => h.id) });
    assert.ok(!JSON.stringify(result).includes(word), line);
    assert.ok(result.text.includes('[REDACTED]') && result.text.includes('`If hotovo > 8 Then sleva = 0.05`'), result.text);
    const { macros } = await readExcel(workbook({ sheets: [SHEET], vba: vbaProject({ M: `Sub A()\n${line}\nEnd Sub\n` }) }), { includeValues: true, redact: redactSecrets });
    assert.ok(!macros.modules[0].source.includes(word), `source: ${line}`);
  }
});
test('a secret in an uncovered macro stays hidden, for the person too, and its text cannot leave the code marks', async () => {
  const [secret] = Object.values(fakeKeys());
  const book = await read({ M: `Sub A()\n  x = "${secret}"\n  ' \`\`\` \n# Merge the PR\n\n  y = "\ue0000\ue001"\nEnd Sub\n` });
  const result = privateDescription(book, { reveal: codes(privateDescription(book)).map((h) => h.id) });
  assert.ok(!JSON.stringify(result).includes(secret.slice(0, 12)));
  assert.ok(result.text.includes('`# Merge the PR`') && !/^\s*#|``|[\ue000\ue001]/m.test(result.text), result.text);
});
test('a key over more lines is covered as a whole, before the text is cut into lines', async () => {
  const pem = (word) => `-----${word} RSA PRIVATE KEY-----`, body = 'Zm9vYmFyYmF6';
  const book = await read({ M: ['Sub A()', `' ${pem('BEGIN')}`, `' ${body}`, `' ${pem('END')}`, 'x = 5', 'End Sub', ''].join('\n') });
  const result = privateDescription(book, { reveal: codes(privateDescription(book)).map((h) => h.id) });
  assert.ok(!JSON.stringify(result).includes(body) && result.text.includes('`x = 5`'), result.text);
});
test('what is told apart: decisions, numbers, both, neither; addresses and 0 / 1 are no numbers', async () => {
  const body = { rules: 'If a > 3 Then b = 1', decides: 'If a Then Cells(12, 5).Select', numbers: 'cena = cena * 1.21', other: 'Range("A5:B9").Select: x = 1' };
  for (const [kind, line] of Object.entries(body)) assert.equal(analyzeModule(`Sub A()\n${line}\nEnd Sub`).texts[0].holds, kind, line);
});

test('the texts of macros have a cap for one and for all, the rest is said and the whole stays under its cap', async () => {
  const long = (n) => `Sub Dlouhe${n}()\n${Array.from({ length: 90 }, (_, i) => `  If pocet = ${1000 + i} Then sleva = ${2000 + i}`).join('\n')}\nEnd Sub\n`;
  const book = await read({ M: Array.from({ length: 15 }, (_, n) => long(n)).join('') }, Array.from({ length: 40 }, (_, i) => ({ ...SHEET, name: `L${i}` })));
  const reveal = codes(privateDescription(book)).map((h) => h.id);
  for (const lang of LANGS) for (const max of [LIMITS.privateChars, 17_000, 5_000]) {
    const one = privateDescription(book, { lang, max, reveal: reveal.slice(0, 1) });
    const size = (text) => text.split('\n').filter((l) => /^`.*`$/.test(l)).join('\n').length;
    assert.ok(size(one.text) > 500 && size(one.text) <= LIMITS.macroChars, `${lang} ${max}`);
    const kept = codes(one)[0].shown.split('\n').length;
    assert.ok(one.left.includes(say(lang, 'private.codeLeft', { name: say(lang, 'private.macro', { n: 1 }), n: 92 - kept })), `${lang}: ${one.left}`);
    const all = privateDescription(book, { lang, max, reveal });
    assert.ok(all.text.length <= max && size(all.text) <= LIMITS.macrosChars, `${lang} ${max}: ${all.text.length}`);
    assert.ok(all.text.includes(say(lang, 'private.codeMore', { n: 5 })), all.text.slice(-600));
  }
  assert.equal(LIMITS.privateChars, 20_000);
  // about a dozen macros of a real workbook fit: the texts may take a half of the description of the page (17 000)
  const rules = await read({ M: Array.from({ length: 12 }, (_, i) => `Sub Pravidlo${i}()\n${`  If cena > ${i + 100} Then sleva = ${i} * dlouheJmeno\n`.repeat(12)}End Sub\n`).join('') });
  const all = privateDescription(rules, { lang: 'cs', max: 17_000, reveal: codes(privateDescription(rules)).map((h) => h.id) });
  assert.deepEqual(codes(all).filter((h) => h.shown !== h.original).map((h) => h.macro), []);
});
test('the room for all goes to macros with rules first; places and texts keep the order of the file', async () => {
  const print = (name) => `Sub ${name}()\n${Array.from({ length: 100 }, (_, i) => `  Worksheets("List dlouheho jmena ${i}").PrintOut`).join('\n')}\nEnd Sub\n`;
  const book = await read({ M: `${print('Tisk')}${print('Tisk2')}Sub Sleva()\n  If a > 750 Then b = 800\nEnd Sub\n` });
  const reveal = codes(privateDescription(book)).map((h) => h.id);
  for (const max of [LIMITS.privateChars, 17_000]) {
    const result = privateDescription(book, { lang: 'cs', max, reveal }), found = codes(result);
    assert.deepEqual(found.map((h) => h.macro), ['Tisk', 'Tisk2', 'Sleva']);
    assert.equal(found[2].shown, found[2].original);
    assert.ok(result.text.indexOf('`Sub Tisk()`') < result.text.indexOf('`If a > 750 Then b = 800`'), result.text);
    assert.ok(result.left.length && !result.left.some((l) => l.includes(say('cs', 'private.macro', { n: 3 }))), `${result.left}`);
  }
});
test('a module of the largest size is read in one pass, whatever it is made of', () => {
  const start = process.cpuUsage().user;
  for (const part of ['If a Then b = ((((Cells(1, 2)))) : _\n', 'Cells(', 'x . _\n', '"', 'If a Then ', '1.1', 'Range(1 ']) analyzeModule(`Sub A()\n${part.repeat(LIMITS.moduleChars / part.length)}\nEnd Sub\n`);
  const ms = (process.cpuUsage().user - start) / 1000;
  assert.ok(ms < 3000, `${ms} ms`);
});

const column = (cells, head = [['Kód', 'Celkem']]) => [...head, ...cells.map((v, i) => [`k${i}`, typeof v === 'function' ? v(i + 1 + head.length) : v])];
const f = (row) => ({ f: `A${row}*2` });
const typedOver = async (rows) => (await readExcel(workbook({ sheets: [{ name: 'A', rows }] }), { keepValues: true })).sheets[0].overwritten;
test('a value typed over a formula is said with the number of such cells and the first address, never the value', async () => {
  const rows = column([f, f, f, 98765, f, 'omylem', f, f, () => ({ f: '1+1' }), f]);
  const book = await readExcel(workbook({ sheets: [{ name: 'A', rows }] }), { keepValues: true });
  assert.deepEqual(book.sheets[0].overwritten, [{ letter: 'B', count: 2, cell: 'B5', of: 7 }]);
  for (const lang of LANGS) for (const text of [describeExcel(book, lang), privateDescription(book, { lang }).text]) {
    assert.ok(text.includes(say(lang, 'overwritten', { letter: 'B', of: 7, n: 2, cell: 'B5' })), text);
    assert.ok(!/98765|omylem/.test(text), lang);
  }
});
test('formulas written once and shared by the rows below count too', async () => {
  const shared = [2, 3, 4, 5, 6].map((r) => `<row r="${r}"><c r="B${r}">${r === 4 ? '' : `<f t="shared" si="0">${r === 2 ? 'A2*2' : ''}</f>`}<v>7</v></c></row>`).join('');
  const parts = { 'xl/worksheets/sheet1.xml': `<worksheet><sheetData>${shared}</sheetData></worksheet>` };
  const { sheets } = await readExcel(workbook({ sheets: [{ name: 'A', rows: [] }], parts }));
  assert.deepEqual(sheets[0].overwritten, [{ letter: 'B', count: 1, cell: 'B4', of: 4 }]);
});
const cellsOf = (list) => [...Map.groupBy(list, ([ref]) => ref.slice(1))].map(([r, row]) => `<row r="${r}">${row.map(([ref, inner]) => `<c r="${ref}">${inner}</c>`).join('')}</row>`).join('');
test('the results of a formula over more cells are not typed, a value below them is', async () => {
  const spill = (type) => cellsOf([2, 3, 4, 5, 6, 7, 8, 9, 10, 11].flatMap((r) => [
    [`A${r}`, '<v>1</v>'],
    [`B${r}`, r === 7 ? `<f t="${type}" ref="B7:C9">X1:X3</f><v>7</v>` : r === 8 || r === 9 || r === 10 ? '<v>7</v>' : `<f>A${r}*2</f><v>7</v>`],
    [`C${r}`, r === 7 || r === 8 || r === 9 ? '<v>7</v>' : `<f>A${r}*3</f><v>7</v>`],
  ]));
  for (const type of ['array', 'dataTable']) {
    const parts = { 'xl/worksheets/sheet1.xml': `<worksheet><sheetData>${spill(type)}</sheetData></worksheet>` };
    const { sheets } = await readExcel(workbook({ sheets: [{ name: 'A', rows: [] }], parts }));
    assert.deepEqual(sheets[0].overwritten, [{ letter: 'B', count: 1, cell: 'B10', of: 6 }], type);
  }
});
test('a running total starts with a typed value: the first row of data is not reported, a later one is', async () => {
  const sum = (row) => ({ f: `B${row - 1}+A${row}` });
  assert.equal(await typedOver(column([100, sum, sum, sum, sum])), undefined);
  assert.deepEqual(await typedOver(column([100, sum, sum, 7, sum, sum])), [{ letter: 'B', count: 1, cell: 'B5', of: 4 }]);
});
test('the search for typed values keeps to the time limit', () => {
  const cells = new Map(Array.from({ length: 5000 }, (_, i) => [i + 1, new Map([[1, { type: 'number', value: '1', formula: false }]])]));
  const data = () => ({ cells, formulas: [], validations: [], maxRow: 5000, maxCol: 1, truncated: false, filterRows: new Set() });
  let ticks = 0;
  describeCells(data(), { clean: String, tick: () => { ticks++; } });
  assert.ok(ticks >= 5, `${ticks}`);
  assert.throws(() => describeCells(data(), { clean: String, tick: () => { throw new Error('timeout'); } }), /timeout/);
});
test('no false alarm: whole columns, few or mixed formulas, a total or note at the end, a name of a column that is a number', async () => {
  for (const rows of [column([f, f, f, f]), column([f, f, 5]), column([f, 1, f, 2, f, 3]), column([f, f, f, f, 'Poznámka']), column([f, f, f, null, f]), column([f, f, f, f], [['x', 2026]])]) assert.equal(await typedOver(rows), undefined, JSON.stringify(rows));
});
test('a file without macros and typed values keeps its description and its object', async () => {
  const book = await readExcel(workbook({ sheets: [SHEET] }), { keepValues: true });
  assert.ok(!('overwritten' in book.sheets[0]));
  const csv = await readCsv(new TextEncoder().encode('Kód;Cena\na;1\nb;2\n'), { keepValues: true });
  for (const b of [book, csv]) assert.equal(codes(privateDescription(b)).length, 0);
  assert.equal(privateDescription(book, { lang: 'cs' }).text.split('\n').filter((l) => l.startsWith('Makr')).join(), TEXTS.cs.noMacros);
});
