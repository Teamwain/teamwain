// Parity port of upstream gate-risk.test.mjs: selectChecks (area subsets), globToRegExp and area-map shape.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checksForAreas, classifyFiles, globToRegExp, selectChecks, validateAreas, validateGateRisk } from '#core/gate/gate-risk.mjs';
import { cfg, docP, JEST, pkP, sel } from './parity-helpers.mjs';

test('selectChecks: jen docs → oblast docs, bez jestu a pravidel', () => {
  const r = sel([docP('platform/release-train.md'), 'claude.md']);
  assert.equal(r.all, false);
  assert.deepEqual(r.areas, ['docs']);
  assert.ok(!r.checks.includes(JEST) && !r.checks.includes('test:rules'));
  assert.ok(r.checks.includes('frontmatter') && r.checks.includes('docs-verify'), 'kontroly označené * běží pro každou oblast');
  assert.ok(r.reasons.length > 0);
});

test('selectChecks: docs, které čte jest (codeCoupled), přidají oblast functions → jest', () => {
  const r = sel(['docs/generated-map.md']);
  assert.deepEqual(r.areas, ['functions', 'docs']);
  assert.ok(r.checks.includes(JEST));
});

test('selectChecks: jen functions/ → jest ano, test:rules ne', () => {
  const r = sel(['functions/lib/platform/x.ts']);
  assert.equal(r.all, false);
  assert.deepEqual(r.areas, ['functions']);
  assert.ok(r.checks.includes(JEST));
  assert.ok(!r.checks.includes('test:rules'));
  assert.ok(!r.checks.includes('workers test'));
});

test('selectChecks: jen firestore.rules → test:rules ano', () => {
  const r = sel(['firestore.rules']);
  assert.deepEqual(r.areas, ['rules']);
  assert.ok(r.checks.includes('test:rules') && r.checks.includes(JEST), 'jest čte firestore.rules (rulesWriteGate)');
  assert.ok(!r.checks.includes('admin typecheck'));
  assert.deepEqual(sel(['test/rules/firestore.x.test.mjs']).areas, ['rules']);
  const runner = sel(['scripts/test-rules.mjs']);
  assert.deepEqual(runner.areas, ['rules', 'scripts'], 'spouštěč emulátoru patří pravidlům i skriptům');
  assert.ok(runner.checks.includes('test:rules'));
  const onlyScripts = sel(['scripts/docs/zapojeni-generate.mjs']);
  assert.deepEqual(onlyScripts.areas, ['scripts']);
  assert.ok(!onlyScripts.checks.includes('test:rules'), 'změna skriptů emulátor nepouští');
  assert.ok(onlyScripts.checks.includes(JEST), 'jest ano: chatNoPii a footerSingleSource procházejí celé scripts/');
});

test('selectChecks: mix oblastí → sjednocení, pořadí oblastí jako v konfiguraci', () => {
  const r = sel([docP('a.md'), 'console/src/App.tsx', 'functions/lib/x.ts']);
  assert.equal(r.all, false);
  assert.deepEqual(r.areas, ['functions', 'admin', 'docs']);
  assert.ok(r.checks.includes('admin typecheck') && r.checks.includes(JEST));
  assert.deepEqual(sel(['workers/platform-mcp/src/a.ts']).areas, ['workers']);
  assert.ok(sel(['workers/platform-mcp/src/a.ts']).checks.includes('workers test'));
});

test('selectChecks: sdílená cesta → all (package.json, zámky, packages, workflow, local-checks, sama konfigurace)', () => {
  for (const f of ['package.json', 'package-lock.json', 'functions/package.json', 'console/package-lock.json', 'functions/tsconfig.json', 'functions/jest.config.js',
    'packages/platform-core/src/index.ts', '.github/workflows/release-ship-one.yml', 'scripts/local-checks.mjs', 'scripts/lib/checkFullCache.mjs',
    'deploy/gate-risk.json', 'firebase.json', 'scripts/release/lib/gate-risk.mjs', 'scripts/release/gate-classify.mjs']) {
    const r = sel([f]);
    assert.equal(r.all, true, f);
    assert.ok(/sdílená/.test(r.reasons[0]), f);
    assert.deepEqual(sel([docP('a.md'), f]).all, true, `docs + ${f}`);
  }
});

test('selectChecks: neznámá cesta → all; nebezpečná cesta → all', () => {
  assert.equal(sel(['neznama-slozka/a.ts']).all, true);
  assert.match(sel(['neznama-slozka/a.ts']).reasons[0], /žádné oblasti/);
  assert.equal(sel([docP('x.js')]).all, true, 'spustitelný soubor pod docs/ není ani docs, ani známá oblast');
  assert.equal(sel(['CHANGELOG.md']).all, true, 'neznámý kořenový soubor');
  assert.equal(sel(['functions/../firestore.rules']).all, true);
  assert.equal(sel(['functions/lib/a.ts', null]).all, true);
  assert.equal(sel([docP('a.md'), '/etc/passwd']).all, true);
});

