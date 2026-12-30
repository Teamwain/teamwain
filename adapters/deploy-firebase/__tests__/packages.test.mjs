// Fingerprint of local packages by file - node --test, synthetic repo in tmp.
// Synthetic on purpose: a test over the real package could be "fixed" by tidying it and stop proving that the fingerprint sees a change.

import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { packageImports, definingFiles, barelResidue } from '../lib/packages.mjs';
import { computeFingerprints, hashesOnly, lockWithoutLocalPackages, FINGERPRINT_FORMAT } from '../lib/fingerprint.mjs';
import { staleFormat } from '../lib/plan.mjs';

let root;
const w = (rel, text) => { mkdirSync(join(root, rel, '..'), { recursive: true }); writeFileSync(join(root, rel), text); };
const PKG = '@acme/shared-core';
const LOCAL = { [PKG]: 'packages/shared-core' };
const ep = () => ({ trigger: 'callable', region: ['europe-west1'] });
const lock = (integrity, fbVersion = '13.8.0') => JSON.stringify({
  name: 'x', lockfileVersion: 3,
  packages: {
    '': { dependencies: { [PKG]: 'file:vendor/acme-shared-core.tgz', 'firebase-admin': '^13.8.0' } },
    [`node_modules/${PKG}`]: { version: '1.0.0', resolved: 'file:vendor/acme-shared-core.tgz', integrity },
    'node_modules/firebase-admin': { version: fbVersion },
  },
});

function repo() {
  w('packages/shared-core/package.json', JSON.stringify({ name: PKG, peerDependencies: { 'firebase-admin': '^13.8.0' } }));
  w('packages/shared-core/tsconfig.json', '{}');
  w('packages/shared-core/src/index.ts', [
    '// barel jádra',
    "export * from './access/gate';",
    "export * from './config';",
  ].join('\n'));
  w('packages/shared-core/src/access/gate.ts', "import { LEVELS } from './levels';\nexport async function gate() { return LEVELS; }\n");
  w('packages/shared-core/src/access/levels.ts', 'export const LEVELS = { view: 1 };\n');
  w('packages/shared-core/src/config.ts', "export const FIREBASE_REGION = 'europe-west1';\n");
  w('backend/package.json', JSON.stringify({ name: 'f', dependencies: { [PKG]: 'file:vendor/acme-shared-core.tgz' } }));
  w('backend/package-lock.json', lock('sha512-AAA'));
  w('backend/src/fnGate.ts', `import { gate } from '${PKG}';\nexport const fnGate = gate;\n`);
  w('backend/src/fnCfg.ts', `import { FIREBASE_REGION } from '${PKG}';\nexport const fnCfg = FIREBASE_REGION;\n`);
  w('backend/src/fnNone.ts', 'export const fnNone = 1;\n');
  w('backend/src/index.ts', "export { fnGate } from './fnGate';\nexport { fnCfg } from './fnCfg';\nexport { fnNone } from './fnNone';\n");
}
const fps = () => hashesOnly(computeFingerprints({
  repoRoot: root, functionsDir: join(root, 'backend'),
  endpoints: { fnGate: ep(), fnCfg: ep(), fnNone: ep() }, codebase: 'default', localPackages: LOCAL,
}));
const changed = (a, b) => Object.keys(a).filter((n) => a[n] !== b[n]).sort();

beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'c5a-pkg-')); repo(); });
afterEach(() => rmSync(root, { recursive: true, force: true }));

test('packageImports: pojmenované, alias, type, * as, require, export from', () => {
  const t = [
    `import { gate, requireEmail as re, type GateActor } from '${PKG}';`,
    `import type { Level } from '${PKG}';`,
    `import * as core from '${PKG}';`,
    `const x = require('${PKG}');`,
    `export { MODULE_IDS } from '${PKG}';`,
    `import { deep } from '${PKG}/access/gate';`,
    `// import { commented } from '${PKG}';`,
  ].join('\n');
  assert.deepEqual(packageImports(t, [PKG]), [
    { pkg: PKG, sub: '', names: ['gate', 'requireEmail', 'GateActor'] },
    { pkg: PKG, sub: '', names: ['Level'] },
    { pkg: PKG, sub: '', names: null },
    { pkg: PKG, sub: 'access/gate', names: ['deep'] },
    { pkg: PKG, sub: '', names: ['MODULE_IDS'] },
    { pkg: PKG, sub: '', names: null },
  ]);
});

