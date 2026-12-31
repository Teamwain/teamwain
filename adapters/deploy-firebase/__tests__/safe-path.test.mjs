// Ported from <upstream> scripts/deploy/__tests__/safe-path.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// The pieces of the upstream test that belong to this adapter: safe-path, the graph (.js -> .ts, JSON), secrets.ts and the hook-free worktree.
// The `rebaseline --out-prefix` test stays upstream (the adapter writes through `safeTarget` of baseline-apply, covered by baseline-hardening).
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, writeFileSync, symlinkSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { insideRoot, repoRootOf, assertNotSymlink, checkOutFile } from '../lib/safe-path.mjs';
import { buildGraph, exportsFromIndex, resolveImport } from '../lib/graph.mjs';
import { secretNames } from '../lib/secrets-used.mjs';
import { makeGit } from '../git/baseline-git.mjs';

const tmp = () => realpathSync(mkdtempSync(join(tmpdir(), 'teamwain-safe-')));
const gitIn = (cwd, ...a) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: tmp() } }).trim();
function canSymlink() { try { const d = tmp(); writeFileSync(join(d, 'a'), ''); symlinkSync(join(d, 'a'), join(d, 'b')); return true; } catch { return false; } }
const sym = canSymlink() ? {} : { skip: 'a symlink cannot be created' };

function repo() {
  const root = tmp();
  mkdirSync(join(root, '.git'));
  mkdirSync(join(root, 'src'));
  return root;
}

test('repoRootOf finds .git folder and .git file (linked worktree)', () => {
  const root = repo();
  assert.equal(repoRootOf(join(root, 'src', 'a.ts')), root);
  const wt = tmp();
  writeFileSync(join(wt, '.git'), 'gitdir: /x');
  mkdirSync(join(wt, 'src'));
  assert.equal(repoRootOf(join(wt, 'src', 'a.ts')), wt);
});

test('resolveImport: plain json in repo resolves, ../ outside returns null', () => {
  const root = repo();
  writeFileSync(join(root, 'src', 'd.json'), '{}');
  const from = join(root, 'src', 'a.ts');
  assert.equal(resolveImport(from, './d.json', new Set()), join(root, 'src', 'd.json'));
  const outside = tmp();
  writeFileSync(join(outside, 'x.json'), '{}');
  const rel = relative(join(root, 'src'), join(outside, 'x.json'));
  assert.equal(resolveImport(from, rel, new Set()), null);
});

test('resolveImport works in linked worktree (.git file)', () => {
  const wt = tmp();
  writeFileSync(join(wt, '.git'), 'gitdir: /x');
  mkdirSync(join(wt, 'src'));
  writeFileSync(join(wt, 'src', 'd.json'), '{}');
  assert.equal(resolveImport(join(wt, 'src', 'a.ts'), './d.json', new Set()), join(wt, 'src', 'd.json'));
});

test('resolveImport/buildGraph/exportsFromIndex: `./x.js` is the tsc spelling of `x.ts` — edge must not vanish (#1992)', () => {
  const root = repo();
  const src = join(root, 'src');
  mkdirSync(join(src, 'sub'));
  writeFileSync(join(src, 'types.ts'), 'export const G = 1;\n');
  writeFileSync(join(src, 'sub', 'index.ts'), 'export const S = 1;\n');
  writeFileSync(join(src, 'a.ts'), "import { G } from './types.js';\nexport const a = () => G;\n");
  writeFileSync(join(src, 'index.ts'), "export { a } from './a.js';\nexport { S } from './sub/index.js';\n");
  const files = new Set(['types.ts', 'a.ts', 'index.ts', join('sub', 'index.ts')].map((f) => join(src, f)));
  assert.equal(resolveImport(join(src, 'a.ts'), './types.js', files), join(src, 'types.ts'));
  assert.equal(resolveImport(join(src, 'a.ts'), './missing.js', files), null);
  assert.ok(buildGraph(src, { root }).forward.get(join(src, 'a.ts')).has(join(src, 'types.ts')));
  const ex = exportsFromIndex(src);
  assert.equal(ex.get('a'), join(src, 'a.ts'));
  assert.equal(ex.get('S'), join(src, 'sub', 'index.ts'));
});

