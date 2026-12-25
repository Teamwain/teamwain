// Parity with upstream release/__tests__/head-derivation.test.mjs: derived PR head (base merged into the reviewed SHA) and
// "stale base" check — real git in temp dirs, GitHub is a fake client (masterDriftAllowed only). Project rules via `allowlist`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COMPARE_FILES_CAP, MAX_DERIVATION_STEPS, derivationStep, isAcceptedHead, masterDriftAllowed, mergeTreeMatches, pathsOutsideAllowlist } from '#core/merge/head-derivation.mjs';
import { ALLOW, BASE, CODE, FP, GEN, REF, ZAP, headScenario } from './parity-helpers.mjs';

const accept = (sc, head, reviewed = sc.x, extra = {}) => isAcceptedHead(sc.git, { head, reviewed, base: sc.base, allowlist: ALLOW, ...extra });

test('hlava == zrevidované SHA → přijato bez odvozování', () => {
  const sc = headScenario();
  try {
    assert.deepEqual(accept(sc, sc.x), { ok: true, via: 'reviewed', steps: 0 });
  } finally { sc.cleanup(); }
});

test('push po štítku (obyčejný commit navíc) → odmítnuto', () => {
  const sc = headScenario();
  try {
    const y = sc.commit({ 'src/feature.ts': 'export const f = 2;\n' }, 'after review');
    const r = accept(sc, y);
    assert.equal(r.ok, false);
    assert.match(r.reason, /není merge commit/);
  } finally { sc.cleanup(); }
});

test('merge masteru do X se stejným stromem jako čisté sloučení → přijato (Dorovnání / update-branch kapitána)', () => {
  const sc = headScenario();
  try {
    const h = sc.step();
    assert.deepEqual(accept(sc, h), { ok: true, via: 'derived', steps: 1 });
  } finally { sc.cleanup(); }
});

test('merge masteru s ruční změnou kódu navíc → odmítnuto a důvod jmenuje soubor', () => {
  const sc = headScenario();
  try {
    sc.onMaster({ 'other.md': 'm\n' });
    sc.git(['checkout', '-q', 'feat']);
    sc.git(['merge', '-q', '--no-commit', '--no-ff', sc.base]);
    const h = sc.commit({ 'src/evil.ts': 'export const evil = 1;\n' }, 'merge + manual change');
    const r = accept(sc, h);
    assert.equal(r.ok, false);
    assert.match(r.reason, /evil\.ts/);
    assert.match(r.reason, /ruční změna po review/);
  } finally { sc.cleanup(); }
});

test('merge, který se od čistého sloučení liší JEN v cestě z allowlistu (konflikt v otiscích vyřešen verzí z masteru) → přijato', () => {
  const sc = headScenario();
  try {
    sc.git(['checkout', '-q', 'feat']);
    const x2 = sc.commit({ [FP]: '{"c":"pr"}\n' }, 'pr changed fingerprint');
    sc.onMaster({ [FP]: '{"c":"master"}\n' });
    sc.git(['checkout', '-q', 'feat']);
    assert.equal(sc.git(['merge', '-q', '--no-edit', sc.base], { allowFail: true }).code, 1, 'conflict in fingerprints');
    sc.git(['checkout', '--theirs', '--', FP]);
    sc.git(['add', '-A']);
    sc.git(['commit', '-q', '--no-edit']);
    const h = sc.git(['rev-parse', 'HEAD']).stdout.trim();
    assert.equal(accept(sc, h, x2).ok, true);
  } finally { sc.cleanup(); }
});

test('konflikt v KÓDU vyřešený ručně → odmítnuto (i když se kapitánova allowlist týká jiných cest)', () => {
  const sc = headScenario();
  try {
    sc.git(['checkout', '-q', 'feat']);
    const x2 = sc.commit({ [CODE]: 'export const a = 2;\n' }, 'pr changed a.ts');
    sc.onMaster({ [CODE]: 'export const a = 3;\n' });
    sc.git(['checkout', '-q', 'feat']);
    sc.git(['merge', '-q', '--no-edit', sc.base], { allowFail: true });
    const h = sc.commit({ [CODE]: 'export const a = 4;\n' }, 'manual conflict resolution');
    const r = accept(sc, h, x2);
    assert.equal(r.ok, false);
    assert.match(r.reason, /src\/a\.ts/);
  } finally { sc.cleanup(); }
});