test('🔴 packageImports: předchozí import z JINÉHO balíčku se nepřisoudí jádru (chyceno měřením C5a)', () => {
  const t = [
    `import { onCall, HttpsError } from "firebase-functions/v2/https";`,
    `import { gate } from '${PKG}';`,
  ].join('\n');
  assert.deepEqual(packageImports(t, [PKG]), [{ pkg: PKG, sub: '', names: ['gate'] }]);
});

test('definingFiles: jméno přes export * vede na soubor, který ho definuje', () => {
  const src = join(root, 'packages/shared-core/src');
  const set = new Set(['index.ts', 'access/gate.ts', 'access/levels.ts', 'config.ts'].map((f) => join(src, f)));
  assert.deepEqual(definingFiles(join(src, 'index.ts'), 'gate', set), [join(src, 'access/gate.ts')]);
  assert.deepEqual(definingFiles(join(src, 'index.ts'), 'nic', set), []);
  assert.equal(barelResidue(join(src, 'index.ts')), '');
});

test('🔴 nový NEPOUŽÍVANÝ soubor jádra + řádek v barelu → otisk žádné funkce se nezmění', () => {
  const before = fps();
  w('packages/shared-core/src/flags/flags.ts', 'export const readFlag = () => false;\n');
  w('packages/shared-core/src/index.ts', readFileSync(join(root, 'packages/shared-core/src/index.ts'), 'utf8') + "\nexport * from './flags/flags';\n");
  assert.deepEqual(changed(before, fps()), []);
});

test('🔴 změna souboru jádra mění jen funkce, které ho (tranzitivně) importují', () => {
  const before = fps();
  w('packages/shared-core/src/access/levels.ts', 'export const LEVELS = { view: 1, edit: 2 };\n');
  assert.deepEqual(changed(before, fps()), ['fnGate']);
});

test('jméno, které barel nezná → konzervativně celé jádro (nikdy tiše beze změny)', () => {
  w('backend/src/fnNone.ts', `import { neexistuje } from '${PKG}';\nexport const fnNone = neexistuje;\n`);
  const before = fps();
  w('packages/shared-core/src/access/levels.ts', 'export const LEVELS = { view: 9 };\n');
  assert.deepEqual(changed(before, fps()), ['fnGate', 'fnNone']);
});

test('barel s vlastním kódem → ten kód je v uzávěře každé funkce, která jádro importuje', () => {
  w('packages/shared-core/src/index.ts', readFileSync(join(root, 'packages/shared-core/src/index.ts'), 'utf8') + '\nconsole.log(1);\n');
  const before = fps();
  w('packages/shared-core/src/index.ts', readFileSync(join(root, 'packages/shared-core/src/index.ts'), 'utf8').replace('console.log(1)', 'console.log(2)'));
  assert.deepEqual(changed(before, fps()), ['fnCfg', 'fnGate']);
});

test('lockfile: integrity tarballu jádra otisk NEMĚNÍ, jiná závislost ANO', () => {
  const before = fps();
  w('backend/package-lock.json', lock('sha512-BBB'));
  assert.deepEqual(changed(before, fps()), []);
  w('backend/package-lock.json', lock('sha512-BBB', '13.9.0'));
  assert.deepEqual(changed(before, fps()), ['fnCfg', 'fnGate', 'fnNone']);
  assert.equal(lockWithoutLocalPackages(lock('x'), LOCAL).packages[`node_modules/${PKG}`], undefined);
});

test('peerDependencies jádra jsou v otisku (verze firebase-admin, na které jádro běží)', () => {
  const before = fps();
  w('packages/shared-core/package.json', JSON.stringify({ name: PKG, peerDependencies: { 'firebase-admin': '^14.0.0' } }));
  assert.deepEqual(changed(before, fps()), ['fnCfg', 'fnGate', 'fnNone']);
});

test('plan: otisk jiného formátu se nesrovnává (formát 1 = bez pole format)', () => {
  const list = [{ file: 'a.json', data: { functions: {} } }, { file: 'b.json', data: { format: FINGERPRINT_FORMAT, functions: {} } }];
  assert.deepEqual(staleFormat(list).map((b) => b.file), ['a.json']);
});
