// T98d (#1013): the description under the rows of an example has a cap, and the first line admits what was left out.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LIMITS, readExcel } from '../xlsx/index.mjs';
import { colLetters } from '../xlsx/cells.mjs';
import { restText } from '../rest.mjs';
import { vbaProject, workbook } from './build.mjs';

const read = (o) => readExcel(workbook(o), { includeValues: true, rows: true });
const example = (o) => {
  const dir = mkdtempSync(join(tmpdir(), 'teamwain-t98d-'));
  try {
    writeFileSync(join(dir, 'vzor'), workbook(o));
    const out = execFileSync(process.execPath, [join(import.meta.dirname, '..', 'bin', 'example.mjs'), join(dir, 'vzor')], { encoding: 'utf8' });
    const lines = out.match(/\n(`{3,})\n([\s\S]*)\n\1\n$/)[2].split('\n');
    return { out, first: lines[0], rest: lines.slice(lines.findIndex((l) => /^\{("format"|$)/.test(l))).join('\n') };
  } finally { rmSync(dir, { recursive: true, force: true }); }
};
const list = (range) => `<dataValidation type="list" sqref="${range}"><formula1>"${Array.from({ length: 20 }, (_, i) => `volba ${i} ${'x'.repeat(40)}`).join(',')}"</formula1></dataValidation>`;
/** 50 sheets with 60 columns, 30 different formulas and 30 lists each. */
const huge = () => ({
  sheets: Array.from({ length: 50 }, (_, n) => ({
    name: `List ${n}`,
    rows: [Array.from({ length: 60 }, (_, i) => `Sloupec ${n} ${colLetters(i + 1)} ${'n'.repeat(30)}`), Array.from({ length: 60 }, (_, i) => (i < 30 ? { f: `${'A9+'.repeat(40)}${i}` } : i))],
    extra: `<dataValidations>${Array.from({ length: 30 }, (_, i) => list(`A${i + 1}`)).join('')}</dataValidations>`,
  })),
});

describe('T98d: the cap of the description', () => {
  test('50 sheets × 60 columns: the cap holds, every sheet stays, the first line and each sheet count what is left out', () => {
    const { first, rest } = example(huge());
    assert.ok(rest.length <= LIMITS.restChars, String(rest.length));
    const { sheets } = JSON.parse(rest);
    assert.deepEqual(sheets.map((s) => [s.name, s.cols, s.rows]), Array.from({ length: 50 }, (_, n) => [`List ${n}`, 60, 2]));
    assert.match(first, /^ONLY A PART IS SHOWN\. Missing: .*in the description under the rows: \d+ columns, \d+ formulas, \d+ input checks\.$/);
    for (const [kind, said, total] of [['columns', 'columns', 60], ['formulas', 'formulas', 30], ['validations', 'input checks', 30]]) {
      for (const s of sheets) assert.equal(s[kind].length + s.leftOut[kind], total, `${s.name} ${kind}`);
      assert.ok(first.includes(` ${sheets.reduce((n, s) => n + s.leftOut[kind], 0)} ${said}`), kind);
    }
  });
  test('all the rows are visible and only the description is cut: the first line still does not say that all is shown', () => {
    const { first } = example({ sheets: [{ name: 'A', rows: [['Cena', 1]] }], vba: vbaProject({ Modul: `Sub Tisk()\n${"' poznamka\n".repeat(4500)}End Sub\n` }) });
    assert.equal(first, 'ONLY A PART IS SHOWN. Missing: in the description under the rows: 1 cut macro sources (marked with …).');
  });
  test('macros and names: a long module does not push the others out, and all that is gone is counted', async () => {
    const book = await read({ sheets: [{ name: 'A', rows: [['Cena', 1]] }], names: Array.from({ length: 50 }, (_, i) => [`N${i}`, `A!$A$${i + 1}`]) });
    const procedures = Array.from({ length: 3000 }, (_, i) => ({ name: `Makro${i}`, event: false, does: [] }));
    book.macros = { status: 'ok', modules: [{ name: 'Dlouhy', does: [], procedures, source: 'x'.repeat(200_000) }, { name: 'Kratky', does: [], procedures: [], source: 'Sub A()' }] };
    const { text, missing } = restText(book), value = JSON.parse(text);
    assert.ok(text.length <= LIMITS.restChars);
    assert.deepEqual(value.macros.modules.map((m) => m.name), ['Dlouhy', 'Kratky']);
    assert.ok(value.macros.modules[0].source.endsWith('x…'));
    assert.equal(value.macros.modules[1].source, 'Sub A()');
    assert.equal(value.names.length, 50);
    assert.deepEqual(missing, [`in the description under the rows: ${3000 - value.macros.modules[0].procedures.length} macros, 1 cut macro sources (marked with …)`]);
    book.macros.modules = Array.from({ length: 60 }, (_, i) => ({ name: `M${i}`, does: [], procedures: [], source: 'y'.repeat(3000) }));
    const many = restText(book), kept = JSON.parse(many.text).macros.modules.length;
    assert.ok(many.text.length <= LIMITS.restChars && kept < 60);
    assert.match(many.missing[0], new RegExp(`: ${60 - kept} macro modules`));
  });
  test('an ordinary workbook is described whole, as before', async () => {
    const o = { sheets: [{ name: 'A', rows: [['Jméno', 'Cena'], ['x', 2]] }] };
    const { table, samples, ...sheet } = (await read(o)).sheets[0];
    const { first, rest } = example(o);
    assert.equal(first, 'All rows and columns are shown.');
    assert.equal(rest, JSON.stringify({ ...(await read(o)), sheets: [sheet] }, null, 2));
  });
});
