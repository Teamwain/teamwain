// T21a2 (#421): reader graph (core/checks/slop-graph.mjs) on synthetic trees - ported from upstream scripts/docs-checks/__tests__/slop-graph.test.js. No network, no real paths.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildGraph, matcher, readTreeFile } from '../slop-graph.mjs';

const KINDS = { code: { globs: ['src/**'], ext: ['.js', '.json'] }, agents: { globs: ['CLAUDE.md'] } };
const names = (list) => list.map((i) => i.file).sort();
/** Graph over a tree { path: text }; every `.md` is a candidate unless `candidates` says otherwise. */
const run = (tree, o = {}) => {
  const files = Object.keys(tree);
  return buildGraph({ files, read: (f) => tree[f] ?? null, readerKinds: o.readerKinds ?? KINDS, ignoreReaders: o.ignoreReaders, candidates: o.candidates ?? files.filter((f) => f.endsWith('.md')) });
};

test('links: from the repo root, relative, import without extension, a glob in one directory -> live', () => {
  const r = run({
    'CLAUDE.md': 'notes/a.md', 'notes/a.md': '[b](./sub/b.md)', 'notes/sub/b.md': '',
    'src/x.js': "require('../tools/lib');\nrun('tools/t/*.test.js')", 'tools/lib.js': '', 'tools/t/one.test.js': '',
  }, { candidates: ['notes/a.md', 'notes/sub/b.md', 'tools/lib.js', 'tools/t/one.test.js'] });
  assert.deepEqual(names(r.noReader), []);
  for (const f of ['notes/sub/b.md', 'tools/lib.js', 'tools/t/one.test.js']) assert.ok(r.live.has(f), f);
});

test('a document that only links to itself, or that only a dead document links to, has no reader', () => {
  const r = run({ 'CLAUDE.md': '', 'notes/self.md': 'notes/self.md and ./self.md', 'notes/a.md': 'notes/b.md', 'notes/b.md': '' });
  assert.deepEqual(names(r.noReader), ['notes/a.md', 'notes/b.md', 'notes/self.md']);
});

test('`**` and a glob without a fixed directory read nobody (they classify paths, they do not read)', () => {
  const r = run({ 'src/cfg.json': '{"docs": ["notes/**", "**/*.md", "*.md"]}', 'notes/a.md': '' });
  assert.deepEqual(names(r.noReader), ['notes/a.md']);
});

test('uncertain: only a file name from elsewhere, the README of a directory with live files, a subdirectory named in code', () => {
  const r = run({
    'CLAUDE.md': 'see lonely.md and notes/live.md', 'notes/x/lonely.md': '', 'notes/live.md': '', 'notes/README.md': '',
    'src/a/s.js': "path.join(__dirname, 'fix')", 'src/a/fix/case/ok.md': '',
  });
  assert.deepEqual(names(r.uncertain), ['notes/README.md', 'notes/x/lonely.md', 'src/a/fix/case/ok.md']);
  assert.deepEqual(names(r.noReader), []);
});

test('a human root mentions a top-level directory -> only its direct files are uncertain (upstream review #945)', () => {
  const kinds = { ...KINDS, human: { globs: ['README.md'] } };
  const r = run({ 'README.md': 'the content is in notes/', 'notes/a.md': '', 'notes/sub/b.md': '', 'tools/other.md': '' }, { readerKinds: kinds });
  assert.deepEqual(names(r.uncertain), ['notes/a.md']);
  assert.deepEqual(names(r.noReader), ['notes/sub/b.md', 'tools/other.md']);
});

test('a human root mentions a directory of depth >= 2 -> the whole subtree is uncertain, a sibling with the same prefix is not', () => {
  const kinds = { ...KINDS, human: { globs: ['README.md'] } };
  const r = run({ 'README.md': 'unsorted: notes/audit/', 'notes/audit/a.md': '', 'notes/audit/p/b-2.md': '', 'notes/audit/x/y/c.md': '', 'notes/auditx/d.md': '', 'notes/other.md': '' }, { readerKinds: kinds });
  assert.deepEqual(names(r.uncertain), ['notes/audit/a.md', 'notes/audit/p/b-2.md', 'notes/audit/x/y/c.md']);
  assert.deepEqual(names(r.noReader), ['notes/auditx/d.md', 'notes/other.md']);
});

test('the key "scripts" in package.json does not make a directory live (a word without a slash counts only in code outside the root and package.json)', () => {
  const kinds = { pkg: { globs: ['package.json'] }, code: { globs: [], ext: ['.json'] } };
  const r = run({ 'package.json': '{"scripts": {}, "tools": 1}', 'tools/a.md': '' }, { readerKinds: kinds });
  assert.deepEqual(names(r.noReader), ['tools/a.md']);
});

test('ignoreReaders: a config that merely lists paths is not a reader', () => {
  const tree = { 'src/cfg.json': '{"areas": ["notes/a.md"]}', 'notes/a.md': '' };
  assert.deepEqual(names(run(tree).noReader), []);
  assert.deepEqual(names(run(tree, { ignoreReaders: ['src/cfg.json'] }).noReader), ['notes/a.md']);
});

test('package-lock.json next to a live package.json is live', () => {
  const r = run({ 'tools/e2e/package.json': '{}', 'tools/e2e/package-lock.json': '{}' }, { readerKinds: { pkg: { globs: ['**/package.json'] } }, candidates: ['tools/e2e/package-lock.json'] });
  assert.deepEqual(names(r.noReader), []);
});

test('mutation: without the root the same document has no reader, and the first matching kind wins', () => {
  const tree = { 'CLAUDE.md': 'notes/a.md', 'notes/a.md': '' };
  assert.deepEqual(names(run(tree).noReader), []);
  assert.deepEqual(names(run(tree, { readerKinds: { code: KINDS.code }, candidates: ['notes/a.md'] }).noReader), ['notes/a.md']);
  assert.equal(run(tree, { readerKinds: { first: { globs: ['CLAUDE.md'] }, second: { globs: ['CLAUDE.md'] } } }).roots.get('CLAUDE.md'), 'first');
});

test('matcher: an empty list matches nothing', () => {
  assert.equal(matcher([])('a.md'), false);
  assert.equal(matcher(undefined)('a.md'), false);
  assert.equal(matcher(['docs/**'])('docs/a/b.md'), true);
});

test('readTreeFile: text is read, a binary extension, a symlink and a missing file are null', () => {
  const dir = mkdtempSync(join(tmpdir(), 'slop-graph-'));
  mkdirSync(join(dir, 'd'));
  writeFileSync(join(dir, 'd', 'a.md'), 'hello');
  writeFileSync(join(dir, 'pic.png'), 'x');
  symlinkSync(join(dir, 'd', 'a.md'), join(dir, 'link.md'));
  assert.equal(readTreeFile(dir, 'd/a.md'), 'hello');
  assert.equal(readTreeFile(dir, 'pic.png'), null);
  assert.equal(readTreeFile(dir, 'link.md'), null);
  assert.equal(readTreeFile(dir, 'missing.md'), null);
});
