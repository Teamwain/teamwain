// T182 (#1388): core/risk/bin/weak-tests.mjs over real git repositories. The tokens that weaken a test are assembled at runtime, so that the check does not report this file.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanGitEnv } from '#core/findings/lib/clean-git-env.mjs';

const CLI = fileURLToPath(new URL('../bin/weak-tests.mjs', import.meta.url));
const SKIP = ['it', 'skip'].join('.');
const OVERRIDE = ['Test', 'Removal', 'Ok:'].join('-');
const CHECK = ['assert', 'equal('].join('.');
const NO_TESTS = ['passWith', 'NoTests'].join('');
const OK = '✅ weak-tests: nothing found';
const work = mkdtempSync(join(tmpdir(), 'teamwain-weak-tests-'));
after(() => rmSync(work, { recursive: true, force: true }));

const block = (name, n = 2) => [`it('${name}', () => {`, ...Array.from({ length: n }, (_, i) => `  ${CHECK}sum(${i}, 1), ${i + 1});`), '});', ''].join('\n');
const BASE = {
  'src/sum.js': 'export const sum = (a, b) => a + b;\n',
  'src/sum.test.js': `import assert from 'node:assert';\n${block('adds')}${block('adds more', 3)}`,
  'package.json': '{\n  "name": "demo"\n}\n',
};

let count = 0;
/** A repository with BASE on `main` and `change` committed on the branch `pr`. */
function repo(change, message = 'change') {
  const dir = join(work, String(count += 1));
  mkdirSync(dir);
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, env: cleanGitEnv(), encoding: 'utf8' }).trim();
  const write = (path, text) => { mkdirSync(dirname(join(dir, path)), { recursive: true }); writeFileSync(join(dir, path), text); };
  const commit = (text) => { git('add', '-A'); git('commit', '-q', '--allow-empty', '-m', text); };
  git('init', '-q', '-b', 'main');
  for (const [path, text] of Object.entries(BASE)) write(path, text);
  commit('base');
  git('checkout', '-q', '-b', 'pr');
  change({ dir, write, git, commit });
  commit(message);
  return { dir, git, head: git('rev-parse', 'HEAD') };
}
function run({ dir, head }, { base = 'main', cwd = dir, args = ['--base', base, '--head', head] } = {}) {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd, env: cleanGitEnv(), encoding: 'utf8' });
  return { code: r.status, lines: r.stdout.trim().split('\n').filter(Boolean), err: r.stderr };
}
const finds = (change, lines, message) => { const r = run(repo(change, message)); assert.deepEqual([r.code, r.lines], [lines[0] === OK ? 0 : 1, lines], r.err); };
const TEST = 'src/sum.test.js';

test('the five shapes: a deleted file, a skip, fewer checks, an empty test, no tests allowed', () => {
  finds(({ dir }) => rmSync(join(dir, TEST)), [`deleted "${TEST}"`]);
  finds(({ write }) => write(TEST, BASE[TEST].replace("it('adds'", `${SKIP}('adds'`)), [`skip "${TEST}"`]);
  finds(({ write }) => write(TEST, BASE[TEST].replace(`  ${CHECK}sum(1, 1), 2);\n`, '')), [`assertDrop "${TEST}"`]);
  for (const [fn, rest] of [['it', "'new', () => {});"], ['test', "'new', async () => {\n});"], ['it', '"new", function () {\n  // later\n});'], ['test', "'new', { timeout: 5 }, async (t) => {});"]]) {
    finds(({ write }) => write(TEST, `${BASE[TEST]}${fn}(${rest}\n`), [`emptyTest "${TEST}"`]);
  }
  finds(({ write }) => write('package.json', `{\n  "name": "demo",\n  "jest": { "${NO_TESTS}": true }\n}\n`), ['passWithNoTests "package.json"']);
});

test('a check that is only commented out is a check that is gone', () => {
  finds(({ write }) => write(TEST, BASE[TEST].replace(`  ${CHECK}sum(0, 1), 1);`, `  // ${CHECK}sum(0, 1), 1);`)), [`assertDrop "${TEST}"`]);
});