test(`řetěz merge masteru: ${MAX_DERIVATION_STEPS} kroků od X přijato, ${MAX_DERIVATION_STEPS + 1} odmítnuto (hloubka)`, () => {
  const sc = headScenario();
  try {
    let h = sc.x;
    for (let i = 1; i <= MAX_DERIVATION_STEPS; i += 1) h = sc.step();
    assert.deepEqual(accept(sc, h), { ok: true, via: 'derived', steps: MAX_DERIVATION_STEPS });
    h = sc.step();
    const r = accept(sc, h);
    assert.equal(r.ok, false);
    assert.match(r.reason, /dál než 5 kroků/);
  } finally { sc.cleanup(); }
});

test('merge jiné větve než masteru, octopus merge a neznámý commit → odmítnuto', () => {
  const sc = headScenario();
  try {
    sc.git(['checkout', '-q', '-b', 'other', sc.base]);
    sc.commit({ 'other-branch.md': 'o\n' }, 'foreign branch');
    sc.git(['checkout', '-q', 'feat']);
    sc.git(['merge', '-q', '--no-edit', 'other']);
    const h = sc.git(['rev-parse', 'HEAD']).stdout.trim();
    assert.match(accept(sc, h).reason, /není master/);

    sc.git(['checkout', '-q', '-b', 'octo', sc.x]);
    sc.onMaster({ 'o1.md': '1\n' });
    sc.git(['checkout', '-q', 'octo']);
    sc.git(['merge', '-q', '--no-edit', sc.base, 'other']);
    const o = sc.git(['rev-parse', 'HEAD']).stdout.trim();
    assert.match(accept(sc, o).reason, /není merge commit se dvěma rodiči/);

    assert.match(accept(sc, 'f'.repeat(40)).reason, /nejde přečíst/);
    assert.match(accept(sc, 'nesha').reason, /neplatné SHA/);
  } finally { sc.cleanup(); }
});

test('derivationStep vrací rodiče P, na kterém se řetěz dál ověřuje', () => {
  const sc = headScenario();
  try {
    const h = sc.step();
    const r = derivationStep(sc.git, h, { base: sc.base });
    assert.deepEqual(r, { ok: true, parent: sc.x });
  } finally { sc.cleanup(); }
});

// ── Allowlist in the derived head by path strategy ──────────────────────────────────────────────────────────────────

test('bod 4: otisky (strategie master) — ruční změna BEZ konfliktu → odmítnuto; konflikt vyřešený verzí PR (ne masteru) → odmítnuto', () => {
  const sc = headScenario();
  try {
    sc.onMaster({ 'other.md': 'm\n' });
    sc.git(['checkout', '-q', 'feat']);
    sc.git(['merge', '-q', '--no-commit', '--no-ff', sc.base]);
    const manual = sc.commit({ [FP]: '{"c":"manual"}\n' }, 'merge + manual fingerprint');
    const r = accept(sc, manual);
    assert.equal(r.ok, false);
    assert.match(r.reason, /dist\/fingerprints\/default\.json \(verze z masteru se po review změnila\)/);

    sc.git(['checkout', '-q', '-B', 'feat2', sc.x]);
    const x2 = sc.commit({ [FP]: '{"c":"pr"}\n' }, 'pr changed fingerprint');
    sc.onMaster({ [FP]: '{"c":"master"}\n' });
    sc.git(['checkout', '-q', 'feat2']);
    assert.equal(sc.git(['merge', '-q', '--no-edit', sc.base], { allowFail: true }).code, 1);
    sc.git(['checkout', '--ours', '--', FP]);
    sc.git(['add', '-A']);
    sc.git(['commit', '-q', '--no-edit']);
    const ours = sc.git(['rev-parse', 'HEAD']).stdout.trim();
    const r2 = accept(sc, ours, x2);
    assert.equal(r2.ok, false, 'PR fingerprint overrode the base one');
    assert.match(r2.reason, /verze z masteru se po review změnila/);
  } finally { sc.cleanup(); }
});

test('bod 4: pk_docs (strategie generated) — jen cesty, které merge-tree hlásí jako konfliktní; neměnná cesta musí sedět přesně', () => {
  const sc = headScenario();
  try {
    // conflict in the generated doc resolved by hand -> accepted (path is conflicted)
    sc.git(['checkout', '-q', 'feat']);
    const x2 = sc.commit({ [REF]: 'pr version\n' }, 'pr changed ref.md');
    sc.onMaster({ [REF]: 'master version\n' });
    sc.git(['checkout', '-q', 'feat']);
    assert.equal(sc.git(['merge', '-q', '--no-edit', sc.base], { allowFail: true }).code, 1);
    sc.commit({ [REF]: 'resolved\n' }, 'manual conflict resolution in generated docs');
    const resolved = sc.git(['rev-parse', 'HEAD']).stdout.trim();
    assert.equal(accept(sc, resolved, x2).ok, true);

    // another generated file WITHOUT conflict changed by hand in the merge -> rejected
    sc.git(['checkout', '-q', '-B', 'feat3', sc.x]);
    sc.onMaster({ 'other3.md': 'm\n' });
    sc.git(['checkout', '-q', 'feat3']);
    sc.git(['merge', '-q', '--no-commit', '--no-ff', sc.base]);
    const manual = sc.commit({ [`${GEN}/novy.md`]: 'smuggled text\n' }, 'merge + manual generated doc');
    const r = accept(sc, manual, sc.x);
    assert.equal(r.ok, false);
    assert.match(r.reason, /gen_docs\/novy\.md \(bez konfliktu s masterem, ruční změna\)/);
  } finally { sc.cleanup(); }
});

