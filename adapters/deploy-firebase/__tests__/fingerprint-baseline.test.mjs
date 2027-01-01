// Ported from <upstream> scripts/deploy/__tests__/fingerprint-baseline.test.mjs @ 9e9928a761237dd9cd9611c59687ae68c0bf097c (UPSTREAM.md)
// Srovnání evidence otisků (FP-1) — node --test, na syntetice (čisté funkce + dočasné git repo).
//
// Syntetika schválně: test nad skutečnou evidencí by šel „opravit“ novým zápisem otisků
// a přestal by dokazovat, že nejistota končí v needs-deploy (záludnost 24).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  STATE, anchorsFromHistory, bareImports, classifyFunction, depsImpact, groupNeedsDeploy, hubFiles, packageNameOf, summarize,
} from '../lib/baseline.mjs';
import { makeGit } from '../git/baseline-git.mjs';
import { cleanGitEnv } from '#core/findings/lib/clean-git-env.mjs';

// ── anchorsFromHistory ─────────────────────────────────────────────────────────

test('anchor = poslední zápis, který hash funkce ZMĚNIL (pole commit souboru po --only nic neříká)', () => {
  const a = anchorsFromHistory([
    { gitCommit: 'g1', data: { commit: 'r1', functions: { f: 'h1', g: 'h1' } } },
    { gitCommit: 'g2', data: { commit: 'r2', functions: { f: 'h2', g: 'h1' } } },   // --only f
    { gitCommit: 'g3', data: { commit: 'r3', functions: { f: 'h2', g: 'h1' } } },   // --only f, hash stejný
  ]);
  assert.deepEqual(a.f, { hash: 'h2', recCommit: 'r2', gitCommit: 'g2' });
  assert.deepEqual(a.g, { hash: 'h1', recCommit: 'r1', gitCommit: 'g1' });
});

test('anchor: funkce odstraněná ze souboru anchor nemá, znovu přidaná začíná nový', () => {
  const a = anchorsFromHistory([
    { gitCommit: 'g1', data: { commit: 'r1', functions: { f: 'h1' } } },
    { gitCommit: 'g2', data: { commit: 'r2', functions: {} } },
    { gitCommit: 'g3', data: { commit: 'r3', functions: { f: 'h1' } } },
  ]);
  assert.equal(a.f.recCommit, 'r3');
});

// ── specifikátory a balíčky ────────────────────────────────────────────────────

test('packageNameOf: scoped, subpath, builtin a relativní', () => {
  assert.equal(packageNameOf('entities'), 'entities');
  assert.equal(packageNameOf('entities/lib/decode'), 'entities');
  assert.equal(packageNameOf('@google-cloud/firestore/build/x'), '@google-cloud/firestore');
  assert.equal(packageNameOf('node:fs'), null);
  assert.equal(packageNameOf('fs'), null);
  assert.equal(packageNameOf('./x'), null);
});

test('bareImports: import, export from, dynamic import, require; lokální jádro se nepočítá', () => {
  const text = [
    "import { decode } from 'entities';",
    "import type { X } from '@scope/pkg/sub';",
    "export { y } from 'lodash';",
    "const z = await import('zod');",
    "const r = require('dotenv');",
    "import { gate } from '@acme/shared-core';",
    "import fs from 'node:fs';",
    "import { u } from './util';",
  ].join('\n');
  assert.deepEqual([...bareImports(text, ['@acme/shared-core'])].sort(), ['@scope/pkg', 'dotenv', 'entities', 'lodash', 'zod']);
});

// ── depsImpact ─────────────────────────────────────────────────────────────────

const lock = (extra = {}) => ({
  lockfileVersion: 3,
  packages: {
    '': { dependencies: { a: '1' } },
    'node_modules/a': { version: '1.0.0', dependencies: { b: '1' } },
    'node_modules/b': { version: '1.0.0' },
    'node_modules/@acme/shared-core': { version: '1.0.0', integrity: 'sha512-X' },
    ...extra,
  },
});
const base = { pkgBefore: { name: 'x', dependencies: { a: '1' } }, pkgAfter: { name: 'x', dependencies: { a: '1' } },
  lockBefore: lock(), lockAfter: lock(), tsconfigBefore: '{}', tsconfigAfter: '{}', coreBefore: { dependencies: {} }, coreAfter: { dependencies: {} }, localPackages: ['@acme/shared-core'] };

