// Ported from <upstream> scripts/release/__tests__/head-derivation-patch.test.mjs @ 8e2a265 (UPSTREAM.md); default branch `main`, allowlist passed by the caller.
// BRANA-RIZ-2A (#1823): odvozená hlava po RUČNÍM vyřešení konfliktu — přijatá jen se stejným patch-id `-U0` (samePrPatch).
// node --test, bez sítě; git je skutečný (dočasné repo, větve master a feat). Scénáře (a)–(g) ze zadání, mutace (h) popisuje REPORT PR.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { makeGit } from '#core/merge/conflict-resolve.mjs';
import { isAcceptedHead, derivationStep, samePrPatch } from '#core/merge/head-derivation.mjs';

const FP = 'deploy/fingerprints/default.json';
// The core allowlist is empty by default: the project rule (fingerprints = strategy master) is passed in, as a real project config would.
const ALLOW = [{ pattern: FP, strategy: 'master' }];
const BASE_REF = 'refs/heads/main';
const LIST = 'src/list.txt';
const OTHER = 'src/other.txt';
const BIN = 'assets/blob.bin';
const ID = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
const lines = (...l) => `${l.join('\n')}\n`;
const BASE = ['l1', 'l2', 'l3', 'l4', 'l5'];

/**
 * Repo: main s LIST (5 řádků), OTHER a otiskem; feat = X (PR změní l3 v LIST + `prFiles`); master pak změní l2 (sousední řádek → konflikt).
 * `resolve(files)` sloučí master do feat a konflikt vyřeší zapsáním `files` (ruční vyřešení, Dorovnání / session).
 */
function scenario({ prFiles = {}, masterFiles = {}, baseFiles = {} } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'head-derivation-patch-'));
  const git = makeGit(dir, ID);
  const write = (files) => {
    for (const [p, c] of Object.entries(files)) { mkdirSync(dirname(join(dir, p)), { recursive: true }); writeFileSync(join(dir, p), c); }
  };
  const commit = (files, msg) => { write(files); git(['add', '-A']); git(['commit', '-q', '-m', msg]); return git(['rev-parse', 'HEAD']).stdout.trim(); };
  git(['init', '-q', '-b', 'main']);
  git(['config', 'core.autocrlf', 'false']);
  commit({ [LIST]: lines(...BASE), [OTHER]: lines('o1', 'o2', 'o3', 'o4', 'o5', 'o6', 'o7', 'o8'), [FP]: lines('{', '"a": 1,', '"b": 1,', '"c": 1', '}'), ...baseFiles }, 'base');
  git(['checkout', '-q', '-b', 'feat']);
  const x = commit({ [LIST]: lines('l1', 'l2', 'l3-pr', 'l4', 'l5'), ...prFiles }, 'pr');
  git(['checkout', '-q', 'main']);
  commit({ [LIST]: lines('l1', 'l2-master', 'l3', 'l4', 'l5'), ...masterFiles }, 'main posunul sousední řádek');
  git(['checkout', '-q', 'feat']);
  return {
    git, x,
    resolve(files) {
      const mr = git(['merge', '-q', '--no-edit', 'main'], { allowFail: true });
      assert.equal(mr.code, 1, 'merge masteru má mít konflikt');
      write(files);
      git(['add', '-A']);
      git(['commit', '-q', '--no-edit']);
      return git(['rev-parse', 'HEAD']).stdout.trim();
    },
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}
const accept = (sc, head) => isAcceptedHead(sc.git, { head, reviewed: sc.x, base: BASE_REF, allowlist: ALLOW });
const BOTH = lines('l1', 'l2-master', 'l3-pr', 'l4', 'l5');

test('(a) master změní sousední řádek, konflikt vyřešen ponecháním obou stran → přijato (same-patch)', () => {
  const sc = scenario();
  try {
    const h = sc.resolve({ [LIST]: BOTH });
    assert.deepEqual(derivationStep(sc.git, h, { base: BASE_REF, allowlist: ALLOW }), { ok: true, parent: sc.x, via: 'same-patch' });
    assert.deepEqual(accept(sc, h), { ok: true, via: 'derived', steps: 1, samePatchSteps: 1 });
  } finally { sc.cleanup(); }
});

test('(b) vyřešení zahodí změnu masteru → odmítnuto', () => {
  const sc = scenario();
  try {
    const r = accept(sc, sc.resolve({ [LIST]: lines('l1', 'l2', 'l3-pr', 'l4', 'l5') }));
    assert.equal(r.ok, false);
    assert.match(r.reason, /src\/list\.txt/);
  } finally { sc.cleanup(); }
});

test('(c) vyřešení přidá do PR nový řádek → odmítnuto', () => {
  const sc = scenario();
  try {
    const r = accept(sc, sc.resolve({ [LIST]: lines('l1', 'l2-master', 'l3-pr', 'podstrčeno', 'l4', 'l5') }));
    assert.equal(r.ok, false);
    assert.match(r.reason, /ruční změna po review/);
  } finally { sc.cleanup(); }
});

