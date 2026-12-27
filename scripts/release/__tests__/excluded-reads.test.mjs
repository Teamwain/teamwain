// T24o (#831), T88o3 (#1092): a test that stays in the public snapshot must not need a file the snapshot leaves out, unless the test that needs it
// carries `{ skip: SKIP_IN_SNAPSHOT }`. Importing the helper is not enough: every read and import is looked at on its own, and a static import can
// never be skipped (the whole file fails to load). So the next such case shows up in the development repo, not at release time.
// It does NOT see reads made by product code (e.g. an adapter loading `.claude/routines/` or a gate with an allow list), lists of paths
// walked later, whole directories or paths built from parts. Those show up only in the full suite inside the snapshot (publish-public --verify).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { cleanGitEnv } from '#core/findings/lib/clean-git-env.mjs';
import { EXCLUDE_FILE, excludePatterns } from '../publish-public.mjs';
import { publicBlocks } from '../public-blocks.mjs';
import { SKIP_IN_SNAPSHOT } from './dev-repo.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
/** `test -> excluded file` that only looks like a read, each checked by hand. One pair at a time: anything else in the same test is still found. */
const DATA_ONLY = [
  'core/dispatch/__tests__/started.test.mjs -> .claude/routines/implementator.md', // in the snapshot it writes a stand-in to a temp folder
  'scripts/release/__tests__/excluded-reads.test.mjs -> CLAUDE.md', // the made-up sources below
];