test('resolveImport: json symlink returns null', sym, () => {
  const root = repo();
  writeFileSync(join(root, 'src', 'real.json'), '{}');
  symlinkSync(join(root, 'src', 'real.json'), join(root, 'src', 'link.json'));
  assert.equal(resolveImport(join(root, 'src', 'a.ts'), './link.json', new Set()), null);
});

test('insideRoot handles missing targets and escapes', sym, () => {
  const root = repo();
  assert.equal(insideRoot(root, join(root, 'new', 'file.json')), true);
  const outside = tmp();
  symlinkSync(outside, join(root, 'esc'));
  assert.equal(insideRoot(root, join(root, 'esc', 'f.json')), false);
  assert.equal(insideRoot(root, join(outside, 'f.json')), false);
});

test('assertNotSymlink throws on symlink only', sym, () => {
  const d = tmp();
  writeFileSync(join(d, 'a'), '');
  symlinkSync(join(d, 'a'), join(d, 'b'));
  assert.doesNotThrow(() => assertNotSymlink(join(d, 'a')));
  assert.doesNotThrow(() => assertNotSymlink(join(d, 'missing')));
  assert.throws(() => assertNotSymlink(join(d, 'b')), /symlink/);
});

test('secrets.ts: regular file ok, symlink rejected', sym, () => {
  const src = tmp();
  writeFileSync(join(src, 'secrets.ts'), "defineSecret('A_KEY')");
  assert.deepEqual(secretNames(src), ['A_KEY']);
  const src2 = tmp();
  const other = tmp();
  writeFileSync(join(other, 'secrets.ts'), "defineSecret('B_KEY')");
  symlinkSync(join(other, 'secrets.ts'), join(src2, 'secrets.ts'));
  assert.throws(() => secretNames(src2), /symlink/);
});

test('withWorktree does not run post-checkout hook from core.hooksPath', () => {
  const r = tmp();
  gitIn(r, 'init', '-q');
  writeFileSync(join(r, 'f'), '1');
  gitIn(r, 'add', 'f');
  gitIn(r, 'commit', '-qm', 'c');
  const hooks = join(r, 'hk');
  mkdirSync(hooks);
  const mark = join(r, 'mark.txt');
  writeFileSync(join(hooks, 'post-checkout'), `#!/bin/sh\necho ran > "${mark}"\n`, { mode: 0o755 });
  gitIn(r, 'config', 'core.hooksPath', hooks);
  const sha = gitIn(r, 'rev-parse', 'HEAD');
  makeGit(r).withWorktree(sha, () => 0);
  assert.equal(existsSync(mark), false, 'hook must not run');
  gitIn(r, 'worktree', 'add', '--detach', join(tmp(), 'plain'), sha);
  assert.equal(existsSync(mark), true, 'control: plain worktree add runs the hook');
});

test('checkOutFile: outside root throws', () => {
  assert.throws(() => checkOutFile(repo(), join(tmp(), 'fp-x.json')), /outside the repo/);
});

test('checkOutFile: symlink at target inside root throws', sym, () => {
  const root = repo();
  writeFileSync(join(root, 'src', 'real.json'), '{}');
  symlinkSync(join(root, 'src', 'real.json'), join(root, 'src', 'fp-x.json'));
  assert.throws(() => checkOutFile(root, join(root, 'src', 'fp-x.json')), /symlink/);
});

test('checkOutFile: new target in new subfolder inside root passes and can be written', () => {
  const root = repo();
  const file = join(root, 'out', 'sub', 'fp-x.json');
  assert.doesNotThrow(() => checkOutFile(root, file));
  mkdirSync(join(root, 'out', 'sub'), { recursive: true });
  writeFileSync(file, '{}');
  assert.equal(existsSync(file), true);
});

test('secrets.ts: dangling symlink rejected (not treated as missing)', sym, () => {
  const src = tmp();
  symlinkSync(join(tmp(), 'nope.ts'), join(src, 'secrets.ts'));
  assert.throws(() => secretNames(src), /symlink/);
});

test('secrets.ts: missing file is fine', () => {
  assert.deepEqual(secretNames(tmp()), []);
});
