// T23d: the repo map is deterministic, bounded, ignores what it must, and `--check` notices drift. Real temp folders, no network, no git.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { IGNORED_DIRS, MAP_MAX_LINES, MAP_PATH, SECTION_LINES, buildMapText, checkMap, exportNames, firstComment, gitignoreGlobs, listFiles, writeMap } from '../build.mjs';
import { main } from '#bin/repomap.mjs';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const made = [];
function repo(files) {
  const root = mkdtempSync(join(tmpdir(), 'repomap-'));
  made.push(root);
  for (const [f, text] of Object.entries(files)) { mkdirSync(dirname(join(root, f)), { recursive: true }); writeFileSync(join(root, f), text); }
  return root;
}
test.after(() => { for (const r of made) rmSync(r, { recursive: true, force: true }); });

const SAMPLE = {
  'package.json': JSON.stringify({ scripts: { test: 'node --test', build: 'tsc' } }),
  'bin/cli.mjs': '#!/usr/bin/env node\n// the command line entry\n',
  'bin/admin.mjs': '// second entry\n',
  'bin/zeta.mjs': '// third entry\n',
  'src/index.mjs': '// Billing: invoices and totals.\nexport function total() {}\nexport const TAX = 1;\n',
  'src/util/helpers.mjs': 'export { a, b as c };\n',
  'src/__tests__/index.test.mjs': '// test\n',
  'tsconfig.json': '{}',
  '.github/workflows/ci.yml': 'name: ci\n',
  '.github/workflows/a-lint.yml': 'name: lint\n',
  '.github/workflows/z-deploy.yml': 'name: deploy\n',
};

describe('determinism', () => {
  test('the same files give the same text, whatever the order they were created in', () => {
    const forward = repo(SAMPLE);
    const backward = repo(Object.fromEntries(Object.entries(SAMPLE).reverse()));
    assert.equal(buildMapText(forward), buildMapText(forward));
    assert.equal(buildMapText(forward), buildMapText(backward));
  });
  test('the file list is sorted (the readdir order of a disk is not), so every section is stable', () => {
    const many = {};
    for (const n of ['q', 'b', 'x', 'a', 'm', 'z', 'c', 'k', 'f', 'y', 'd', 'p']) { many[`${n}/${n}2.mjs`] = ''; many[`${n}/${n}1.mjs`] = ''; many[`${n}.mjs`] = ''; }
    const files = listFiles(repo(many));
    assert.deepEqual(files, [...files].sort());
  });
  test('no clock, no path of the machine in the text', () => {
    const root = repo(SAMPLE);
    const text = buildMapText(root);
    assert.ok(!text.includes(root));
    assert.doesNotMatch(text, /\d{4}-\d{2}-\d{2}/);
  });
});

describe('content', () => {
  const text = buildMapText(repo(SAMPLE));
  test('modules carry the first comment and the exported names (names only)', () => {
    assert.match(text, /`src` \(1\) index\.mjs — Billing: invoices and totals\. · exports: total, TAX/);
    assert.match(text, /`src\/util` \(1\) helpers\.mjs — exports: a, c/);
  });
  test('entry points: bin, npm scripts, workflows; tests and configuration are located', () => {
    assert.match(text, /- `bin\/admin\.mjs`\n- `bin\/cli\.mjs`\n- `bin\/zeta\.mjs`/);
    assert.match(text, /npm run build — tsc/);
    assert.match(text, /workflows \(`\.github\/workflows`\): a-lint\.yml, ci\.yml, z-deploy\.yml/);
    assert.match(text, /`src\/`: 1 test files \(__tests__\)/);
    assert.match(text, /`tsconfig\.json`/);
  });
  test('the tree counts files recursively', () => assert.match(text, /- src\/ \(3\)\n {2}- __tests__\/ \(1\)/));
  test('firstComment and exportNames read the usual shapes', () => {
    assert.equal(firstComment('#!/usr/bin/env node\n// eslint-disable\n// real line\ncode'), 'real line');
    assert.equal(firstComment('/**\n * Block doc.\n */\nx'), 'Block doc.');
    assert.equal(firstComment('"""Py doc."""\nx = 1'), 'Py doc.');
    assert.equal(firstComment('import x from "y";\n// late comment'), '');
    assert.deepEqual(exportNames('export async function f() {}\nexport default class K {}\nexport { x as y, z };', '.mjs'), ['f', 'K', 'y', 'z']);
    assert.deepEqual(exportNames('def run():\n  pass\ndef _private():\n  pass\nclass App:\n  pass', '.py'), ['run', 'App']);
  });
});

