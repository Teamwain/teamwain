// Fingerprint `deps` without dev dependencies (format 3) - node --test, synthetic repo in tmp.
// Synthetic on purpose: a test over a real lockfile could be "fixed" by a new lockfile and stop proving that the fingerprint sees a production change.

import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  computeFingerprints, lockWithoutLocalPackages, packageJsonForDeps, BUILD_TOOLCHAIN, FINGERPRINT_FORMAT,
} from '../lib/fingerprint.mjs';

let root;
const w = (rel, text) => { mkdirSync(join(root, rel, '..'), { recursive: true }); writeFileSync(join(root, rel), text); };
const PKG = '@acme/shared-core';
const LOCAL = { [PKG]: 'packages/shared-core' };

/** Lockfile v3: produkční `a`, vývojové `vite` (dev), `devOptional` `fsevents`, toolchain `typescript` (dev), lokální jádro. */
const lock = ({ vite = '5.0.0', a = '1.0.0', fsevents = '2.0.0', ts = '5.2.0', rootDev = { vite: '^5.0.0', typescript: '^5.2.0' }, withDev = true } = {}) => JSON.stringify({
  name: 'x', lockfileVersion: 3,
  packages: {
    '': { name: 'f', dependencies: { a: '^1.0.0', [PKG]: 'file:vendor/core.tgz' }, ...(withDev ? { devDependencies: rootDev } : {}) },
    [`node_modules/${PKG}`]: { version: '1.0.0', integrity: 'sha512-AAA' },
    'node_modules/a': { version: a },
    ...(withDev ? { 'node_modules/vite': { version: vite, dev: true }, 'node_modules/vite/node_modules/esbuild': { version: vite, dev: true } } : {}),
    'node_modules/fsevents': { version: fsevents, devOptional: true },
    'node_modules/typescript': { version: ts, dev: true },
  },
});
const pkgJson = ({ vite = '^5.0.0', a = '^1.0.0', ts = '^5.2.0', scripts = { build: 'tsc' } } = {}) =>
  JSON.stringify({ name: 'f', scripts, dependencies: { a, [PKG]: 'file:vendor/core.tgz' }, devDependencies: { vite, typescript: ts } }, null, 2);

function repo() {
  w('packages/shared-core/package.json', JSON.stringify({ name: PKG, peerDependencies: {} }));
  w('packages/shared-core/tsconfig.json', '{}');
  w('packages/shared-core/src/index.ts', 'export const X = 1;\n');
  w('backend/package.json', pkgJson());
  w('backend/package-lock.json', lock());
  w('backend/tsconfig.json', '{}');
  w('backend/src/fnNone.ts', 'export const fnNone = 1;\n');
  w('backend/src/index.ts', "export { fnNone } from './fnNone';\n");
}
const deps = () => computeFingerprints({
  repoRoot: root, functionsDir: join(root, 'backend'), endpoints: { fnNone: { trigger: 'callable' } }, codebase: 'default', localPackages: LOCAL,
}).fnNone.parts.deps;

beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'fpdeps-')); repo(); });
afterEach(() => rmSync(root, { recursive: true, force: true }));

test('formát otisku je 3', () => {
  assert.equal(FINGERPRINT_FORMAT, 3);
});

test('verze dev-only balíčku v lockfilu i v devDependencies → deps STEJNÉ', () => {
  const before = deps();
  w('backend/package-lock.json', lock({ vite: '6.1.0', rootDev: { vite: '^6.1.0', typescript: '^5.2.0' } }));
  w('backend/package.json', pkgJson({ vite: '^6.1.0' }));
  assert.equal(deps(), before);
});

test('nový dev-only balíček (lockfile i devDependencies) → deps STEJNÉ', () => {
  const before = deps();
  const l = JSON.parse(lock());
  l.packages['node_modules/vitest'] = { version: '3.0.0', dev: true };
  l.packages[''].devDependencies.vitest = '^3.0.0';
  w('backend/package-lock.json', JSON.stringify(l));
  const p = JSON.parse(pkgJson());
  p.devDependencies.vitest = '^3.0.0';
  w('backend/package.json', JSON.stringify(p));
  assert.equal(deps(), before);
});

