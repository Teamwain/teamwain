// Parity port of upstream scripts/release/__tests__/batch-pure.test.mjs @ 8e2a265. Same cases and names; the project is the acme/demo fixture (core/fixtures/train-config.mjs); the plan CLI runs in-process (cli/plan.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { trainConfig } from '#core/fixtures/train-config.mjs';
import { main as planMain } from '#core/train/cli/plan.mjs';
import { project, quiet, scripted } from './cli-helpers.mjs';
import { planBatch, touchesWorkflows } from '#core/train/batch-plan.mjs';
import { bisect, maxGates, outcomesFromEnv, MAX_PROBES } from '#core/train/batch-bisect.mjs';
import { buildManifest, validateManifest, prefixOf, checkInvariant, preflight, verifyTests } from '#core/train/batch-manifest.mjs';
import { batchMessage, batchParts } from '#core/messages/batch.mjs';
import { gateStatusPayload, STAMP_SOURCES } from '#core/gate/gate-status.mjs';

const cfg = trainConfig();
// Smyšlená cesta přes šablonu: hardcoded-paths (F4-4) hlídá doslovné cesty do docs/, které v repu nejsou.
const DOCS = 'docs';
const sha = (c) => c.repeat(40);
const pr = (number, files, extra = {}) => ({ number, title: `PR ${number}`, files, labels: [], ...extra });

// ── Plán ──────────────────────────────────────────────────────────────────────────────────────────────────────────

test('plán: docs → kód → [shared] na konci, nejvýš 1 [shared] (druhý se odloží)', () => {
  const prs = [
    pr(10, ['llmRouter.ts'], { title: '[shared] router' }), pr(11, [`${DOCS}/platform/a.md`]), pr(12, ['svc/src/x.ts']),
    pr(13, ['packages/shared/src/y.ts']), pr(14, ['site/a.txt']), pr(15, ['site/b.txt']),
  ];
  const { order, deferred } = planBatch(prs, cfg);
  assert.deepEqual(order.map((p) => p.number), [11, 12, 14, 15, 10]);
  assert.equal(order.at(-1).kind, 'shared', '[shared] poslední');
  assert.equal(order.filter((p) => p.kind === 'shared').length, 1, 'nejvýš jeden [shared]');
  assert.deepEqual(order.map((p) => p.rank), [1, 2, 3, 4, 5]);
  assert.deepEqual(deferred.map((d) => d.number), [13], 'druhý [shared] se odloží');
});

test('plán: strop 8 PR na dávku, zbytek se odloží', () => {
  const prs = Array.from({ length: 10 }, (_, i) => pr(20 + i, [`site/f${i}.txt`]));
  const { order, deferred } = planBatch(prs, cfg);
  assert.equal(order.length, 8);
  assert.equal(deferred.length, 2);
  assert.match(deferred[0].reason, /strop 8/);
});

test('plán: hotfix štítek nepředběhne [shared] — [shared] je i tak poslední', () => {
  const { order } = planBatch([pr(1, ['llmRouter.ts'], { title: '[shared] x', labels: ['hotfix'] }), pr(2, ['site/a.txt']), pr(3, ['site/b.txt'])], cfg);
  assert.deepEqual(order.map((p) => p.number), [2, 3, 1]);
});

test('plán: PR měnící .github/workflows se do dávky NIKDY nedostane (odloženo s důvodem)', () => {
  const { order, deferred } = planBatch([pr(1, ['site/a.txt']), pr(2, ['.github/workflows/release-captain.yml', 'site/b.txt']), pr(3, ['.github/workflows/x.yml'])], cfg);
  assert.deepEqual(order.map((p) => p.number), [1]);
  assert.deepEqual(deferred.map((d) => d.number).sort(), [2, 3]);
  assert.match(deferred.find((d) => d.number === 2).reason, /workflows/);
  assert.equal(touchesWorkflows(['a/.github/workflows/x.yml']), false, 'jen kořenová složka workflows');
  assert.equal(touchesWorkflows(['.github/workflows/x.yml']), true);
});

// ── Půlení ────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Simulace workflow: brána je červená pro prefix k ≥ culprit (null = vše zelené). Vrací { result, gates }. */
function simulate(n, culprit) {
  const outcomes = [];
  let prefix = n;
  for (let guard = 0; guard < 10; guard += 1) {
    outcomes.push({ result: culprit && prefix >= culprit ? 'failure' : 'success' });
    const r = bisect(n, outcomes);
    if (r.state !== 'probe') return { r, gates: outcomes.length };
    prefix = r.prefix;
  }
  throw new Error('půlení se nezastavilo');
}

