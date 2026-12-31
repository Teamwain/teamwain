// Gate (T4c, issue #148, audit finding A9): every path to a teamwain script that a routine template or the generated AGENTS.md names must EXIST in this package.
// No `→ #N` exemption: a path that is not there yet is a bug, not a promise. Globs (`*`) are checked by their directory.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { cli, initIn, read, tmp } from './helpers.mjs';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const PIN = '/srv/pin'; // what `initIn` passes as --teamwain-dir
const PACKAGE_DIRS = ['core', 'adapters', 'bin'];
// a path under the pin, or a bare package-relative path (start of text / after space, backtick, quote, parenthesis)
const PATH_RE = new RegExp(`(?:${PIN}/|(?<![\\w./$-]))((?:${PACKAGE_DIRS.join('|')})/[A-Za-z0-9_./*{}-]*[A-Za-z0-9_*}])`, 'g');
const NODE_RE = new RegExp(`\\bnode\\s+(?:\\S+=\\S+\\s+)*(?:${PIN}/)?([A-Za-z0-9_./-]+\\.mjs)\\b`, 'g');

/** Package paths named in `text`: [{ line, path }] (variable paths with `$` are not package paths). */
export function packagePaths(text) {
  const out = [];
  text.split('\n').forEach((l, i) => {
    for (const m of l.matchAll(PATH_RE)) out.push({ line: i + 1, path: m[1] });
    for (const m of l.matchAll(NODE_RE)) if (PACKAGE_DIRS.some((d) => m[1].startsWith(`${d}/`))) out.push({ line: i + 1, path: m[1] });
  });
  return out;
}

/** Package paths that do not exist: files must exist; a glob needs its directory (the part before the first `*`). */
export function missingPaths(text, root = ROOT) {
  return packagePaths(text).filter(({ path }) => {
    if (path.includes('{')) return false; // brace lists are prose, not a path
    const target = path.includes('*') ? dirname(`${path.slice(0, path.indexOf('*'))}x`) : path;
    return !existsSync(join(root, target));
  });
}

describe('every package path named by the routines exists', () => {
  const dir = join(ROOT, 'templates', 'cs', 'routines');
  const rendered = tmp();
  assert.equal(initIn(rendered).code, 0); // the real renderer, the real variables: `{{teamwainDir}}` becomes the pin
  test('the routine templates are really rendered and name many paths (the scan cannot go blind)', () => {
    const files = readdirSync(dir);
    assert.ok(files.length >= 8);
    const all = files.flatMap((f) => packagePaths(read(rendered, `.claude/routines/${f}`)));
    assert.ok(all.length > 30, `only ${all.length} paths found`);
  });
  for (const f of readdirSync(dir)) {
    test(`routines/${f} (rendered)`, () => assert.deepEqual(missingPaths(read(rendered, `.claude/routines/${f}`)).map((m) => `${f}:${m.line} ${m.path}`), []));
  }
  test('the raw templates name no `core/dispatcher/` (the directory is `core/dispatch/`)', () => {
    for (const f of readdirSync(dir)) assert.ok(!/core\/dispatcher\//.test(readFileSync(join(dir, f), 'utf8')), f);
  });
});

describe('the generated AGENTS.md', () => {
  test('names only paths that exist', () => {
    const d = tmp();
    assert.equal(initIn(d, '--agent', 'agents-md').code, 0);
    const text = read(d, 'AGENTS.md');
    assert.ok(packagePaths(text).length > 30);
    assert.deepEqual(missingPaths(text).map((m) => `AGENTS.md:${m.line} ${m.path}`), []);
  });
});

describe('sebetest: the gate finds a planted missing path', () => {
  test('files, glob directories and `node` calls', () => {
    assert.equal(missingPaths(`run node ${PIN}/core/dispatcher/claim-input.mjs --raw x`).length >= 1, true);
    assert.deepEqual(missingPaths(`run node ${PIN}/core/dispatch/bin/claim-input.mjs --raw x`), []);
    assert.equal(missingPaths('see `core/nowhere/*.mjs`').length, 1);
    assert.deepEqual(missingPaths('see `core/queue/prompt-*.mjs`'), []);
    assert.equal(missingPaths('`adapters/sessions-claude-routines/lib/nope.mjs`').length, 1);
    assert.deepEqual(missingPaths('deploy/bin/x.mjs and docs/core/y.md'), []);
  });
  test('the CLI itself exists', () => assert.equal(typeof cli, 'function'));
});
