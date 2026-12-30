// T36 (#491): the wiring guard - marks, free notes, callers of new files, mutations (a new file without a caller and a mark is red), exceptions from the config.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { MARK_TAG, addedLineNumbers, candidatesOf, findUnwired, looseLines, noteProblems, parseMarks, refersTo, runWiringGuard, withDefaults } from '../wiring-guard.mjs';

const mark = (n, reason = 'because') => `${MARK_TAG}(#${n})${reason ? `: ${reason}` : ''}`;
const ROOT = join(import.meta.dirname, '..', '..', '..');

describe('marks', () => {
  test('the allowed forms are parsed with issue and reason', () => {
    assert.deepEqual(parseMarks(`x\n// ${mark(488, 'later')}\n`).marks, [{ line: 2, issue: 488, reason: 'later' }]);
    assert.equal(parseMarks(`# ${mark(7)}`).marks[0].issue, 7);
    assert.equal(parseMarks(`<!-- ${MARK_TAG}(#9) -->`).marks[0].issue, 9);
  });
  test('any other form holding the tag is bad (no number, no reason, prose)', () => {
    for (const l of [`// ${MARK_TAG}: later`, `// ${MARK_TAG}(#5)`, `// ${MARK_TAG}(5): later`, `const x = '${MARK_TAG}(#5): a'`]) assert.deepEqual(parseMarks(l).bad, [1], l);
  });
  test('free text about missing wiring is a note, a valid mark on the same line is not', () => {
    assert.deepEqual(looseLines('a\n// this is not wired yet\nb\n// kapitán ho zatím nevolá\n'), [2, 4]);
    assert.deepEqual(looseLines(`// ${mark(3, 'not wired into the train')}`), []);
  });
});

describe('callers', () => {
  const read = (files) => (f) => files[f] ?? null;
  const run = (files, cand, config) => findUnwired({ candidates: cand, files: Object.keys(files), read: read(files), config }).map((u) => u.file);
  test('MUTATION: a new file without a caller and without a mark is red', () => {
    assert.deepEqual(run({ 'core/a/new.mjs': 'export const x = 1;', 'core/a/other.mjs': 'export const y = 2;' }, ['core/a/new.mjs']), ['core/a/new.mjs']);
  });
  test('an import (relative, #core alias, without extension, a directory index) is a caller', () => {
    const f = (spec) => run({ 'core/a/new.mjs': '', 'core/b/user.mjs': `import { x } from '${spec}';` }, ['core/a/new.mjs']);
    assert.deepEqual(f('../a/new.mjs'), []);
    assert.deepEqual(f('#core/a/new.mjs'), []);
    assert.deepEqual(f('#core/a/new'), []);
    assert.deepEqual(f('#core/b/other.mjs'), ['core/a/new.mjs']);
    assert.deepEqual(run({ 'core/a/index.mjs': '', 'core/b/u.mjs': "import x from '#core/a';" }, ['core/a/index.mjs']), []);
  });
  test('a dynamic import by name, a path in a prompt / workflow / package script and the name of a workflow are callers', () => {
    assert.deepEqual(run({ 'adapters/x/index.mjs': '', 'core/l.mjs': 'await import(`#adapters/${name}/index.mjs`)' }, ['adapters/x/index.mjs']), []);
    assert.deepEqual(run({ 'core/q/bin/c.mjs': '', 'templates/en/routines/r.md': 'run node {{dir}}/core/q/bin/c.mjs now' }, ['core/q/bin/c.mjs']), []);
    assert.deepEqual(run({ 'templates/workflows/foo.yml': '', '.github/workflows/ci.yml': 'uses: ./.github/workflows/teamwain-foo.yml' }, ['templates/workflows/foo.yml']), []);
    assert.deepEqual(run({ 'templates/workflows/foo.yml': '', '.github/workflows/ci.yml': 'name: foo-bar.yml' }, ['templates/workflows/foo.yml']), ['templates/workflows/foo.yml']);
  });
  test('tests and documents are not callers', () => {
    const files = { 'core/a/new.mjs': '', 'core/a/__tests__/new.test.mjs': "import '../new.mjs'", 'docs/x.md': 'core/a/new.mjs', 'README.md': 'core/a/new.mjs' };
    assert.deepEqual(run(files, ['core/a/new.mjs']), ['core/a/new.mjs']);
  });
  test('a mark in the file itself makes it fine', () => {
    assert.deepEqual(run({ 'core/a/new.mjs': `// ${mark(488)}\nexport {};` }, ['core/a/new.mjs']), []);
  });
  test('an exception of the config (with a reason) works; without a reason the config is refused', () => {
    const cfg = { entryPoints: [{ glob: 'adapters/*/index.mjs', reason: 'loaded by name from the catalog' }] };
    assert.deepEqual(run({ 'adapters/x/index.mjs': '' }, ['adapters/x/index.mjs'], cfg), []);
    assert.throws(() => withDefaults({ entryPoints: [{ glob: 'a/*' }] }), /reason/);
    assert.throws(() => withDefaults({ looseAllow: [{ glob: 'a', reason: 'x' }] }), /reason/);
  });
  test('refersTo ignores a longer name that only contains the path', () => {
    assert.equal(refersTo('core/a/new.mjs', 'core/b/u.mjs', 'x core/a/new.mjsx'), false);
  });
  test('candidates are only code areas, code extensions, no tests', () => {
    assert.deepEqual(candidatesOf(['core/a.mjs', 'core/__tests__/a.test.mjs', 'docs/a.mjs', 'core/a.json', 'bin/commands/x.mjs', 'adapters/q/index.mjs', 'templates/workflows/w.yml']).sort(), ['adapters/q/index.mjs', 'bin/commands/x.mjs', 'core/a.mjs', 'templates/workflows/w.yml']);
  });
});