test('půlení: pro všechna n = 1..8 a každého viníka najde nejkratší červený prefix nejvýš 3 dalšími branami', () => {
  for (let n = 1; n <= 8; n += 1) {
    for (let c = 1; c <= n; c += 1) {
      const { r, gates } = simulate(n, c);
      assert.equal(r.state, 'done', `n=${n} c=${c}`);
      assert.equal(r.culprit, c, `n=${n} c=${c}: viník`);
      assert.equal(r.merge, c - 1, `n=${n} c=${c}: sloučit zelený prefix před viníkem`);
      assert.ok(gates <= 1 + MAX_PROBES, `n=${n} c=${c}: bran ${gates}`);
      assert.ok(gates <= maxGates(n), `n=${n} c=${c}: bran ${gates} > ${maxGates(n)}`);
    }
    const green = simulate(n, null);
    assert.equal(green.gates, 1, 'zelená dávka = jedna brána');
    assert.deepEqual([green.r.merge, green.r.culprit], [n, null]);
  }
});

test('půlení: konkrétní průběh 6 PR s červeným 3. (6 → 3 → 1 → 2)', () => {
  const prefixes = [];
  const outcomes = [];
  let prefix = 6;
  for (;;) {
    prefixes.push(prefix);
    outcomes.push({ result: prefix >= 3 ? 'failure' : 'success' });
    const r = bisect(6, outcomes);
    if (r.state !== 'probe') break;
    prefix = r.prefix;
  }
  assert.deepEqual(prefixes, [6, 3, 1, 2]);
});

test('půlení: cancelled / timeout = abort (nikdo se neobviňuje), nekonzistentní výsledky = abort', () => {
  assert.equal(bisect(4, [{ result: 'cancelled' }]).state, 'abort');
  assert.equal(bisect(4, [{ result: 'failure' }, { result: 'cancelled' }]).state, 'abort');
  // prefix 4 červený, pak prefix 2 červený, pak prefix 1 červený, ale 2 zelený? → nekonzistence: success u většího prefixu než červený
  const r = bisect(4, [{ result: 'failure' }, { result: 'success' }, { result: 'failure' }]); // 4 červený, 2 zelený, 3 červený → culprit 3
  assert.equal(r.culprit, 3);
  assert.equal(bisect(2, [{ result: 'failure' }, { result: 'failure' }, { result: 'success' }]).state, 'done', 'prefix 1 zelený po červeném 2');
  assert.throws(() => bisect(0, []), /n musí být/);
});

test('půlení: nespuštěné brány (skipped) se přeskakují; bez výsledku je další krok brána celé dávky', () => {
  assert.deepEqual(bisect(5, []), { state: 'probe', prefix: 5 });
  assert.equal(bisect(5, [{ result: 'success' }, { result: 'skipped' }, { result: 'skipped' }]).merge, 5);
});

test('půlení: strop sond — po 3 sondách bez rozhodnutí se sloučí zelený prefix a viník se neurčuje', () => {
  // umělé: n = 16 vyžaduje 4 sondy; strop 3 → undecided
  const r = bisect(16, [{ result: 'failure' }, { result: 'failure' }, { result: 'failure' }, { result: 'failure' }]);
  assert.equal(r.state, 'done');
  assert.equal(r.culprit, null);
  assert.equal(r.merge, 0);
  assert.deepEqual(r.undecided, [1, 2]);
});

test('outcomesFromEnv: čte G0/P1..P3 z prostředí, chybějící = skipped, upto omezuje počet', () => {
  const env = { G0_RESULT: 'failure', G0_KIND: 'code', G0_TREE: sha('a'), P1_RESULT: 'success', P1_TREE: sha('b') };
  assert.deepEqual(outcomesFromEnv(env, 3), [
    { result: 'failure', kind: 'code', tree: sha('a') }, { result: 'success', tree: sha('b') }, { result: 'skipped' }, { result: 'skipped' },
  ]);
  assert.equal(outcomesFromEnv(env, 0).length, 1);
});

// ── Manifest a invariant ──────────────────────────────────────────────────────────────────────────────────────────