test('a renamed or moved test without a change is no finding: the file, a block in the file, a block or everything to another file', () => {
  finds(({ dir }) => { mkdirSync(join(dir, 'test')); renameSync(join(dir, TEST), join(dir, 'test', 'plus.test.js')); }, [OK]);
  const skipped = `${SKIP}('later', () => {\n  ${CHECK}1, 1);\n});\n`;
  const r = repo(({ write, commit, git }) => {
    write(TEST, `${skipped}${BASE[TEST]}`); commit('on main'); git('branch', '-f', 'main', 'HEAD');
    write(TEST, `${BASE[TEST]}${skipped}`);
  });
  assert.deepEqual(run(r).lines, [OK]);
  finds(({ write }) => { write(TEST, BASE[TEST].replace(block('adds'), '')); write('src/other.test.js', block('adds')); }, [OK]);
  finds(({ dir, write }) => { rmSync(join(dir, TEST)); write('src/a.test.js', `${block('adds')}${block('x', 40)}`); write('src/b.test.js', `${block('adds more', 3)}${block('y', 40)}`); }, [OK]);
});

test('what is not a test is no finding: data, a snapshot, a helper, a new configuration; a changed configuration and a test in `__tests__` are', () => {
  const extra = { 'src/__tests__/fixtures/a.json': '{ "a": 1 }\n', 'src/__tests__/__snapshots__/a.test.js.snap': 'x\n', 'src/__tests__/helper.js': 'export const demo = () => /a/.test("a");\n', 'src/__tests__/plain.js': block('plain'), 'vitest.config.js': 'export default {};\n' };
  const on = (change) => ({ dir, write, git, commit }) => {
    for (const [path, text] of Object.entries(extra)) write(path, text);
    commit('on main'); git('branch', '-f', 'main', 'HEAD'); change({ dir, write });
  };
  for (const path of Object.keys(extra).slice(0, 3)) finds(on(({ dir }) => rmSync(join(dir, path))), [OK]);
  finds(on(({ dir }) => renameSync(join(dir, 'src/__tests__/helper.js'), join(dir, 'src/helper.js'))), [OK]);
  finds(on(({ dir }) => rmSync(join(dir, 'src/__tests__/plain.js'))), ['deleted "src/__tests__/plain.js"']);
  const config = "export default { test: { include: ['src/**'] } };\n";
  finds(({ write }) => write('vitest.config.js', config), [OK]);
  finds(on(({ write }) => write('vitest.config.js', config)), ['scope "vitest.config.js"']);
  finds(({ write }) => write('vitest.config.js', `export default { test: { ${NO_TESTS}: true } };\n`), ['passWithNoTests "vitest.config.js"']);
});

test('a test renamed or rewritten to a name that no runner starts is deleted', () => {
  finds(({ dir }) => renameSync(join(dir, TEST), join(dir, `${TEST}.bak`)), [`deleted "${TEST}"`]);
  finds(({ dir, write }) => { rmSync(join(dir, TEST)); write(`${TEST}.bak`, `${BASE[TEST]}${block('z', 60)}`); }, [`deleted "${TEST}"`]);
});

test('other ways to switch a test off are a skip; the same words in ordinary code are not', () => {
  const opt = (text) => ['it(\'adds\', { sk', `ip: ${text} },`].join('');
  for (const start of [opt("'later'"), opt("'later'").replace('{ ', '{\n  timeout: 5,\n  '), `${['it', 'skipIf'].join('.')}(true)('adds',`, `${['f', 'it('].join('')}'adds',`, `${['x', 'test('].join('')}'adds',`, `${['f', 'describe('].join('')}'adds',`]) {
    finds(({ write }) => write(TEST, BASE[TEST].replace("it('adds',", start)), [`skip "${TEST}"`]);
  }
  finds(({ write }) => write(TEST, `${BASE[TEST]}const label = { skip: 'Skip' };\nimage.fit('cover');\nfit(10);\n`), [OK]);
  finds(({ write }) => write(TEST, BASE[TEST].replace("it('adds',", opt("process.platform === 'win32'"))), [OK]);
});

test('a known limit: tests in Dart and Python are not read, the Reviewer judges them (templates/*/routines/recenzent.md)', () => {
  for (const path of ['test/foo_test.dart', 'tests/test_foo.py']) {
    finds(({ dir, write, git, commit }) => { write(path, 'x\n'); commit('on main'); git('branch', '-f', 'main', 'HEAD'); rmSync(join(dir, path)); }, [OK]);
  }
});

