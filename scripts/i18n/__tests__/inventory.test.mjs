// T7a: the text inventory on a tiny sample tree (no dependency on the real repo, so the numbers below are exact).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { classifyLanguage, extractMjsStrings, extractMdStrings, layerOf, inventory, toMarkdown } from '../inventory.mjs';

const put = (root, rel, text) => { const p = join(root, rel); mkdirSync(join(p, '..'), { recursive: true }); writeFileSync(p, text); };

test('classifyLanguage: cs by diacritics / stop words, en by stop words, identifiers = other', () => {
  assert.equal(classifyLanguage('Soubor nebyl nalezen, zadání musí mít štítek'), 'cs');
  assert.equal(classifyLanguage('The file was not found and the label is missing'), 'en');
  assert.equal(classifyLanguage('core/queue/night-queue.mjs'), 'other');
  assert.equal(classifyLanguage('ok'), 'other');
});

test('extractMjsStrings: prose only; comments, imports, paths and identifiers are skipped', () => {
  const src = [
    "import { x } from './some path/file.mjs';",
    '// a comment with "quoted prose text here"',
    "const a = 'prompt:pripraveno';",
    "const b = 'Issue has no prompt-meta header';",
    'const c = `Chybí štítek ${name}`;',
    '/* block',
    ' "inside block comment text" */',
  ].join('\n');
  assert.deepEqual(extractMjsStrings(src), ['Issue has no prompt-meta header', 'Chybí štítek ${name}']);
});

test('extractMdStrings: skips code fences, rules and empty lines', () => {
  const md = ['# Nadpis dokumentu', '', '```', 'code line is ignored here', '```', '| a | b |', '|---|---|', '- Položka seznamu s textem'].join('\n');
  assert.deepEqual(extractMdStrings(md), ['Nadpis dokumentu', 'Položka seznamu s textem']);
});

test('layerOf: agent templates, workflows, docs, everything else = CLI layer', () => {
  assert.equal(layerOf('templates/routines/recenzent.md'), 'c-agent-templates');
  assert.equal(layerOf('docs/chat/zadani.md'), 'c-agent-templates');
  assert.equal(layerOf('templates/workflows/ci.yml'), 'd-workflows');
  assert.equal(layerOf('.github/workflows/ci.yml'), 'd-workflows');
  assert.equal(layerOf('docs/plan.md'), 'e-docs');
  assert.equal(layerOf('core/doctor/run.mjs'), 'b-cli');
});

test('inventory: sample tree - a local import directory, node_modules and tests are not scanned; tokens counted; output is deterministic', () => {
  const root = mkdtempSync(join(tmpdir(), 'inv-'));
  try {
    put(root, 'core/queue/q.mjs', "export const L = 'prompt:pripraveno';\nif (label === 'prompt:pripraveno') throw new Error('Zadání nemá štítek, nelze pokračovat');\n");
    put(root, 'core/doctor/d.mjs', "export const m = 'The config file is missing and cannot be read';\n");
    put(root, 'core/queue/__tests__/q.test.mjs', "const t = 'Tento řetězec je v testu a nesmí se počítat';\n");
    put(root, ['import', 'x.mjs'].join('/'), "const t = 'Tento řetězec je v importu a nesmí se počítat';\n");
    put(root, 'node_modules/p/i.mjs', "const t = 'This string is in a dependency and is not counted';\n");
    put(root, 'templates/routines/r.md', '# Rutina implementátora\n\nNajdi zadání a proveď ho.\n');
    put(root, 'docs/plan.md', '# Plan of the factory\n\nThis document describes the plan.\n');
    const inv = inventory(root);
    assert.equal(inv.scannedFiles, 4);
    assert.equal(inv.layers['b-cli'].files, 2);
    assert.equal(inv.layers['b-cli'].cs, 1);
    assert.equal(inv.layers['b-cli'].en, 1);
    assert.equal(inv.layers['c-agent-templates'].files, 1);
    assert.equal(inv.layers['c-agent-templates'].cs, 2);
    assert.equal(inv.layers['e-docs'].en, 2);
    const tok = inv.tokens.find((t) => t.id === 'label.pripraveno');
    assert.deepEqual([tok.files, tok.occurrences, tok.compareLines, tok.compareFiles], [1, 2, 1, ['core/queue/q.mjs']]);
    assert.deepEqual(inventory(root), inv);
    assert.match(toMarkdown(inv), /\| \(b\) CLI \/ setup \/ doctor messages \| 2 \|/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