test('selectChecks: prázdný nebo neplatný seznam → all', () => {
  for (const v of [[], undefined, null, 'docs/a.md', {}]) assert.equal(sel(v).all, true, String(v));
  assert.match(sel([]).reasons[0], /prázdný/);
});

test('selectChecks: rozbitá konfigurace → all (nikdy výjimka)', () => {
  const broken = [undefined, null, {}, { docs: cfg.docs }, { ...cfg, areas: {} }, { ...cfg, areas: { ...cfg.areas, shared: [] } },
    { ...cfg, areas: { ...cfg.areas, paths: {} } },
    { ...cfg, areas: { ...cfg.areas, paths: { ...cfg.areas.paths, x: [] } } },
    { ...cfg, areas: { ...cfg.areas, paths: { ...cfg.areas.paths, all: ['x/**'] } } },
    { ...cfg, areas: { ...cfg.areas, checks: { ...cfg.areas.checks, k: ['neexistuje'] } } },
    { ...cfg, areas: { ...cfg.areas, checks: { ...cfg.areas.checks, k: [] } } },
    { ...cfg, areas: { ...cfg.areas, shared: ['/abs/**'] } }];
  for (const c of broken) {
    const r = selectChecks(['functions/lib/a.ts'], c);
    assert.equal(r.all, true, JSON.stringify(c)?.slice(0, 80));
    assert.match(r.reasons[0], /konfigurace oblastí/);
  }
  assert.doesNotThrow(() => validateAreas(cfg));
});

test('selectChecks: stávající klasifikace docs/code se přidáním oblastí nezměnila', () => {
  const cases = [
    [[docP('platform/x.md')], 'docs'],
    [[docP('ledgers/a.md'), pkP('b.md'), 'claude.md'], 'docs'],
    [[docP('platform/x.md'), 'functions/lib/index.ts'], 'code'],
    [['.github/workflows/release-ship-one.yml'], 'code'],
    [['package.json'], 'code'],
    [['docs/generated-map.md'], 'code'],
    [[], 'code'],
  ];
  for (const [files, want] of cases) assert.equal(classifyFiles(files, cfg).kind, want, JSON.stringify(files));
  assert.doesNotThrow(() => validateGateRisk({ docs: cfg.docs }));
  assert.equal(classifyFiles([docP('a.md')], { docs: cfg.docs }).kind, 'docs');
});

test('globToRegExp: **, */, * a speciální znaky doslova', () => {
  const m = (g, p) => globToRegExp(g).test(p);
  assert.ok(m('functions/**', 'functions/lib/a.ts') && !m('functions/**', 'functions') && !m('functions/**', 'functions2/a.ts'));
  assert.ok(m('**/package.json', 'package.json') && m('**/package.json', 'a/b/package.json') && !m('**/package.json', 'a/xpackage.json'));
  assert.ok(m('*.md', 'a.md') && !m('*.md', docP('a.md')));
  assert.ok(m('**/tsconfig*.json', 'functions/tsconfig.contract.json') && !m('**/tsconfig*.json', 'functions/tsconfigXjson'));
  assert.ok(m('firestore.rules', 'firestore.rules') && !m('firestore.rules', 'firestoreXrules'));
});

test('mapa: každá oblast má aspoň jeden glob a každá oblast z kontrol existuje', () => {
  for (const [n, gs] of Object.entries(cfg.areas.paths)) assert.ok(gs.length > 0 && gs.every((g) => typeof g === 'string' && g.length > 0), `oblast ${n}`);
  const names = Object.keys(cfg.areas.paths);
  for (const [k, req] of Object.entries(cfg.areas.checks)) for (const r of req) assert.ok(r === '*' || names.includes(r), `${k}: ${r}`);
  for (const n of ['functions', 'rules', 'admin', 'web', 'workers', 'scripts', 'docs']) assert.ok(names.includes(n), `chybí oblast ${n}`);
  for (const n of names) assert.ok(checksForAreas(cfg, [n]).length > 0, n);
});

test('mapa: jest čte jen cesty z oblastí, které ho spouštějí (kontrola proti čtení v testech funkcí)', () => {
  for (const f of ['deploy/llm-config.seed.json', 'modules-svc/agents/src/prompts.ts', 'workers/platform-mcp/src/config.ts', 'firestore.rules',
    'firestore.indexes.json', 'console/src/platform/agentTools.generated.ts', 'site/src/i18n/cs.json', 'store-metadata/ios/cs.json', 'scripts/release/lib/notify.mjs',
    'test/rules/write-gates.table.json', 'docs/levels-map.md']) {
    const r = sel([f]);
    assert.ok(r.all || r.checks.includes(JEST), `${f} nespustí jest funkcí`);
  }
});