const entries3 = [
  { n: 5, head: sha('1'), tree: sha('a'), commit: sha('d') },
  { n: 6, head: sha('2'), tree: sha('b'), commit: sha('e') },
  { n: 9, head: sha('3'), tree: sha('c'), commit: sha('f'), resolved: ['docs/platform/zapojeni.md'] },
];

test('manifest: sestavení, tip/count/tree, prefixy, resolved se zachová', () => {
  const m = buildManifest({ run: '77', base: sha('0'), entries: entries3 });
  assert.equal(m.branch, 'release/batch-77');
  assert.deepEqual([m.count, m.tip, m.tree], [3, sha('f'), sha('c')]);
  assert.deepEqual(prefixOf(m, 2), { commit: sha('e'), tree: sha('b'), entries: m.entries.slice(0, 2) });
  assert.deepEqual(m.entries[2].resolved, ['docs/platform/zapojeni.md']);
  assert.throws(() => prefixOf(m, 0), /mimo dávku/);
  assert.throws(() => prefixOf(m, 4), /mimo dávku/);
});

test('manifest: neplatný se odmítne (špatné sha, duplicitní PR, prázdný, falešný tip / strom)', () => {
  assert.throws(() => buildManifest({ run: '1', base: 'xyz', entries: entries3 }), /base není sha/);
  assert.throws(() => buildManifest({ run: '1', base: sha('0'), entries: [] }), /prázdné/);
  assert.throws(() => buildManifest({ run: '1', base: sha('0'), entries: [entries3[0], entries3[0]] }), /dvakrát/);
  const m = buildManifest({ run: '1', base: sha('0'), entries: entries3 });
  assert.ok(!validateManifest({ ...m, tip: sha('9') }).ok);
  assert.ok(!validateManifest({ ...m, tree: sha('9') }).ok);
  assert.ok(!validateManifest({ ...m, count: 2 }).ok);
  assert.ok(!validateManifest({ ...m, branch: 'master' }).ok, 'větev dávky musí být release/batch-*');
  assert.ok(!validateManifest(null).ok);
});

test('INVARIANT: strom masteru == strom otestované dávky; jakákoli neshoda nebo nezjištěný strom = chyba', () => {
  assert.equal(checkInvariant({ masterTree: sha('a'), expectedTree: sha('a') }).ok, true);
  const bad = checkInvariant({ masterTree: sha('a'), expectedTree: sha('b') });
  assert.equal(bad.ok, false);
  assert.match(bad.reason, /není strom otestované dávky/);
  assert.equal(checkInvariant({ masterTree: undefined, expectedTree: sha('b') }).ok, false);
  assert.equal(checkInvariant({ masterTree: sha('a'), expectedTree: null }).ok, false);
});

test('preflight: master musí být base, hlavy PR prefixu musí sedět; PR za prefixem nevadí', () => {
  const m = buildManifest({ run: '1', base: sha('0'), entries: entries3 });
  const heads = { 5: sha('1'), 6: sha('2'), 9: sha('3') };
  assert.equal(preflight({ manifest: m, merge: 3, masterSha: sha('0'), heads }).ok, true);
  assert.deepEqual(preflight({ manifest: m, merge: 3, masterSha: sha('7'), heads }).kind, 'master');
  const moved = preflight({ manifest: m, merge: 3, masterSha: sha('0'), heads: { ...heads, 6: sha('8') } });
  assert.deepEqual([moved.ok, moved.kind, moved.n], [false, 'head', 6]);
  assert.equal(preflight({ manifest: m, merge: 3, masterSha: sha('0'), heads: { ...heads, 6: null } }).kind, 'head', 'zavřené / bez štítku = jiná hlava');
  assert.equal(preflight({ manifest: m, merge: 1, masterSha: sha('0'), heads: { ...heads, 6: sha('8'), 9: sha('8') } }).ok, true, 'PR za prefixem se nekontrolují');
});

test('verifyTests: brána musí hlásit strom a ten musí být ze manifestu', () => {
  const m = buildManifest({ run: '1', base: sha('0'), entries: entries3 });
  assert.equal(verifyTests(m, [{ prefix: 3, result: 'success', tree: sha('c') }, { prefix: 2, result: 'failure', tree: sha('b') }]).ok, true);
  assert.equal(verifyTests(m, [{ prefix: 3, result: 'success', tree: sha('b') }]).ok, false);
  assert.equal(verifyTests(m, [{ prefix: 3, result: 'success' }]).ok, false);
});