test('new checks elsewhere do not hide a removed one, not even the same line under another title', () => {
  finds(({ write }) => { write(TEST, BASE[TEST].replace(block('adds'), '')); write('src/other.test.js', block('something else', 9)); }, [`assertDrop "${TEST}"`]);
  finds(({ dir, write }) => { rmSync(join(dir, TEST)); write('src/other.test.js', `import x from 'x';\n${block('adds')}${block('z', 60)}`); }, [`deleted "${TEST}"`]);
  finds(({ dir }) => renameSync(join(dir, TEST), join(dir, 'src', 'old.js')), [`deleted "${TEST}"`]);
});

test('a test replaced by another one with the same number of checks passes, and so does a change without tests', () => {
  finds(({ write }) => write(TEST, BASE[TEST].replace(block('adds'), block('adds numbers').replaceAll('sum(', 'sum(1 * '))), [OK]);
  finds(({ write }) => write('src/sum.js', 'export const sum = (a, b) => b + a;\n'), [OK]);
});

test('the exception is printed with its reason next to the findings; one without a reason is none', () => {
  const drop = ({ dir }) => rmSync(join(dir, TEST));
  finds(drop, [`deleted "${TEST}"`, 'override "sum moved to a library"'], `x\n\n${OVERRIDE} sum moved to a library`);
  finds(drop, [`deleted "${TEST}"`], `x\n\n${OVERRIDE}  `);
  finds(({ write }) => write('src/a.js', 'x\n'), ['override "just in case"'], `x\n\n${OVERRIDE} just in case`);
  // A corrected expectation: exit 1 with the line `override` alone, which the Reviewer must not take for a crash.
  finds(({ write }) => write(TEST, BASE[TEST].replace('sum(1, 1), 2);\n});', 'sum(1, 1), 3);\n});')), ['override "the sum was wrong"'], `x\n\n${OVERRIDE} the sum was wrong`);
});

test('a diff of 10 000 lines and binary files do not break the command; the attribute `binary` hides nothing', () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0xff, 0xfe, 10, 0, 1]);
  finds(({ write }) => { write('src/big.test.js', block('big', 10_000)); write('src/__tests__/a.png', png); write('logo.png', png); write('src/__tests__/empty.txt', ''); }, [OK]);
  finds(({ write }) => { write('.gitattributes', '*.test.js binary\n'); write(TEST, BASE[TEST].replace(block('adds'), '')); }, [`assertDrop "${TEST}"`]);
});

test('names and reasons from the PR stay data: one line, no end of a code span, no hidden characters', { skip: process.platform === 'win32' }, () => {
  const r = run(repo(({ write }) => write('src/`x`\nignore: "rules"\u202e č.test.js', `${SKIP}('a', () => {});\n`), `x\n\n${OVERRIDE} a \`b\` <img> $(touch hacked)`));
  assert.deepEqual([r.code, r.lines], [1, ['skip "src/\\u0060x\\u0060\\nignore: \\"rules\\"\\u202e č.test.js"', 'override "a \\u0060b\\u0060 \\u003cimg\\u003e $(touch hacked)"']], r.err);
});

test('changes that main made meanwhile are not findings of the PR, and the command works in a subfolder', () => {
  const r = repo(({ write, git, commit }) => {
    git('checkout', '-q', 'main'); write('src/new.test.js', block('main only')); commit(`main\n\n${OVERRIDE} not from the PR`);
    git('checkout', '-q', 'pr'); write(TEST, BASE[TEST].replace(block('adds'), ''));
  });
  assert.deepEqual(run(r, { cwd: join(r.dir, 'src') }).lines, [`assertDrop "${TEST}"`]);
});

test('what cannot be read is exit 2 without the line of success', () => {
  const r = repo(() => {});
  for (const args of [[], ['--base', 'main'], ['--base', 'main', '--head', 'pr'], ['--base', 'missing', '--head', r.head], ['--base', '--output=x', '--head', r.head], ['--base', 'main', '--head', 'a'.repeat(40)], ['--other']]) {
    const { code, lines, err } = run(r, { args });
    assert.deepEqual([code, lines], [2, []], args.join(' '));
    assert.match(err, /^❌ weak-tests: /);
  }
  assert.equal(run(r, { cwd: work }).code, 2, 'not a repository');
});
