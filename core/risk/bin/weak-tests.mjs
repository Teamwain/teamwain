#!/usr/bin/env node
// core/risk/bin/weak-tests.mjs — `node core/risk/bin/weak-tests.mjs --base <ref> --head <full sha>` (T182, #1388): did the change delete or soften a test?
// The Recenzent runs it over the exact head of a PR (templates/*/routines/recenzent.md, STEP 4 point 5), in every project; the level of the risk does not change.
// Output: one line per finding, `<kind> "<file>"`; `override "<reason>"` for every `Test-Removal-Ok: <reason>` in the commits. Exit 0 = nothing, 1 = findings, 2 = not readable.
// Reads git objects only: nothing of the PR is run (no checkout, no external diff, no textconv). A name and a reason come from the PR, so they are printed escaped, as data.
import { parseArgs } from 'node:util';
import { makeGit } from '#core/merge/conflict-resolve.mjs';
import { commandKinds, heldTests, isCheckedPath, overrideReasons, withoutMovedTests } from '../test-weakening.mjs';

const FULL_SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const STATUS = { A: 'added', D: 'removed', M: 'modified', R: 'renamed', T: 'modified' };
const MAX_REASON = 200;
// `--text`: an attribute `binary` in the PR must not hide a test; `-l0`: no limit after which a moved file looks deleted.
const DIFF = ['--literal-pathspecs', 'diff', '--no-color', '--no-ext-diff', '--no-textconv', '--text', '-M', '-l0'];

/** A quoted text without anything that could end a code span, open an HTML tag or change how the line looks. */
const quote = (text) => JSON.stringify(text).replace(/[^\x20-\x7e\p{L}\p{N}]|[`<>]/gu, (c) => [...Array(c.length).keys()].map((i) => `\\u${c.charCodeAt(i).toString(16).padStart(4, '0')}`).join(''));

/** Changed files between two commits; `same` = the content did not change. */
function changedFiles(git, from, to) {
  const parts = git([...DIFF, '--raw', '--no-abbrev', '-z', from, to]).stdout.split('\0');
  const files = [];
  for (let i = 0; i < parts.length && parts[i];) {
    const [, , before, after, letter] = parts[i].split(' ');
    const status = STATUS[letter[0]];
    if (!status) throw new Error(`unknown status ${letter}`);
    const first = parts[i + 1];
    const renamed = status === 'renamed';
    files.push({ path: renamed ? parts[i + 2] : first, previousPath: renamed ? first : '', status, same: before === after });
    i += renamed ? 3 : 2;
  }
  return files;
}

/** The hunks of one file. No hunk in a changed file = not readable; only a new or deleted empty file has none. */
function patchOf(git, from, to, file) {
  if (file.same) return '';
  const text = git([...DIFF, '-U0', from, to, '--', ...[file.previousPath, file.path].filter(Boolean)]).stdout;
  const start = text.search(/^@@ /m);
  if (start >= 0) return text.slice(start);
  if (file.status === 'added' || file.status === 'removed') {
    const size = git(['cat-file', '-s', `${file.status === 'added' ? to : from}:${file.path}`]).stdout.trim();
    if (size === '0') return '';
  }
  throw new Error(`no readable diff of ${quote(file.path)}`);
}

function check() {
  const { values } = parseArgs({ options: { base: { type: 'string' }, head: { type: 'string' } } });
  const { base = '', head = '' } = values;
  if (!base || base.startsWith('-') || !FULL_SHA.test(head)) throw new Error('usage: weak-tests.mjs --base <ref> --head <full sha>');
  const git = makeGit(makeGit(process.cwd())(['rev-parse', '--show-toplevel']).stdout.replace(/\n$/, ''));
  const from = git(['merge-base', base, head]).stdout.trim();
  const files = changedFiles(git, from, head)
    .filter((f) => isCheckedPath(f.path) || isCheckedPath(f.previousPath))
    .map((f) => {
      const old = f.previousPath || f.path;
      // Only these two need the old file; reading it for every changed one is slow with a huge file.
      const wasTest = ['removed', 'renamed'].includes(f.status) && heldTests(old, () => git(['cat-file', 'blob', `${from}:${old}`]).stdout);
      return { ...f, wasTest, changes: f.same ? 0 : 1, patch: patchOf(git, from, head, f) };
    });
  const lines = new Set();
  for (const file of withoutMovedTests(files)) {
    for (const kind of commandKinds(file)) lines.add(`${kind} ${quote(file.status === 'renamed' && kind === 'deleted' ? file.previousPath : file.path)}`);
  }
  const messages = git(['log', '-z', '--format=%B', `${base}..${head}`]).stdout.split('\0');
  for (const reason of overrideReasons(messages)) if (reason) lines.add(`override ${quote(reason.slice(0, MAX_REASON))}`);
  return [...lines];
}

try {
  const lines = check();
  console.log(lines.length ? lines.join('\n') : '✅ weak-tests: nothing found');
  process.exitCode = lines.length ? 1 : 0;
} catch (err) {
  console.error(`❌ weak-tests: ${String(err?.message ?? err).replace(/[\p{C}`]/gu, '?').slice(0, 400)}`);
  process.exitCode = 2;
}