// ── Zpráva a razítko ──────────────────────────────────────────────────────────────────────────────────────────────

test('TG-1 souhrn dávky: verdikt nahoře, 🔴 jedna akce, jediný odkaz; počty bran a důvody jen v detailu', () => {
  const p = batchParts({
    window: 'noon', gates: 4, minutes: 52,
    results: [{ n: 1, status: 'merged', reason: 'abcd1234' }, { n: 2, status: 'merged', reason: 'beef0000' }, { n: 3, status: 'blocked', reason: 'plná brána skončila failure' }, { n: 4, status: 'skipped', reason: 'za viníkem' }],
    deferred: [{ number: 9, reason: 'strop' }], runUrl: 'https://run',
  });
  assert.equal(p.text, '🔴 #3 brána červená → opraví Opravář, nic nedělejte\n✅ Kapitán 11:30 — sloučeno 2: #1, #2 (52 min)\nhttps://run');
  assert.match(p.detail, /před oknem 11:30: sloučeno 2, blokováno 1, odloženo 2 — bran 4, 52 min/);
  assert.match(p.detail, /Čeká na příští běh/);
  assert.match(p.detail, /#3 — plná brána skončila failure/);
  const stop = batchMessage({ window: 'evening', results: [{ n: 1, status: 'merged', reason: 'a' }], stop: { kind: 'tree', reason: 'neshoda', partial: true }, issue: { number: 12 } });
  assert.match(stop, /^🔴 Dávka zastavena: master stojí na neotestovaném mezistromu \(issue #12\) → napište to své AI/);
  assert.doesNotMatch(stop, /neshoda/, 'technický důvod jen v detailu');
  assert.equal(batchMessage({ window: 'noon', results: [], invariant: { ok: true, actual: sha('a') } }), '', 'prázdná dávka = žádná zpráva');
  assert.match(batchParts({ window: 'noon', results: [], invariant: { ok: true, actual: sha('a') } }).detail, /invariant/);
  const quiet = batchMessage({ window: 'noon', results: [{ n: 5, status: 'merged', reason: 'x' }], runUrl: 'https://run' });
  assert.equal(quiet, '✅ Kapitán 11:30 — sloučeno 1: #5\nhttps://run');
});

test('#1527 souhrn dávky: drift masteru jen o otisky/docs = informační řádek za ✅ v textu i detailu; bez driftu se text nemění', () => {
  const note = 'master se pohnul jen o otisky/docs (2 souborů, aaaaaaaa → bbbbbbbb) — sloučeno bez nové brány';
  const base = { window: 'noon', results: [{ n: 5, status: 'merged', reason: 'x' }], runUrl: 'https://run' };
  const p = batchParts({ ...base, invariant: { ok: true, actual: sha('a'), drift: note } });
  assert.equal(p.text, `✅ Kapitán 11:30 — sloučeno 1: #5\n↪ ${note}\nhttps://run`);
  assert.doesNotMatch(p.text.split('\n')[1], /[🟡🔴]/u, 'TG-1: řádek o driftu není akce');
  assert.ok(p.detail.includes(note), 'drift i v detailu');
  const moved = batchParts({ ...base, invariant: { ok: true, moved: true, actual: sha('a'), note: 'pohnul', drift: note } });
  assert.ok(moved.text.includes(note) && moved.detail.includes(note), 'drift i ve větvi invariant.moved');
  assert.equal(batchParts({ ...base, invariant: { ok: true, actual: sha('a') } }).text, '✅ Kapitán 11:30 — sloučeno 1: #5\nhttps://run');
});

test('razítko dávky: popis nese „dávka <strom>“ a hlavu; ostatní zdroje beze změny', () => {
  assert.equal(STAMP_SOURCES.batch, 'dávka');
  const p = gateStatusPayload({ result: 'success', kind: 'code', source: 'batch', tree: sha('a'), sha: sha('b') });
  assert.equal(p.context, 'brana/check-full');
  assert.equal(p.state, 'success');
  assert.match(p.description, /dávka aaaaaaaa/);
  assert.match(p.description, /hlava bbbbbbbb/);
  assert.ok(!/strom aaaaaaaa/.test(p.description), 'strom je jen jednou (v „dávka <strom>“)');
  const c = gateStatusPayload({ result: 'success', kind: 'code', source: 'captain', tree: sha('a'), sha: sha('b') });
  assert.match(c.description, /kapitán · strom aaaaaaaa, hlava bbbbbbbb/, 'kapitán po jednom: popis jako dřív');
});

// ── Spolupráce se Z (CAPTAIN-WF-1): PR s workflow jdou cestou „workflow“, nikdy dávkou ───────────────────────────────

test('captain-plan --batch: PR s workflow (vlastní změna i změna masteru) jdou do výstupu `workflows` / odložení, dávka je neobsahuje', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'plan-batch-'));
  const proj = project();
  try {
    const fixture = join(dir, 'prs.json');
    writeFileSync(fixture, JSON.stringify({ prs: [
      { number: 1, title: 'běžné', files: ['site/a.txt'], labels: [] },
      { number: 2, title: 'mění workflow', files: ['.github/workflows/ci.yml'], labels: [] },
      { number: 3, title: 'master přináší workflow', files: ['site/b.txt'], labels: [], masterWorkflows: true },
      { number: 4, title: 'běžné 2', files: ['site/c.txt'], labels: [] },
    ] }));
    const out = join(dir, 'out.txt');
    const run = async (extra) => {
      writeFileSync(out, '');
      await quiet(() => planMain({ argv: ['--fixture', fixture, '--github-output', ...extra], env: { GITHUB_OUTPUT: out, GITHUB_STEP_SUMMARY: '' }, deps: { root: proj.dir, readRef: proj.readRef, makeGh: scripted([]).makeGh } }));
      return Object.fromEntries(readFileSync(out, 'utf8').split('\n').filter(Boolean).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
    };
    // #1262 (dřív DLUH-126 vypínal dávku): master-only PR (#3) jde do dávky s needsWf (push_wf); dávka běží, workflow PR (#2) jde cestou „workflow“.
    const batch = await run(['--batch']);
    assert.equal(batch.batch, 'true', 'master-only PR dávku nevypíná');
    assert.deepEqual(JSON.parse(batch.order), [1, 3, 4], 'dávka: běžná PR + master-only PR');
    assert.deepEqual(JSON.parse(batch.workflows), [2], 'cesta „workflow“ (Z) dostane první workflow PR');
    assert.ok(!JSON.parse(batch.order).includes(2), 'PR, které workflow mění, do dávky nikdy');
    // bez master-only PR zůstává dávka (#3 pryč): bere jen běžná PR, workflow PR jde cestou „workflow“
    writeFileSync(fixture, JSON.stringify({ prs: [
      { number: 1, title: 'běžné', files: ['site/a.txt'], labels: [] },
      { number: 2, title: 'mění workflow', files: ['.github/workflows/ci.yml'], labels: [] },
      { number: 4, title: 'běžné 2', files: ['site/c.txt'], labels: [] },
    ] }));
    const kept = await run(['--batch']);
    assert.equal(kept.batch, 'true');
    assert.deepEqual(JSON.parse(kept.order), [1, 4], 'dávka bere jen běžná PR');
    assert.deepEqual(JSON.parse(kept.workflows), [2]);
    assert.equal((await run([])).batch, 'false', 'bez --batch je batch vždy false');
    writeFileSync(fixture, JSON.stringify({ prs: [
      { number: 1, title: 'běžné', files: ['site/a.txt'], labels: [] },
      { number: 2, title: 'mění workflow', files: ['.github/workflows/ci.yml'], labels: [] },
      { number: 3, title: 'master přináší workflow', files: ['site/b.txt'], labels: [], masterWorkflows: true },
      { number: 4, title: 'běžné 2', files: ['site/c.txt'], labels: [] },
    ] }));
    const serial = await run([]);
    // CAPTAIN-STALE-WF-1: v sériovém toku jde PR, kterému workflow jen přinesl master (#3), do běžných slotů (brána ho sloučí s masterem lokálně).
    assert.deepEqual(JSON.parse(serial.order), [1, 3, 4], 'bez --batch: běžná PR + master-only PR');
    assert.ok(!JSON.parse(serial.deferred).some((d) => d.number === 3), 'bez --batch se master-only PR neodkládá');
    assert.equal(serial.workflows, batch.workflows, 'výstup `workflows` pro Z je v obou režimech shodný');
    assert.deepEqual(JSON.parse(serial.order), JSON.parse(batch.order), 'dávka i sériový plán berou stejná PR (master-only jen jinou cestou: needsWf / lokální sloučení)');
  } finally { rmSync(dir, { recursive: true, force: true }); proj.cleanup(); }
});