test('depsImpact: nová závislost = změněná jen ona; integrity lokálního jádra se ignoruje', () => {
  const r = depsImpact({ ...base,
    pkgAfter: { name: 'x', dependencies: { a: '1', entities: '6.0.1' } },
    lockAfter: lock({ 'node_modules/entities': { version: '6.0.1' }, 'node_modules/@acme/shared-core': { version: '1.0.0', integrity: 'sha512-JINÉ' } }) });
  assert.equal(r.ok, true);
  assert.deepEqual([...r.changed], ['entities']);
  assert.deepEqual([...r.affected], ['entities']);
});

test('depsImpact: změna balíčku zasáhne i ty, kdo na něm závisí (tranzitivně)', () => {
  const r = depsImpact({ ...base, lockAfter: lock({ 'node_modules/b': { version: '2.0.0' } }) });
  assert.equal(r.ok, true);
  assert.deepEqual([...r.affected].sort(), ['a', 'b']);
});

test('depsImpact: nová hnízděná kopie zasáhne jméno, ne okolí', () => {
  const r = depsImpact({ ...base, lockAfter: lock({ 'node_modules/a/node_modules/c': { version: '1.0.0' } }) });
  assert.deepEqual([...r.changed], ['c']);
});

test('depsImpact: cokoli mimo dependencies/devDependencies/lock → ok:false (konzervativně)', () => {
  assert.equal(depsImpact({ ...base, pkgAfter: { name: 'x', dependencies: { a: '1' }, engines: { node: '22' } } }).ok, false);
  assert.equal(depsImpact({ ...base, tsconfigAfter: '{"x":1}' }).ok, false);
  assert.equal(depsImpact({ ...base, coreAfter: { dependencies: { q: '1' } } }).ok, false);
  assert.equal(depsImpact({ ...base, lockAfter: { ...lock(), lockfileVersion: 2 } }).ok, false);
});

// ── classifyFunction ───────────────────────────────────────────────────────────

const parts = (over = {}) => ({ code: 'c', deps: 'd', extra: null, config: 'k', codebase: 'default', ...over });
const input = (over = {}) => ({
  name: 'f', anchor: { hash: 'S', recCommit: 'abcdef123456' }, anchorFound: true,
  atAnchor: { hash: 'S', parts: parts() }, head: { hash: 'H', parts: parts({ deps: 'd2' }) },
  changedFiles: [], deps: depsImpact({ ...base, pkgAfter: { name: 'x', dependencies: { a: '1', entities: '6' } }, lockAfter: lock({ 'node_modules/entities': { version: '6' } }) }),
  imports: new Set(['firebase-admin']), ...over,
});

test('safe: jen deps, změněný balíček funkce neimportuje', () => {
  const r = classifyFunction(input());
  assert.equal(r.state, STATE.safe);
  assert.match(r.reason, /entities/);
});

test('needs-deploy: funkce změněný balíček importuje', () => {
  const r = classifyFunction(input({ imports: new Set(['entities']) }));
  assert.equal(r.state, STATE.needs);
  assert.match(r.reason, /entities/);
});

test('needs-deploy: změněný kód v uzávěře (se jmény souborů a bez nich v `files` u jiných příčin)', () => {
  const r = classifyFunction(input({ head: { hash: 'H', parts: parts({ code: 'c2' }) }, changedFiles: ['a.ts', 'b.ts'] }));
  assert.equal(r.state, STATE.needs);
  assert.match(r.reason, /a\.ts, b\.ts/);
  assert.deepEqual(r.files, ['a.ts', 'b.ts']);
});

test('needs-deploy: změněné extra nebo codebase', () => {
  assert.equal(classifyFunction(input({ head: { hash: 'H', parts: parts({ extra: 'e' }) } })).state, STATE.needs);
  assert.equal(classifyFunction(input({ head: { hash: 'H', parts: parts({ codebase: 'mail' }) } })).state, STATE.needs);
});

test('NEJISTOTA → needs-deploy, nikdy safe: uložený otisk se na záznamovém commitu nereprodukuje', () => {
  const r = classifyFunction(input({ atAnchor: { hash: 'JINÝ', parts: parts() } }));
  assert.equal(r.state, STATE.needs);
  assert.match(r.reason, /nereprodukuje/);
});

test('NEJISTOTA → needs-deploy: funkce na záznamovém commitu neexistovala', () => {
  assert.equal(classifyFunction(input({ atAnchor: undefined })).state, STATE.needs);
});