/** A line that reads from the repository itself (not from a temp folder a test built). Fixture and list literals are not reads. */
const REPO_READ = /\bnew URL\(|\$\{(?:root|ROOT)\}|\b(?:join|resolve)\((?:ROOT|root|REPO)\b|\b(?:readFileSync|readdirSync|read|json)\(\s*['"`]/;
/** The same reads by the called name, so one broken over several lines is seen too. */
const READERS = new Set(['URL', 'readFileSync', 'readdirSync', 'read', 'json']);

const isStaticImport = (n) => ts.isImportDeclaration(n) || ts.isExportDeclaration(n);
const isDynamicImport = (n) => ts.isCallExpression(n) && (n.expression.kind === ts.SyntaxKind.ImportKeyword || n.expression.getText() === 'require');
const isReader = (n) => (ts.isCallExpression(n) || ts.isNewExpression(n)) && READERS.has(n.expression.getText());

/** `test('…', { skip: SKIP_IN_SNAPSHOT }, …)`, the same with `describe` and `it`. */
const isSkipped = (n) => ts.isCallExpression(n) && /^(?:test|it|describe)$/.test(n.expression.getText())
  && n.arguments.some((a) => ts.isObjectLiteralExpression(a) && a.properties.some((p) => ts.isPropertyAssignment(p) && p.name.getText() === 'skip' && p.initializer.getText() === 'SKIP_IN_SNAPSHOT'));

/** Excluded files of this repo that `source` (a test at `file`) imports or reads by a string literal outside a test skipped in the snapshot. */
export function excludedReads(source, file, excluded) {
  const out = new Set();
  const lines = source.split('\n');
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const visit = (node, skipped) => {
    if (ts.isStringLiteralLike(node) || ts.isTemplateTail(node)) {
      const parent = node.parent;
      const needs = isStaticImport(parent) || (!skipped && (isDynamicImport(parent) || (isReader(parent) && parent.arguments[0] === node)
        || REPO_READ.test(lines[tree.getLineAndCharacterOfPosition(node.getStart()).line])));
      const literal = node.text.replace(/^\//, '');
      if (needs) for (const p of [literal, posix.join(posix.dirname(file), literal)]) if (excluded.has(p)) out.add(p);
    }
    const inside = skipped || isSkipped(node);
    ts.forEachChild(node, (child) => visit(child, inside));
  };
  visit(tree, false);
  return [...out];
}

const AT = 'scripts/x/__tests__/y.test.mjs';
const EXCLUDED = new Set(['CLAUDE.md', 'site/a.md', 'site/a.mjs']);
const readsOf = (source) => excludedReads(source, AT, EXCLUDED);

test('the check finds root-relative, template and file-relative paths', () => {
  assert.deepEqual(readsOf("read(`${root}CLAUDE.md`); read('../../../site/a.md')"), ['CLAUDE.md', 'site/a.md']);
  assert.deepEqual(readsOf("read('README.md') // CLAUDE.md\nconst fixture = { 'CLAUDE.md': 'x' };\nreadFileSync(join(dir, 'CLAUDE.md'))"), []);
});

test('the check finds imports of every kind and reads through a helper, also over several lines', () => {
  for (const source of [
    "import { a } from '../../../site/a.mjs';", "import {\n  a,\n} from '../../../site/a.mjs';", "import '../../../site/a.mjs';", "export * from '../../../site/a.mjs';",
    "const { a } = await import('../../../site/a.mjs');", "await import(\n  '../../../site/a.mjs'\n);", "require('../../../site/a.mjs');",
    "json('site/a.mjs')", "readFileSync(\n  'site/a.mjs',\n)", "new URL(\n  '../../../site/a.mjs', import.meta.url)",
  ]) assert.deepEqual(readsOf(source), ['site/a.mjs'], source);
  assert.deepEqual(readsOf("import { a } from '../../../core/a.mjs';\nimport fs from 'node:fs';"), []);
});

test('only the skip of the very test (or its describe) that reads counts; a static import is never skipped', () => {
  const helper = "import { SKIP_IN_SNAPSHOT } from '../../release/__tests__/dev-repo.mjs';\n";
  const skipped = "test('a', { skip: SKIP_IN_SNAPSHOT }, async () => { await import('../../../site/a.mjs'); json('site/a.md'); });\n";
  assert.deepEqual(readsOf(helper + skipped), []);
  assert.deepEqual(readsOf(`${helper}describe('d', { skip: SKIP_IN_SNAPSHOT }, () => { test('a', () => json('site/a.md')); });`), []);
  assert.deepEqual(readsOf(`${helper}${skipped}test('b', () => json('site/a.md'));`), ['site/a.md']);
  assert.deepEqual(readsOf(`${helper}test('b', { skip: false }, () => json('site/a.md'));`), ['site/a.md']);
  assert.deepEqual(readsOf(`${helper}import { a } from '../../../site/a.mjs';\n${skipped}`), ['site/a.mjs']);
});

/** Is the path left out of the snapshot: by the list of left-out files, or as a building block (or its test) that is not public. */
function leftOut(tracked) {
  const patterns = excludePatterns(readFileSync(join(ROOT, EXCLUDE_FILE), 'utf8'));
  const open = publicBlocks(ROOT);
  const closed = [...new Set(tracked.map((p) => /^templates\/blocks\/([^/]+)\//.exec(p)?.[1]).filter((id) => id && !open.includes(id)))];
  const ofClosed = (p) => closed.some((id) => p.startsWith(`templates/blocks/${id}/`) || p === `core/blocks/__tests__/block-${id}.test.mjs` || p.startsWith(`core/blocks/__tests__/block-${id}-`));
  return (p) => patterns.some((re) => re.test(p)) || ofClosed(p);
}

test('no test of the snapshot needs an excluded file without being skipped there', { skip: SKIP_IN_SNAPSHOT }, () => {
  const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8', env: cleanGitEnv() }).split('\0').filter(Boolean);
  const gone = leftOut(tracked);
  const excluded = new Set(tracked.filter((p) => gone(p) && existsSync(join(ROOT, p)) && statSync(join(ROOT, p)).isFile()));
  // helpers of the tests too: a test that imports one fails with it
  const tests = tracked.filter((f) => (f.endsWith('.test.mjs') || /(?:^|\/)__tests__\/.*\.mjs$/.test(f)) && !gone(f) && existsSync(join(ROOT, f)));
  assert.ok(tests.length > 100 && excluded.size > 100, 'the check looked at something');
  const found = tests.flatMap((f) => excludedReads(readFileSync(join(ROOT, f), 'utf8'), f, excluded).map((p) => `${f} -> ${p}`));
  assert.deepEqual(DATA_ONLY.filter((d) => !found.includes(d)), [], 'an entry of DATA_ONLY that is no longer needed');
  assert.deepEqual(found.filter((d) => !DATA_ONLY.includes(d)), [], `these tests would fail in the public snapshot: give the test { skip: SKIP_IN_SNAPSHOT } (scripts/release/__tests__/dev-repo.mjs) and import the file inside it, exclude the test in ${EXCLUDE_FILE}, or add the pair to DATA_ONLY`);
});