test('N1: mergeTreeMatches — čisté sloučení → ok; STEJNÍ rodiče a cizí strom → neshoda; konflikt → neshoda', () => {
  const sc = headScenario();
  try {
    const m = sc.onMaster({ 'other.md': 'm\n' });
    sc.git(['checkout', '-q', 'feat']);
    sc.git(['merge', '-q', '--no-edit', sc.base]);
    const merge = sc.git(['rev-parse', 'HEAD']).stdout.trim();
    assert.deepEqual(mergeTreeMatches(sc.git, { v: sc.x, m, e: merge }), { ok: true });

    // commit with the SAME parents [x, m] but a tree with an extra file (evil.ts)
    const tree = sc.git(['rev-parse', `${merge}^{tree}`]).stdout.trim();
    const blob = sc.git(['hash-object', '-w', '--stdin'], { input: 'export const evil = 1;\n' }).stdout.trim();
    const evilTree = sc.git(['mktree'], { input: `${sc.git(['ls-tree', tree]).stdout}100644 blob ${blob}\tevil.ts\n` }).stdout.trim();
    const evil = sc.git(['commit-tree', evilTree, '-p', sc.x, '-p', m, '-m', 'forged merge']).stdout.trim();
    const r = mergeTreeMatches(sc.git, { v: sc.x, m, e: evil });
    assert.equal(r.ok, false);
    assert.match(r.reason, /není strom čistého sloučení \(liší se evil\.ts\)/);

    // conflict in the clean merge (code 1) = mismatch
    sc.git(['checkout', '-q', '-B', 'feat9', sc.x]);
    const x2 = sc.commit({ [CODE]: 'export const a = 2;\n' }, 'pr');
    const m2 = sc.onMaster({ [CODE]: 'export const a = 3;\n' });
    const c = mergeTreeMatches(sc.git, { v: x2, m: m2, e: merge });
    assert.equal(c.ok, false);
    assert.match(c.reason, /má konflikt/);
  } finally { sc.cleanup(); }
});

// ── Stale base: base moved only by regenerated docs -> workflow approval stays valid ────────────────────────────────

const cmpClient = (files) => ({ async call(method, path) { assert.equal(method, 'GET'); assert.match(path, new RegExp(`^/compare/[0-9a-f]{40}\\.\\.\\.${BASE}$`)); return { files }; } });
const SHA = 'a'.repeat(40);

test('allowlist cest: otisky, zapojení, pk_docs/*.md, docs/architecture → ano; kód a workflow → ne', () => {
  assert.deepEqual(pathsOutsideAllowlist([FP, ZAP, `${GEN}/a/b.md`, `docs/architecture/${GEN}.md`], ALLOW), []);
  assert.deepEqual(pathsOutsideAllowlist([FP, 'src/index.ts', '.github/workflows/ci.yml'], ALLOW), ['src/index.ts', '.github/workflows/ci.yml']);
});

test('masterDriftAllowed: jen allowlist (i přejmenování) → ok; kód, workflow nebo zkrácený výpis → ne', async () => {
  const d = (files) => masterDriftAllowed(cmpClient(files), BASE, SHA, ALLOW);
  assert.deepEqual(await d([{ filename: `${GEN}/x.md` }, { filename: FP }]), { ok: true });
  assert.deepEqual(await d([]), { ok: true }, 'base unchanged net');
  const code = await d([{ filename: `${GEN}/x.md` }, { filename: 'tools/captain.mjs' }]);
  assert.equal(code.ok, false);
  assert.match(code.reason, /tools\/captain\.mjs/);
  const renamed = await d([{ filename: `${GEN}/new.md`, previous_filename: 'src/old.ts' }]);
  assert.equal(renamed.ok, false, 'a rename from code into docs is still a code change');
  const capped = await d(Array.from({ length: COMPARE_FILES_CAP }, (_, i) => ({ filename: `${GEN}/f${i}.md` })));
  assert.equal(capped.ok, false);
});