test('NEJISTOTA → needs-deploy: rozbor závislostí nejde udělat (deps ok:false) nebo chybí', () => {
  assert.equal(classifyFunction(input({ deps: { ok: false, reason: 'tsconfig.json se liší' } })).state, STATE.needs);
  assert.equal(classifyFunction(input({ deps: null })).state, STATE.needs);
});

test('unknown: bez zápisu v historii nebo bez záznamového commitu', () => {
  assert.equal(classifyFunction(input({ anchor: undefined })).state, STATE.unknown);
  assert.equal(classifyFunction(input({ anchorFound: false })).state, STATE.unknown);
  assert.equal(classifyFunction(input({ anchor: { hash: 'S', recCommit: null } })).state, STATE.unknown);
});

test('unknown (ne safe): části otisku sedí, hash ne — nekonzistence nástrojů', () => {
  const r = classifyFunction(input({ head: { hash: 'H', parts: parts() } }));
  assert.equal(r.state, STATE.unknown);
});

// ── souhrny ────────────────────────────────────────────────────────────────────

test('summarize, groupNeedsDeploy (po codebase/třídě) a hubFiles (sestupně)', () => {
  const rows = [
    { name: 'a', codebase: 'default', class: 'normal', state: STATE.needs, files: ['x.ts', 'y.ts'] },
    { name: 'b', codebase: 'default', class: 'critical', state: STATE.needs, files: ['x.ts'] },
    { name: 'c', codebase: 'mail', class: 'normal', state: STATE.safe },
    { name: 'd', codebase: 'mail', class: 'normal', state: STATE.unknown },
  ];
  assert.deepEqual(summarize(rows), { 'baseline-safe': 1, 'baseline-safe-symbol': 0, 'needs-deploy': 2, unknown: 1 });
  assert.deepEqual(groupNeedsDeploy(rows), { 'default/normal': ['a'], 'default/critical': ['b'] });
  assert.deepEqual(hubFiles(rows), [['x.ts', 2], ['y.ts', 1]]);
});

// ── git (dočasné repo) ─────────────────────────────────────────────────────────

function tmpRepo() {
  const dir = mkdtempSync(join(tmpdir(), 'fp1-git-'));
  const g = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8', env: cleanGitEnv() }).trim();
  g('init', '-q', '-b', 'main');
  g('config', 'user.email', 't@t.t'); g('config', 'user.name', 't'); g('config', 'commit.gpgsign', 'false');
  const commit = (msg) => { g('add', '-A'); g('commit', '-q', '-m', msg); return g('rev-parse', 'HEAD'); };
  return { dir, g, commit };
}

test('git: historie zápisů, existence commitu, změněné soubory, worktree se uklidí', () => {
  const { dir, g, commit } = tmpRepo();
  try {
    mkdirSync(join(dir, 'deploy'));
    writeFileSync(join(dir, 'deploy', 'fp.json'), JSON.stringify({ commit: 'r1', functions: { f: 'h1' } }));
    writeFileSync(join(dir, 'a.txt'), '1');
    const c1 = commit('one');
    writeFileSync(join(dir, 'deploy', 'fp.json'), JSON.stringify({ commit: 'r2', functions: { f: 'h2' } }));
    writeFileSync(join(dir, 'a.txt'), '2');
    commit('two');

    const git = makeGit(dir);
    assert.equal(git.isShallow(), false);
    assert.equal(git.commitExists(c1), true);
    assert.equal(git.commitExists('0'.repeat(40)), false);
    assert.equal(git.commitExists(null), false);
    assert.deepEqual(git.readHistory('deploy/fp.json').map((h) => h.data.commit), ['r1', 'r2']);
    assert.deepEqual([...git.changedNames(c1)].sort(), ['a.txt', 'deploy/fp.json']);
    assert.equal(git.showText(c1, 'neexistuje.txt'), null);
    assert.equal(git.dirty(['a.txt']), '');
    writeFileSync(join(dir, 'a.txt'), 'špinavé');
    assert.match(git.dirty(['a.txt']), /a\.txt/);

    let seen;
    const out = git.withWorktree(c1, (wt) => { seen = wt; return existsSync(join(wt, 'a.txt')); });
    assert.equal(out, true);
    assert.equal(existsSync(seen), false);
    assert.equal(g('worktree', 'list').split('\n').length, 1);
    assert.throws(() => git.withWorktree(c1, () => { throw new Error('boom'); }), /boom/);
    assert.equal(g('worktree', 'list').split('\n').length, 1);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