describe('notes', () => {
  const texts = new Map([['core/a.mjs', `ok\n// not wired\n// ${MARK_TAG}: x\n`], ['core/__tests__/a.test.mjs', '// not wired'], ['docs/x.md', 'not wired'], ['scripts/gate.mjs', '// not wired on purpose']]);
  test('free notes and bad marks are found in the scanned areas only (not tests, not docs)', () => {
    const codes = noteProblems({ texts }).map((p) => `${p.code}:${p.vars.file}:${p.vars.line}`);
    assert.deepEqual(codes.sort(), ['badMark:core/a.mjs:3', 'looseNote:core/a.mjs:2', 'looseNote:scripts/gate.mjs:1']);
  });
  test('an exception of the config silences the notes of that file, `onlyLines` limits the judgement to added lines', () => {
    const cfg = { looseAllow: [{ glob: 'scripts/gate.mjs', reason: 'a gate outside the window on purpose' }] };
    assert.equal(noteProblems({ texts, config: cfg }).some((p) => p.vars.file === 'scripts/gate.mjs'), false);
    assert.equal(noteProblems({ texts, onlyLines: new Map([['core/a.mjs', new Set([3])]]) }).length, 1);
  });
  test('addedLineNumbers reads the new line numbers of a -U0 diff', () => {
    const d = ['+++ b/f.mjs', '@@ -1,0 +5,2 @@', '+a', '+b', '@@ -9 +12 @@', '-c', '+d'].join('\n');
    assert.deepEqual([...addedLineNumbers(d).get('f.mjs')], [5, 6, 12]);
  });
});

describe('the real tree', () => {
  test('no free note and no bad mark anywhere (every "not wired" has an issue number)', () => {
    const files = execFileSync('git', ['-C', ROOT, 'ls-files'], { encoding: 'utf8' }).split('\n').filter(Boolean);
    const texts = new Map(files.filter((f) => /\.(mjs|yml|md|js)$/.test(f)).map((f) => [f, readFileSync(join(ROOT, f), 'utf8')]));
    const cfg = JSON.parse(readFileSync(join(ROOT, 'teamwain.wiring.json'), 'utf8'));
    assert.deepEqual(noteProblems({ texts, config: cfg }), []);
  });
});

describe('git run', () => {
  const git = (cwd, ...a) => execFileSync('git', ['-C', cwd, ...a], { stdio: 'ignore' });
  const put = (root, f, text) => { mkdirSync(dirname(join(root, f)), { recursive: true }); writeFileSync(join(root, f), text); };
  test('a new file in a branch: red without caller, green with a caller or a mark; a new loose note is red', () => {
    const root = mkdtempSync(join(tmpdir(), 'wiring-'));
    git(root, 'init', '-q', '-b', 'main');
    git(root, 'config', 'user.email', 't@t'); git(root, 'config', 'user.name', 't'); git(root, 'config', 'commit.gpgsign', 'false');
    put(root, 'core/old.mjs', 'export const o = 1;\n');
    git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'base');
    git(root, 'checkout', '-q', '-b', 'work');
    put(root, 'core/new.mjs', 'export const n = 1;\n');
    git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'new');
    const red = runWiringGuard({ root, config: {}, base: 'main' });
    assert.deepEqual(red.problems.map((p) => p.code), ['unwired']);
    put(root, 'core/old.mjs', "import { n } from './new.mjs';\nexport const o = n;\n");
    git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'call');
    assert.deepEqual(runWiringGuard({ root, config: {}, base: 'main' }).problems, []);
    put(root, 'core/old.mjs', "import { n } from './new.mjs';\n// the helper is not wired yet\nexport const o = n;\n");
    git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'note');
    assert.deepEqual(runWiringGuard({ root, config: {}, base: 'main' }).problems.map((p) => p.code), ['looseNote']);
  });
});