describe('ignores', () => {
  const root = repo({
    'src/a.mjs': '// kept\n', 'node_modules/dep/index.mjs': '// dep\n', '.git/HEAD': 'ref', 'dist/out.mjs': '// built\n', 'build/b.mjs': '// built\n',
    'secret/key.mjs': '// ignored by .gitignore\n', 'logs/x.log': 'log', 'logs/keep.mjs': '// kept\n', '.teamwain/ui/page.js': '// slot\n',
    '.gitignore': '# comment\n/secret/\n*.log\n!keep.mjs\n',
  });
  const files = listFiles(root);
  test('node_modules, .git, build folders and the .teamwain slot are never mapped', () => {
    for (const bad of ['node_modules', '.git/', 'dist/', 'build/', '.teamwain']) assert.ok(!files.some((f) => f.includes(bad)), bad);
    for (const dir of ['node_modules', '.git', 'dist', 'build', '.teamwain']) assert.ok(IGNORED_DIRS.includes(dir), `${dir} is in the ignore list`);
  });
  test('.gitignore of the root applies (anchored folder, wildcard); the map itself is skipped', () => {
    assert.ok(!files.includes('secret/key.mjs') && !files.includes('logs/x.log'));
    assert.ok(files.includes('src/a.mjs') && files.includes('logs/keep.mjs'));
    writeMap(root);
    assert.ok(!listFiles(root).includes(MAP_PATH));
  });
  test('gitignoreGlobs: a folder pattern ends in /**, a plain name matches at any depth, negations and comments are dropped', () => {
    assert.deepEqual(gitignoreGlobs('# c\nbuild/\n!keep\n/root\n*.log\n'), ['**/build/**', 'root/**', 'root', '**/*.log/**', '**/*.log']);
  });
});

describe('the line ceiling', () => {
  test('the section budgets plus headings and header stay below the ceiling', () => {
    const headings = 5 * 2 + 3;
    assert.ok(Object.values(SECTION_LINES).reduce((a, b) => a + b, 0) + headings <= MAP_MAX_LINES);
    assert.equal(MAP_MAX_LINES, 200);
  });
  test('a huge repo still gives at most MAP_MAX_LINES lines, a cut says how much was left out', () => {
    const files = {};
    for (let i = 0; i < 120; i++) { files[`m${String(i).padStart(3, '0')}/index.mjs`] = `// module ${i}\nexport const v${i} = 1;\n`; files[`m${String(i).padStart(3, '0')}/sub/deep/x.mjs`] = 'export const x = 1;\n'; files[`m${String(i).padStart(3, '0')}/__tests__/a.test.mjs`] = ''; }
    for (let i = 0; i < 80; i++) files[`root-config-${i}.config.js`] = '';
    const text = buildMapText(repo(files));
    assert.ok(text.split('\n').length - 1 <= MAP_MAX_LINES, `lines: ${text.split('\n').length - 1}`);
    assert.match(text, /- … \+\d+ more/);
    assert.ok(text.endsWith('\n'));
  });
  test('this very repository fits too (real, measured)', () => assert.ok(buildMapText(ROOT).split('\n').length - 1 <= MAP_MAX_LINES));
});

describe('write, --check and the command', () => {
  test('writeMap creates .teamwain/map.md once and leaves it untouched when nothing changed', () => {
    const root = repo(SAMPLE);
    assert.equal(writeMap(root).changed, true);
    assert.equal(writeMap(root).changed, false);
    assert.equal(readFileSync(join(root, MAP_PATH), 'utf8'), buildMapText(root));
  });
  test('checkMap: missing and differing maps are drift, a fresh one is fine', () => {
    const root = repo(SAMPLE);
    assert.deepEqual(checkMap(root), { ok: false, reason: 'missing' });
    writeMap(root);
    assert.deepEqual(checkMap(root), { ok: true });
    writeFileSync(join(root, 'src/new.mjs'), '// new\n');
    assert.deepEqual(checkMap(root), { ok: false, reason: 'differs' });
  });
  test('teamwain repomap: exit 0 writes, --check exits 1 on drift and writes nothing, bad usage exits 2', async () => {
    const root = repo(SAMPLE);
    const out = [];
    const run = (...a) => main(a, { env: {}, write: (s) => out.push(s) });
    assert.equal(await run('--dir', root, '--check'), 1);
    assert.equal(checkMap(root).reason, 'missing', '--check wrote nothing');
    assert.equal(await run('--dir', root), 0);
    assert.equal(await run('--dir', root, '--check'), 0);
    writeFileSync(join(root, 'src/more.mjs'), '// more\n');
    assert.equal(await run('--dir', root, '--check'), 1);
    assert.equal(await run('--dir', root, '--nope'), 2);
    assert.equal(await run('--dir', join(root, 'does-not-exist')), 2);
    assert.match(out.join('\n'), /out of date/);
  });
  test('it is reachable as `teamwain repomap`', async () => {
    const { run } = await import('#bin/teamwain.mjs');
    const root = repo(SAMPLE);
    assert.equal((await run(['repomap', '--dir', root])).code, 0);
    assert.equal((await run(['repomap', '--dir', root, '--check'])).code, 0);
  });
});

describe('the prompts of the Implementer and the Fixer point to the map (cs, en, de)', () => {
  for (const lang of ['cs', 'en', 'de']) {
    for (const role of ['implementator', 'opravar']) {
      test(`${lang}/${role}.md`, () => {
        const text = readFileSync(join(ROOT, 'templates', lang, 'routines', `${role}.md`), 'utf8');
        assert.match(text, /`\.teamwain\/map\.md`/);
        assert.match(text, /`touches`/);
      });
    }
  }
});