test('produkční závislost (lockfile, nebo rozsah v package.json) → deps JINÉ', () => {
  const before = deps();
  w('backend/package-lock.json', lock({ a: '1.1.0' }));
  const afterLock = deps();
  assert.notEqual(afterLock, before);
  w('backend/package.json', pkgJson({ a: '^1.1.0' }));
  assert.notEqual(deps(), afterLock);
});

test('položka bez `dev` se počítá; `devOptional` se počítá (v produkci je volitelná)', () => {
  const before = deps();
  w('backend/package-lock.json', lock({ fsevents: '2.3.3' }));
  assert.notEqual(deps(), before);
  const l = lockWithoutLocalPackages(lock(), LOCAL);
  assert.ok(l.packages['node_modules/a']);
  assert.ok(l.packages['node_modules/fsevents']);
  assert.equal(l.packages['node_modules/vite'], undefined);
  assert.equal(l.packages['node_modules/vite/node_modules/esbuild'], undefined);
});

test('kořen lockfilu: devDependencies pryč (kromě toolchainu), dependencies zůstávají', () => {
  const l = lockWithoutLocalPackages(lock(), LOCAL);
  assert.deepEqual(l.packages[''].devDependencies, { typescript: '^5.2.0' });
  assert.deepEqual(l.packages[''].dependencies, { a: '^1.0.0', [PKG]: 'file:vendor/core.tgz' });
  // a changed range of a dev-only package in the root gives no other fingerprint
  const before = deps();
  w('backend/package-lock.json', lock({ rootDev: { vite: '^7.0.0', typescript: '^5.2.0' } }));
  assert.equal(deps(), before);
});

test('toolchain: typescript je dev, ale mění nasazený lib/ → deps JINÉ', () => {
  assert.ok(BUILD_TOOLCHAIN.has('typescript'));
  const before = deps();
  w('backend/package-lock.json', lock({ ts: '5.9.0' }));
  assert.notEqual(deps(), before);
  w('backend/package-lock.json', lock());
  w('backend/package.json', pkgJson({ ts: '^5.9.0' }));
  assert.notEqual(deps(), before);
});

test('ostatní části package.json (scripts, dependencies) dál mění deps; mezery a pořadí klíčů ne', () => {
  const before = deps();
  w('backend/package.json', pkgJson({ scripts: { build: 'tsc -p .' } }));
  assert.notEqual(deps(), before);
  w('backend/package.json', JSON.stringify(JSON.parse(pkgJson())));
  assert.equal(deps(), before);
});

test('lokální balíčky dál vyřazené: integrity tarballu jádra deps nemění', () => {
  const before = deps();
  const l = JSON.parse(lock());
  l.packages[`node_modules/${PKG}`].integrity = 'sha512-JINÉ';
  w('backend/package-lock.json', JSON.stringify(l));
  assert.equal(deps(), before);
  assert.equal(lockWithoutLocalPackages(lock(), LOCAL).packages[`node_modules/${PKG}`], undefined);
});

test('lockfile v1/v2 (`dependencies`): položky dev: true pryč, vnořené také, produkční zůstává', () => {
  const l = lockWithoutLocalPackages(JSON.stringify({
    lockfileVersion: 2,
    dependencies: {
      a: { version: '1.0.0', dependencies: { b: { version: '1.0.0' }, d: { version: '1.0.0', dev: true } } },
      vite: { version: '5.0.0', dev: true, dependencies: { esbuild: { version: '1', dev: true } } },
      typescript: { version: '5.2.0', dev: true },
      [PKG]: { version: '1.0.0', integrity: 'x' },
    },
  }), LOCAL);
  assert.deepEqual(Object.keys(l.dependencies).sort(), ['a', 'typescript']);
  assert.deepEqual(Object.keys(l.dependencies.a.dependencies), ['b']);
});

test('packageJsonForDeps: bez devDependencies (kromě toolchainu), BOM se ignoruje', () => {
  const p = packageJsonForDeps(`﻿${pkgJson()}`);
  assert.deepEqual(p.devDependencies, { typescript: '^5.2.0' });
  const noTs = packageJsonForDeps(JSON.stringify({ name: 'x', devDependencies: { vite: '1' } }));
  assert.equal('devDependencies' in noTs, false);
});