test('(d) ruční změna v nekonfliktní cestě (stejné patch-id: přesunutý řádek PR) + konflikt jinde → odmítnuto', () => {
  // PR přidá `x` na konec OTHER; vyřešení ho přesune na začátek. patch-id čísla řádků ignoruje → patch je stejný,
  // odmítne to jen podmínka „všechny rozdílné cesty jsou konfliktní“ (mutace h1).
  const sc = scenario({ prFiles: { [OTHER]: lines('o1', 'o2', 'o3', 'o4', 'o5', 'o6', 'o7', 'o8', 'x') } });
  try {
    const h = sc.resolve({ [LIST]: BOTH, [OTHER]: lines('x', 'o1', 'o2', 'o3', 'o4', 'o5', 'o6', 'o7', 'o8') });
    const merged = sc.git(['rev-parse', `${h}^2`]).stdout.trim();
    assert.equal(samePrPatch(sc.git, { p: sc.x, m: merged, head: h }).ok, true, 'předpoklad testu: patch-id se shoduje');
    const r = accept(sc, h);
    assert.equal(r.ok, false);
    assert.match(r.reason, /src\/other\.txt/);
  } finally { sc.cleanup(); }
});

test('(e) binární soubor v konfliktu → odmítnuto (fail closed)', () => {
  const bin = (b) => Buffer.from([0, 1, 2, b, 0, 255]);
  const sc = scenario({ baseFiles: { [BIN]: bin(3) }, prFiles: { [BIN]: bin(4) }, masterFiles: { [BIN]: bin(5) } });
  try {
    const h = sc.resolve({ [LIST]: BOTH, [BIN]: bin(4) });
    const merged = sc.git(['rev-parse', `${h}^2`]).stdout.trim();
    assert.match(samePrPatch(sc.git, { p: sc.x, m: merged, head: h }).reason, /binární/);
    // merge-tree u binárního konfliktu nechá blob PR, takže strom se liší jen v LIST; odmítnutí dělá patch-id (binární = fail closed).
    const r = accept(sc, h);
    assert.equal(r.ok, false);
    assert.match(r.reason, /src\/list\.txt/);
  } finally { sc.cleanup(); }
});

test('(f) otisk (strategie master) s jiným blobem než M → odmítnuto i se stejným patch-id', () => {
  // PR změní "b", master "a" (sousední řádky → konflikt); vyřešení ponechá obojí → patch stejný, ale blob ≠ M.
  const sc = scenario({ prFiles: { [FP]: lines('{', '"a": 1,', '"b": 2,', '"c": 1', '}') }, masterFiles: { [FP]: lines('{', '"a": 2,', '"b": 1,', '"c": 1', '}') } });
  try {
    const h = sc.resolve({ [LIST]: BOTH, [FP]: lines('{', '"a": 2,', '"b": 2,', '"c": 1', '}') });
    const merged = sc.git(['rev-parse', `${h}^2`]).stdout.trim();
    assert.equal(samePrPatch(sc.git, { p: sc.x, m: merged, head: h }).ok, true, 'předpoklad testu: patch-id se shoduje');
    const r = accept(sc, h);
    assert.equal(r.ok, false);
    assert.match(r.reason, /verze z masteru se po review změnila/);
  } finally { sc.cleanup(); }
});

test('(g) čistý merge → dnešní výsledek beze změny (bez via, bez samePatchSteps)', () => {
  const sc = scenario();
  try {
    sc.git(['checkout', '-q', '-B', 'clean', sc.x]);
    sc.git(['checkout', '-q', 'main']);
    sc.git(['reset', '-q', '--hard', 'HEAD~1']);
    writeFileSync(join(sc.git(['rev-parse', '--show-toplevel']).stdout.trim(), 'far.txt'), 'f\n');
    sc.git(['add', '-A']);
    sc.git(['commit', '-q', '-m', 'master jinde']);
    sc.git(['checkout', '-q', 'clean']);
    sc.git(['merge', '-q', '--no-edit', 'main']);
    const h = sc.git(['rev-parse', 'HEAD']).stdout.trim();
    assert.deepEqual(derivationStep(sc.git, h, { base: BASE_REF, allowlist: ALLOW }), { ok: true, parent: sc.x });
    assert.deepEqual(accept(sc, h), { ok: true, via: 'derived', steps: 1 });
  } finally { sc.cleanup(); }
});

test('(i) vyřešení změní jen mezery v řádku PR (odsazení YAML, mezera v cestě) → odmítnuto', () => {
  const sc = scenario();
  try {
    const r = accept(sc, sc.resolve({ [LIST]: lines('l1', 'l2-master', '  l3-pr', 'l4', 'l5') }));
    assert.equal(r.ok, false);
    const sc2 = scenario();
    try {
      assert.equal(accept(sc2, sc2.resolve({ [LIST]: lines('l1', 'l2-master', 'l3 -pr', 'l4', 'l5') })).ok, false);
    } finally { sc2.cleanup(); }
  } finally { sc.cleanup(); }
});

test('samePrPatch: prázdný diff PR, neznámý commit → ok: false (fail closed)', () => {
  const sc = scenario();
  try {
    const m = sc.git(['rev-parse', 'main']).stdout.trim();
    assert.equal(samePrPatch(sc.git, { p: m, m, head: m }).ok, false, 'prázdný diff');
    assert.equal(samePrPatch(sc.git, { p: 'f'.repeat(40), m, head: m }).ok, false, 'neznámý commit');
  } finally { sc.cleanup(); }
});

// Port fix (review PR #61): without a project allowlist core cannot tell `strategy: 'master'` paths, so same-patch relief is off (fail closed).
test('port: bez předaného allowlistu se same-patch nepovolí (fail closed)', () => {
  const sc = scenario();
  try {
    const h = sc.resolve({ [LIST]: BOTH });
    assert.equal(derivationStep(sc.git, h, { base: BASE_REF }).ok, false);
    assert.equal(isAcceptedHead(sc.git, { head: h, reviewed: sc.x, base: BASE_REF }).ok, false);
  } finally { sc.cleanup(); }
});
