// Parity port of upstream scripts/release/__tests__/pr-risk.test.mjs (PR risk from the diff, requireTap gate, riskGate) against the acme/demo fixture.
// Differences from upstream: base branch comes from config.project.defaultBranch (main, not master); PM paths replaced by fixture paths.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { applyRiskGate, computePrRisk, prefetchReaders, riskDetail, riskTag, riskGate, shadowLine, PR_FILES_CAP } from '#core/risk/pr-risk.mjs';
import { classifyRisk, loadRisk } from '#core/risk/risk.mjs';
import { loadProjectConfig, loadProjectFile } from '#core/config/index.mjs';
import { FIXTURE_PROJECT } from '#core/fixtures/project.mjs';

const cfg = loadProjectFile('releaseTrain', FIXTURE_PROJECT);
const BASE = loadProjectConfig(FIXTURE_PROJECT).project.defaultBranch;
const H = 'b'.repeat(40);
const MB = 'c'.repeat(40);

// requireTap is true in the fixture release-train.json; "off" is stated explicitly in tests.
const offCfg = { ...cfg, riskB: { requireTap: false } };

test('applyRiskGate: bez requireTap nic nefiltruje; s requireTap B → odloženo „čeká na schválení B“, A → ve slotu, bez rizika = B', () => {
  const prs = [{ number: 1, risk: 'A' }, { number: 2, risk: 'B', riskReasons: ['functions/lib/x.ts patří mezi citlivé cesty'] }, { number: 3 }];
  assert.deepEqual(applyRiskGate(prs, offCfg), { kept: prs, deferred: [] });
  const gated = applyRiskGate(prs, cfg);
  assert.equal(cfg.riskB.requireTap, true);
  assert.deepEqual(gated.kept.map((p) => p.number), [1]);
  assert.deepEqual(gated.deferred.map((p) => p.number), [2, 3]);
  assert.match(gated.deferred[0].reason, /^čeká na schválení B \(functions\/lib\/x\.ts/);
  assert.equal(gated.deferred[0].kind, 'risk-b');
  assert.equal(applyRiskGate(prs, { ...cfg, riskB: { requireTap: 'true' } }).deferred.length, 0, 'jen přesné true');
  assert.deepEqual([riskTag({ risk: 'A' }), riskTag({ risk: 'B' }), riskTag({})], ['riziko A', 'riziko B', 'riziko B']);
  assert.equal(riskDetail([{ n: 1 }, { n: 2 }, { n: 9 }], { 1: 'A', 2: 'B' }), 'Riziko podle diffu (kapitán, ne podle titulku): #1 A, #2 B');
  assert.equal(riskDetail([{ n: 9 }], {}), '');
});

/** Fake API with file contents: head and merge-base (base64 like the contents API). */
function riskGh({ files, head = {}, base = {}, mergeBase = MB, contentsStatus } = {}) {
  const log = [];
  const calls = [];
  return {
    repo: 'acme/demo', log, calls,
    async paginate(path) { assert.match(path, /\/pulls\/7\/files$/); return files; },
    async call(method, path) { calls.push(path); assert.match(path, new RegExp(`^/compare/${BASE}\\.\\.\\.[0-9a-f]{40}$`)); return { merge_base_commit: { sha: mergeBase } }; },
    async raw(method, path) {
      log.push(path);
      const m = path.match(/^\/contents\/(.+)\?ref=([0-9a-f]{40})$/);
      const src = m[2] === H ? head : base;
      const text = src[decodeURIComponent(m[1])];
      if (contentsStatus) return { status: contentsStatus, data: {} };
      if (text === undefined) return { status: 404, data: { message: 'Not Found' } };
      return { status: 200, data: { encoding: 'base64', content: Buffer.from(text).toString('base64') } };
    },
  };
}
const PULL = { number: 7, base: { ref: BASE }, head: { sha: H } };

test('computePrRisk: čtečky dávají obsah z HLAVY PR (readFile) a z MERGE-BASE (readBase) přes API, nikdy pracovní strom', async () => {
  const gh = riskGh({ files: [{ filename: 'functions/lib/new.ts' }, { filename: 'functions/lib/moved.ts', previous_filename: 'functions/lib/old.ts' }, { filename: 'README.md' }], head: { 'functions/lib/new.ts': 'export const a = 1;', 'functions/lib/moved.ts': 'moved' }, base: { 'functions/lib/old.ts': 'export const onCall = 1;' } });
  const seen = {};
  const classify = (changed, riskConfig, { readFile, readBase }) => {
    seen.changed = changed;
    seen.head = readFile('functions/lib/new.ts');
    seen.gone = readFile('functions/lib/old.ts');
    seen.base = readBase('functions/lib/old.ts');
    assert.throws(() => readFile('functions/lib/neznamy.ts'), /nebyl načten/);
    assert.equal(readBase('functions/lib/new.ts'), null, 'B-TAP-FIX-2: původní obsah se čte i pro soubory, které v hlavě jsou (tady v base nebyl)');
    return { level: 'A', reasons: ['ok'] };
  };
  const r = await computePrRisk(gh, PULL, { riskConfig: {}, classify });
  assert.equal(r.level, 'A');
  assert.deepEqual(seen.changed, ['functions/lib/new.ts', 'functions/lib/moved.ts', 'functions/lib/old.ts', 'README.md']);
  assert.equal(seen.head, 'export const a = 1;');
  assert.equal(seen.gone, null, 'soubor v hlavě není → null');
  assert.equal(seen.base, 'export const onCall = 1;');
  assert.ok(gh.log.includes(`/contents/functions/lib/new.ts?ref=${H}`));
  assert.ok(gh.log.includes(`/contents/functions/lib/old.ts?ref=${MB}`));
  assert.ok(!gh.log.some((p) => p.includes('README.md')), 'dokumentace se nenačítá');
});

test('computePrRisk: fail closed — chyba API, velký soubor, neplatná konfigurace i výjimka klasifikátoru = B', async () => {
  const files = [{ filename: 'functions/lib/a.ts' }];
  const classifyReads = (changed, rc, { readFile }) => { readFile('functions/lib/a.ts'); return { level: 'A', reasons: [] }; };
  const big = await computePrRisk(riskGh({ files, contentsStatus: 403 }), PULL, { riskConfig: {}, classify: classifyReads });
  assert.equal(big.level, 'B');
  const boom = await computePrRisk({ ...riskGh({ files }), async paginate() { throw new Error('API spadlo'); } }, PULL, { riskConfig: {} });
  assert.equal(boom.level, 'B');
  assert.match(boom.reasons[0], /fail closed/);
  const noCfg = await computePrRisk(riskGh({ files: [{ filename: 'README.md' }] }), PULL, { riskConfig: null });
  assert.equal(noCfg.level, 'B', 'chybějící risk.json = B (classifyRisk)');
  const capped = await prefetchReaders(riskGh({ files: [] }), { files: ['a.ts', 'b.ts'], headSha: H, baseSha: null, cap: 1 });
  assert.throws(() => capped.readFile('b.ts'), /nebyl načten/, 'nad strop se nenačítá → čtení vyhodí → B');
  assert.equal(capped.readBase, undefined);
});

test('computePrRisk + skutečný classifyRisk z masteru: dokumentace = A, workflow / pravidla = B (riziko jen z cest ve skutečném diffu)', async () => {
  const riskConfig = loadRisk(FIXTURE_PROJECT);
  const docs = await computePrRisk(riskGh({ files: [{ filename: 'README.md' }] }), PULL, { riskConfig });
  assert.equal(docs.level, classifyRisk(['README.md'], riskConfig).level);
  assert.equal(docs.level, 'A');
  const rules = await computePrRisk(riskGh({ files: [{ filename: '.github/workflows/ci.yml' }] }), PULL, { riskConfig });
  assert.equal(rules.level, 'B');
});

test('bod 8: `.astro` se předem načítá jako zdroják (SSR stránky webu nesou endpointy); dokumentace a JSON ne', async () => {
  const gh = riskGh({ files: [], head: { 'site/src/pages/api/x.astro': '---\nexport const prerender = false;\n---', 'site/src/a.ts': 'x' } });
  const r = await prefetchReaders(gh, { files: ['site/src/pages/api/x.astro', 'site/src/a.ts', 'README.md', 'package.json'], headSha: H, baseSha: null });
  assert.match(r.readFile('site/src/pages/api/x.astro'), /prerender/);
  assert.equal(r.readFile('site/src/a.ts'), 'x');
  assert.ok(gh.log.some((p) => p.includes('x.astro')));
  assert.ok(!gh.log.some((p) => p.includes('README.md') || p.includes('package.json')));
});

test(`bod 3: PR s ${PR_FILES_CAP}+ soubory = B (seznam /pulls/N/files je zkrácený na 3000), 2999 se klasifikuje normálně`, async () => {
  const many = (n) => Array.from({ length: n }, (_, i) => ({ filename: `docs/f${i}.md` }));
  const classify = () => ({ level: 'A', reasons: ['ok'] });
  const big = await computePrRisk(riskGh({ files: many(PR_FILES_CAP) }), PULL, { riskConfig: {}, classify });
  assert.equal(big.level, 'B');
  assert.match(big.reasons[0], /3000\+ souborů/);
  assert.equal((await computePrRisk(riskGh({ files: many(PR_FILES_CAP - 1) }), PULL, { riskConfig: {}, classify })).level, 'A');
});

test('bod 3: riskGate — riziko nad ověřeným SHA se musí shodovat s plánem; requireTap + B → odloženo; plán PR neviděl → jen vlastní výpočet', () => {
  const A = { level: 'A', reasons: ['ok'] };
  const B = { level: 'B', reasons: ['functions/lib/x.ts patří mezi citlivé cesty'] };
  assert.deepEqual(riskGate({ risk: A, planRisk: 'A', requireTap: false }), { ok: true });
  assert.deepEqual(riskGate({ risk: B, planRisk: 'B', requireTap: false }), { ok: true }, 'B bez requireTap jde dál (přepínač je vypnutý)');
  assert.deepEqual(riskGate({ risk: A, planRisk: undefined, requireTap: true }), { ok: true });
  const changed = riskGate({ risk: B, planRisk: 'A', requireTap: false });
  assert.equal(changed.ok, false);
  assert.match(changed.reason, /riziko se po plánu změnilo: plán A, ověřené SHA B/);
  const tap = riskGate({ risk: B, planRisk: 'B', requireTap: true });
  assert.equal(tap.ok, false);
  assert.match(tap.reason, /čeká na schválení B: functions\/lib\/x\.ts/);
  assert.equal(riskGate({ risk: B, planRisk: undefined, requireTap: true }).ok, false, 'obejít requireTap přes „plán PR neviděl“ nejde');
  assert.equal(riskGate({ risk: undefined, planRisk: 'A', requireTap: false }).ok, false, 'bez rizika = B');
  assert.equal(riskGate({ risk: A, planRisk: 'A', requireTap: 'true' }).ok, true, 'requireTap jen přesné true');
});

test('B-TAP-FIX-2: soubor existující v hlavě má načtený i původní obsah → důvod rizika je skutečný endpoint, ne „původní obsah nebyl načten“ (#723)', async () => {
  const f = 'functions/lib/quiz/submitGuards.ts';
  const gh = riskGh({ files: [{ filename: f }], head: { [f]: 'export const guard = 1;' }, base: { [f]: 'export const q = onCall(() => 1);' } });
  const r = await computePrRisk(gh, PULL, { riskConfig: loadRisk(FIXTURE_PROJECT) });
  assert.equal(r.level, 'B');
  assert.ok(r.reasons.some((x) => x.includes(f) && /původně obsahoval endpoint/.test(x)), r.reasons.join(' | '));
  assert.ok(!r.reasons.some((x) => /nebyl načten/.test(x)), 'žádná výjimka čtečky');
});

test('B-TAP-FIX-2: prefetchReaders čte base pro soubory v hlavě i mimo ni', async () => {
  const gh = riskGh({ files: [], head: { 'a.ts': 'x' }, base: { 'a.ts': 'y', 'b.ts': 'z' } });
  const r = await prefetchReaders(gh, { files: ['a.ts', 'b.ts'], headSha: H, baseSha: MB });
  assert.equal(r.readBase('a.ts'), 'y');
  assert.equal(r.readFile('b.ts'), null);
  assert.equal(r.readBase('b.ts'), 'z');
});

test('B-TAP-FIX-2 (review #740): base se čte jen tam, kde ho classifyRisk potřebuje — ne pro soubor s endpointem v hlavě ani mimo contentScope', async () => {
  const rc = { b: { contentScope: ['functions/lib/**'], contentPatterns: ['onCall\\('] } };
  const gh = riskGh({ files: [], head: { 'functions/lib/ep.ts': 'export const a = onCall(() => 1);', 'functions/lib/plain.ts': 'export const b = 1;', 'site/x.ts': 'y' }, base: { 'functions/lib/plain.ts': 'old', 'functions/lib/ep.ts': 'old', 'site/x.ts': 'old' } });
  await prefetchReaders(gh, { files: ['functions/lib/ep.ts', 'functions/lib/plain.ts', 'site/x.ts', 'functions/lib/gone.ts'], headSha: H, baseSha: MB, riskConfig: rc });
  const baseReads = gh.log.filter((p) => p.endsWith(`ref=${MB}`)).map((p) => p.replace(/^\/contents\//, '').replace(/\?.*$/, ''));
  assert.deepEqual(baseReads.sort(), ['functions/lib/gone.ts', 'functions/lib/plain.ts']);
});

test('c1: the compare call uses the base branch of the PR (config.project.defaultBranch), not a hard-coded master', async () => {
  assert.notEqual(BASE, 'master');
  const gh = riskGh({ files: [{ filename: 'README.md' }] });
  const r = await computePrRisk(gh, PULL, { riskConfig: loadRisk(FIXTURE_PROJECT) });
  assert.equal(r.level, 'A');
  assert.deepEqual(gh.calls, [`/compare/${BASE}...${H}`]);
  // a PR against another base is compared against that base: the fake API asserts the path, so master is rejected → B (fail closed)
  const other = await computePrRisk(gh, { ...PULL, base: { ref: 'master' } }, { riskConfig: loadRisk(FIXTURE_PROJECT) });
  assert.equal(other.level, 'B');
});

// ── BRANA-D3-1 (upstream pr-risk.test.mjs @ f10df66): test weakening in the PR risk (shadow / enforce); tokens assembled at runtime because of the test guard ──
// Port: the sample risk data has no `b.testWeakening` (default OFF, the project turns it on); upstream's "default is shadow" is the OFF assertion below.
// parity: computePrRisk: b.testWeakening — shadow nemění riziko, enforce dá B s důvodem
test('computePrRisk: b.testWeakening — shadow does not change the risk, enforce gives B with a reason, missing key = off', async () => {
  const files = [{ filename: 'a/x.test.mjs', status: 'modified', patch: `@@ -1 +1 @@\n+${['it', 'only('].join('.')}"a", () => {});` }];
  const classify = () => ({ level: 'A', reasons: [] });
  const shadow = await computePrRisk(riskGh({ files }), PULL, { riskConfig: { b: { testWeakening: { mode: 'shadow' } } }, classify });
  assert.equal(shadow.level, 'A');
  assert.deepEqual(shadow.reasons, []);
  assert.match(shadow.shadow.testWeakening[0], /skip\/only\/todo v a\/x\.test\.mjs/);
  const enforce = await computePrRisk(riskGh({ files }), PULL, { riskConfig: { b: { testWeakening: { mode: 'enforce' } } }, classify });
  assert.equal(enforce.level, 'B');
  assert.match(enforce.reasons[0], /^oslabení testů: /);
  assert.deepEqual(await computePrRisk(riskGh({ files }), PULL, { riskConfig: {}, classify }), { level: 'A', reasons: [] });
  assert.deepEqual(await computePrRisk(riskGh({ files }), PULL, { riskConfig: { b: { testWeakening: { mode: 'bogus' } } }, classify }), { level: 'A', reasons: [] });
  const clean = await computePrRisk(riskGh({ files: [{ filename: 'src/a.mjs', status: 'modified', patch: '@@ -1 +1 @@\n+x' }] }), PULL, { riskConfig: { b: { testWeakening: { mode: 'enforce' } } }, classify });
  assert.deepEqual(clean, { level: 'A', reasons: [] });
  assert.equal(loadRisk(FIXTURE_PROJECT).b.testWeakening, undefined, 'sample data: off by default');
});

// parity: computePrRisk: override v commitu z už načteného /compare (žádné další volání API), chybějící patch v enforce = B
test('computePrRisk: override from the already loaded /compare (no extra API call); missing patch in enforce = B', async () => {
  const msg = `fix\n\n${['Test', 'Removal', 'Ok:'].join('-')} test je zastaralý a nahrazený jiným`;
  const base = riskGh({ files: [{ filename: 'README.md', status: 'modified', patch: '@@ -1 +1 @@\n+x' }] });
  const gh = { ...base, async call(m, p) { return { ...(await base.call(m, p)), commits: [{ commit: { message: msg } }] }; } };
  const classify = () => ({ level: 'A', reasons: [] });
  const r = await computePrRisk(gh, PULL, { riskConfig: { b: { testWeakening: { mode: 'shadow' } } }, classify });
  assert.equal(r.level, 'A');
  assert.match(r.shadow.testWeakening[0], /^Test-Removal-Ok v commitu: test je zastaralý/);
  const noPatch = await computePrRisk(riskGh({ files: [{ filename: 'a/x.test.mjs', status: 'modified' }] }), PULL, { riskConfig: { b: { testWeakening: { mode: 'enforce' } } }, classify });
  assert.equal(noPatch.level, 'B');
  assert.match(noPatch.reasons[0], /nelze ověřit/);
});

// parity: pr-risk.mjs neimportuje nic ze scripts/checks/ (trustClosure, BRANA-D3-1)
test('test-weakening.mjs imports only node: modules (it must stay free of project code, BRANA-D3-1)', () => {
  const lib = readFileSync(new URL('../test-weakening.mjs', import.meta.url), 'utf8');
  for (const m of lib.matchAll(/from ['"]([^'"]+)['"]/g)) assert.match(m[1], /^node:/, `test-weakening.mjs imports only node: (${m[1]})`);
});

// parity: shadowLine: bez shadow = null, nálezy spojené, oříznutí na 300 znaků
test('shadowLine: without shadow = null, findings joined, cut at 300 characters', () => {
  assert.equal(shadowLine(7, { level: 'A', reasons: [] }), null);
  assert.equal(shadowLine(7, { shadow: { testWeakening: [] } }), null);
  assert.equal(shadowLine(7, { shadow: { testWeakening: ['skip v a.test.mjs', 'méně asercí v b.test.mjs'] } }),
    'ℹ️ stín D3 #7: skip v a.test.mjs; méně asercí v b.test.mjs');
  assert.equal(shadowLine(7, { shadow: { testWeakening: ['x'.repeat(500)] } }), `ℹ️ stín D3 #7: ${'x'.repeat(300)}`);
});
