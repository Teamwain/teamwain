// Parity port of upstream scripts/ops/__tests__/risk.test.mjs (risk classification + touches collisions), against the sample project in core/fixtures.
// Differences from upstream: PM identity replaced by fixtures (account svc-admin, deploy/risk.json of the acme/demo project). The fixture risk.json
// was extended structurally like upstream deploy/risk.json (more b.paths, contentScope, contentPatterns) so that the same inputs stay valid.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { classifyRisk, contentCandidates, entriesCollide, isSafeGlob, loadRisk, touchesCollide, validateRisk } from '#core/risk/risk.mjs';
import { copyProject, FIXTURE_PROJECT } from '#core/fixtures/project.mjs';

const cfg = loadRisk(FIXTURE_PROJECT);
const level = (files, opts) => classifyRisk(files, cfg, opts).level;
// File-content reader of the PR head: without / with an endpoint, so tests do not depend on the working tree.
const NO_ENDPOINT = () => 'export const helper = () => 1;\n';
const WITH_ENDPOINT = () => "export const fn = onCall({ region: 'eu-region-1' }, async () => 1);\n";

describe('deploy/risk.json', () => {
  test('validuje a obsahuje citlivé cesty ze zadání', () => {
    assert.doesNotThrow(() => validateRisk(cfg));
    for (const p of ['.github/**', 'deploy/*.json', 'scripts/ops/**', '.claude/**', 'package.json']) assert.ok(cfg.b.paths.includes(p), p);
    assert.deepEqual(cfg.b.accounts.map((a) => a.name), ['svc-admin']);
  });
  test('vlastní konfigurační soubory fronty jsou citlivé (sebeochrana)', () => {
    for (const f of ['deploy/risk.json', 'deploy/work-queue.json', 'deploy/approval-tiers.json', 'deploy/pr-repair.json', 'deploy/release-train.json', 'deploy/gate-risk.json']) assert.equal(level([f]), 'B', f);
  });
  test('neplatná konfigurace se odmítne', () => {
    assert.throws(() => validateRisk({}), /b\.paths/);
    assert.throws(() => validateRisk({ b: { paths: [], accounts: [] } }), /prázdné/);
    assert.throws(() => validateRisk({ b: { paths: ['../x'], accounts: [] } }), /relativní/);
    assert.throws(() => validateRisk({ b: { paths: ['a'], accounts: [{}] } }), /name/);
  });
  test('žádná hodnota z risk.json nemá C (akce C jsou v approval-tiers.json)', () => {
    const tiers = JSON.parse(readFileSync(join(FIXTURE_PROJECT, 'deploy', 'approval-tiers.json'), 'utf8'));
    assert.ok(tiers.C);
    assert.equal(JSON.stringify(cfg).includes('"C"'), false);
  });
});

describe('classifyRisk', () => {
  test('soubor ve workflows → B', () => {
    const r = classifyRisk(['.github/workflows/release-ship-one.yml'], cfg);
    assert.equal(r.level, 'B');
    assert.match(r.reasons[0], /\.github/);
  });
  test('jen docs → A', () => {
    assert.equal(level(['docs/platform/release-train.md', 'docs/x.md']), 'A');
  });
  test('běžný kód mimo citlivé cesty → A', () => {
    assert.equal(level(['console/src/App.tsx', 'site/src/components/Hero.astro'], { readFile: NO_ENDPOINT }), 'A');
  });
  test('jeden citlivý soubor v mixu stačí', () => {
    assert.equal(level(['docs/a.md', 'package.json']), 'B');
    assert.equal(level(['docs/a.md', 'deploy/foo.seed.json']), 'B');
    assert.equal(level(['api/auth/templates/x/y.mjml']), 'B'); // upstream: functions/lib/email/templates/** (fixture analogue: api/auth/**)
  });
  test('glob * nepřekračuje složku (deploy/*.seed.json ≠ deploy/x/a.seed.json)', () => {
    assert.equal(level(['deploy/x/a.seed.json']), 'A');
  });
  test('fail closed: prázdný seznam, ne-pole, divné cesty, rozbitá konfigurace → B', () => {
    assert.equal(level([]), 'B');
    assert.equal(level(undefined), 'B');
    assert.equal(level('package.json'), 'B');
    assert.equal(level(['../etc/passwd']), 'B');
    assert.equal(level(['/abs/path']), 'B');
    assert.equal(level(['a\\b']), 'B');
    assert.equal(level(['src/*.ts']), 'B');
    assert.equal(level([null]), 'B');
    assert.equal(classifyRisk(['a.md'], null).level, 'B');
    assert.equal(classifyRisk(['a.md'], { b: { paths: 5, accounts: [] } }).level, 'B');
  });
  test('funkce účtu svc-admin → B, i když jsou soubory jinak nevinné', () => {
    const r = classifyRisk(['functions/lib/site/foo.ts'], cfg, { functionsByAccount: { 'svc-admin': ['adminFoo'] }, readFile: NO_ENDPOINT });
    assert.equal(r.level, 'B');
    assert.match(r.reasons.join(' '), /svc-admin: adminFoo/);
  });
  test('prázdný seznam funkcí účtu a jiný účet → A', () => {
    assert.equal(level(['functions/lib/site/foo.ts'], { functionsByAccount: { 'svc-admin': [], 'svc-web': ['x'] }, readFile: NO_ENDPOINT }), 'A');
    assert.equal(level(['functions/lib/site/foo.ts'], { functionsByAccount: {}, readFile: NO_ENDPOINT }), 'A');
  });
  test('functionsByAccount špatného tvaru → B (fail closed)', () => {
    assert.equal(level(['a.md'], { functionsByAccount: [] }), 'B');
    assert.equal(level(['a.md'], { functionsByAccount: null }), 'B');
    assert.equal(level(['a.md'], { functionsByAccount: { 'svc-admin': 'adminFoo' } }), 'B');
  });
});

describe('SEC-GATE-1: nové citlivé cesty (b.paths)', () => {
  // Every glob has a sample file that must be B. Only globs present in the fixture risk.json are listed (upstream PM-specific paths have no fixture analogue).
  const SAMPLES = [
    ['scripts/security/**', 'scripts/security/lib/endpoints.mjs'],
    ['.semgrep/**', '.semgrep/rules/html-injection.yml'],
    ['.semgrep/**', '.semgrep/baseline.json'],
    ['.semgrep/**', '.semgrep/VERSION'],
    ['.semgrep/**', '.semgrep/requirements.txt'],
    ['**/.semgrepignore', '.semgrepignore'],
    ['**/.semgrepignore', 'site/src/components/quiz/.semgrepignore'],
    ['scripts/ops/**', 'scripts/ops/lib/risk.mjs'],
    ['.claude/**', '.claude/rules/brana-git.md'],
    ['CLAUDE.md', 'CLAUDE.md'],
    ['package.json', 'package.json'],
    ['**/.npmrc', '.npmrc'],
    ['**/.npmrc', 'functions/.npmrc'],
    ['**/CLAUDE.md', 'functions/CLAUDE.md'],
    ['**/CLAUDE.md', 'marketing/CLAUDE.md'],
    ['packages/*/package*.json', 'packages/mail/package.json'],
    ['packages/*/package*.json', 'packages/agents/package-lock.json'],
    ['packages/*/tsconfig*.json', 'packages/tech/tsconfig.json'],
  ];
  for (const [glob, sample] of SAMPLES) {
    test(`${glob} je v b.paths a vzorový soubor je B`, () => {
      assert.ok(cfg.b.paths.includes(glob), `${glob} chybí v deploy/risk.json`);
      assert.equal(level([sample], { readFile: NO_ENDPOINT }), 'B', sample);
    });
  }
  test('sousední cesty bez shody zůstávají A (CLAUDE.md jen v kořeni, .claude není .claude-x)', () => {
    assert.equal(level(['docs/platform/CLAUDE.md.bak.md'], { readFile: NO_ENDPOINT }), 'A');
    assert.equal(level(['scripts/securityx/a.mjs'], { readFile: NO_ENDPOINT }), 'A');
    assert.equal(level(['.claude-x/a.md'], { readFile: NO_ENDPOINT }), 'A');
  });
});

describe('SEC-GATE-1: soubor s endpointem je B (obsah v hlavě PR)', () => {
  test('změna souboru s onCall / onRequest / obálkou → B, i když je cesta mimo b.paths', () => {
    assert.equal(level(['functions/lib/quiz/submission.ts'], { readFile: WITH_ENDPOINT }), 'B');
    assert.equal(level(['functions/lib/site/x.ts'], { readFile: () => 'export const h = onRequest(opts, async (req, res) => {});' }), 'B');
    assert.equal(level(['modules-svc/mail/src/callables.ts'], { readFile: () => 'export const m = moduleCallable({ level: 1 });' }), 'B');
    assert.equal(level(['functions/lib/a.ts'], { readFile: () => 'export const g = onCall<Req, Res>(opts, h);' }), 'B');
  });
  test('důvod B jmenuje soubor', () => {
    const r = classifyRisk(['functions/lib/quiz/submission.ts'], cfg, { readFile: WITH_ENDPOINT });
    assert.match(r.reasons[0], /functions\/lib\/quiz\/submission\.ts obsahuje endpoint/);
  });
  test('nový export endpointu v souboru, který dosud žádný neměl → B (čte se hlava PR)', () => {
    assert.equal(level(['functions/lib/pages/new.ts'], { readFile: WITH_ENDPOINT, readBase: NO_ENDPOINT }), 'B');
  });
  test('změna souboru bez endpointu mimo b.paths → A', () => {
    assert.equal(level(['functions/lib/utils/format.ts', 'modules-svc/tech/src/findings/read.ts'], { readFile: NO_ENDPOINT }), 'A');
  });
  test('onCall jen jako součást jiného slova / v textu bez volání není endpoint', () => {
    assert.equal(level(['functions/lib/a.ts'], { readFile: () => "const onCallbackDone = 1; const s = 'onCaller';" }), 'A');
  });
  test('endpoint odstraněný z existujícího souboru → B (původní obsah měl endpoint)', () => {
    assert.equal(level(['functions/lib/a.ts'], { readFile: NO_ENDPOINT, readBase: WITH_ENDPOINT }), 'B');
  });
  test('smazaný soubor: původně s endpointem → B, původně bez → A', () => {
    assert.equal(level(['functions/lib/a.ts'], { readFile: () => null, readBase: WITH_ENDPOINT }), 'B');
    assert.equal(level(['functions/lib/a.ts'], { readFile: () => null, readBase: NO_ENDPOINT }), 'A');
    assert.equal(level(['functions/lib/a.ts'], { readFile: () => null, readBase: () => null }), 'A');
  });
  test('fail closed: chyba čtení, soubor bez možnosti zjistit původní obsah, divná odpověď čtečky → B', () => {
    assert.equal(level(['functions/lib/a.ts'], { readFile: () => { throw new Error('EACCES'); } }), 'B');
    assert.equal(level(['functions/lib/a.ts'], { readFile: NO_ENDPOINT, readBase: () => { throw new Error('boom'); } }), 'B');
    assert.equal(level(['functions/lib/a.ts'], { readFile: () => null }), 'B');
    assert.equal(level(['functions/lib/a.ts'], { readFile: () => null, readBase: () => { throw new Error('boom'); } }), 'B');
    assert.equal(level(['functions/lib/a.ts'], { readFile: () => 42 }), 'B');
    assert.match(classifyRisk(['functions/lib/a.ts'], cfg, { readFile: () => { throw new Error('EACCES'); } }).reasons[0], /fail closed/);
  });
  test('bez předané čtečky je KAŽDÝ soubor v contentScope B (pracovní strom nemusí být hlava PR)', () => {
    assert.equal(level(['functions/lib/utils/format.ts']), 'B');
    assert.match(classifyRisk(['functions/lib/utils/format.ts'], cfg).reasons[0], /nebyla předána čtečka/);
    assert.equal(level(['modules-svc/tech/src/findings/read.ts']), 'B');
    assert.equal(level(['site/src/pages/index.astro']), 'B');
    assert.equal(level(['console/src/App.tsx', 'docs/platform/a.md']), 'A', 'mimo contentScope se čtečka nechce');
  });
  test('testy v __tests__, deklarace typů a ne-kód se nečtou; kód mimo rozsah také ne', () => {
    const boom = () => { throw new Error('nemělo se číst'); };
    assert.equal(level(['functions/lib/quiz/__tests__/submission.test.ts', 'functions/lib/a.d.ts', 'functions/lib/data/x.json', 'functions/lib/README.md', 'console/src/App.tsx'], { readFile: boom }), 'A');
  });
  test('složky test/ a tests/ i *.test.ts mimo __tests__ se kompilují a nasadí → čtou se jako ostatní kód', () => {
    assert.equal(level(['functions/lib/site/tests/h.ts'], { readFile: WITH_ENDPOINT }), 'B');
    assert.equal(level(['functions/lib/site/test/h.ts'], { readFile: WITH_ENDPOINT }), 'B');
    assert.equal(level(['functions/lib/a.test.ts'], { readFile: WITH_ENDPOINT }), 'B');
    assert.equal(level(['functions/lib/site/tests/h.ts'], { readFile: NO_ENDPOINT }), 'A');
    assert.deepEqual(contentCandidates(['functions/lib/site/tests/h.ts', 'functions/lib/__tests__/a.ts'], cfg), ['functions/lib/site/tests/h.ts']);
  });
  test('obejití skrytím endpointu: import z firebase-functions, alias, HTTP tovární funkce, SSR stránka → B', () => {
    const src = (t) => ({ readFile: () => t });
    for (const t of [
      "import { onRequest as r } from 'firebase-functions/v2/https';\nexport const x = r(o, h);",
      "import * as https from 'firebase-functions';\nconst f = https.onRequest;\nexport const x = f(o, h);",
      "import { HttpsError } from 'firebase-functions/v2/https';",
      "import { https } from \"firebase-functions/v1\";",
      "const { onRequest: q } = require('firebase-functions/v2/https');",
      "const fn = require( 'firebase-functions' );",
      "export const platform_api = toolsHttp({ registry }, opts);",
      "export const h = humanToolsHttp(cfg, deps);",
      "export const h = moduleHttp(def);",
      "export const prerender = false;\nconst x = 1;",
    ]) assert.equal(level(['functions/lib/site/a.ts'], src(t)), 'B', t);
    assert.equal(level(['site/src/pages/x.astro'], src('---\nexport const prerender = false;\n---\n<p/>')), 'B');
    assert.equal(level(['site/src/pages/x.astro'], src('---\nexport const prerender = true;\n---\n<p/>')), 'A');
    assert.equal(level(['functions/lib/a.ts'], src("import { onSchedule } from 'firebase-functions/v2/scheduler';")), 'A', 'trigger není HTTP endpoint');
  });
  test('N1: import / re-export / require z __tests__, test/ a tests/ v produkčním souboru → B', () => {
    const src = (t) => ({ readFile: () => t });
    for (const t of [
      "export { h } from \"./site/__tests__/h\";",
      "import { h } from '../__tests__/h';",
      "export * from './tests/helpers';",
      "const h = require('./site/test/h');",
      "const m = await import('./__tests__/h');",
    ]) assert.equal(level(['functions/lib/index.ts'], src(t)), 'B', t);
    assert.equal(level(['functions/lib/index.ts'], src("import { latest } from './testing/latest';\nconst s = 'attests';")), 'A', 'podobná jména nejsou testovací složka');
  });
  test('contentCandidates: jen kód v rozsahu, bez duplicit; špatná konfigurace = nic', () => {
    assert.deepEqual(contentCandidates(['functions/lib/a.ts', 'functions/lib/a.ts', 'site/src/pages/x.astro', 'site/src/lib/y.ts', 'docs/a.md'], cfg), ['functions/lib/a.ts', 'site/src/pages/x.astro']);
    assert.deepEqual(contentCandidates(['functions/lib/a.ts'], {}), []);
    assert.deepEqual(contentCandidates('x', cfg), []);
  });
  test('konfigurace pravidla: neúplná nebo rozbitá = odmítnutí; classifyRisk pak vrací B', () => {
    const base = { paths: ['a'], accounts: [] };
    assert.throws(() => validateRisk({ b: { ...base, contentPatterns: ['x'] } }), /contentScope/);
    assert.throws(() => validateRisk({ b: { ...base, contentScope: ['functions/lib/**'] } }), /contentPatterns/);
    assert.throws(() => validateRisk({ b: { ...base, contentScope: ['../x'], contentPatterns: ['x'] } }), /relativní/);
    assert.throws(() => validateRisk({ b: { ...base, contentScope: ['a/**'], contentPatterns: ['('] } }), /regulární/);
    assert.equal(classifyRisk(['a.ts'], { b: { ...base, contentScope: ['a/**'], contentPatterns: ['('] } }).level, 'B');
  });
  test('deploy/risk.json má pravidlo pro endpointy (functions, moduly, SSR stránky webu)', () => {
    for (const g of ['functions/lib/**', 'modules-svc/*/src/**', 'site/src/pages/**']) assert.ok(cfg.b.contentScope.includes(g), g);
    assert.ok(cfg.b.contentPatterns.length >= 7);
  });
});

describe('kolize touches', () => {
  test('stejný soubor, složka a podsložka kolidují; sourozenci ne', () => {
    assert.ok(entriesCollide('scripts/ops/a.mjs', 'scripts/ops/a.mjs'));
    assert.ok(entriesCollide('scripts/ops', 'scripts/ops/lib/risk.mjs'));
    assert.ok(entriesCollide('scripts/ops/', 'scripts/ops/lib/risk.mjs'));
    assert.ok(entriesCollide('scripts/ops/lib/risk.mjs', 'scripts/ops'));
    assert.equal(entriesCollide('scripts/ops', 'scripts/opsx/a.mjs'), false);
    assert.equal(entriesCollide('scripts/ops/a.mjs', 'scripts/ops/b.mjs'), false);
  });
  test('glob × soubor a glob × glob', () => {
    assert.ok(entriesCollide('scripts/ops/**', 'scripts/ops/lib/risk.mjs'));
    assert.ok(entriesCollide('scripts/ops/*.mjs', 'scripts/ops/a.mjs'));
    assert.equal(entriesCollide('scripts/ops/*.mjs', 'scripts/ops/lib/a.mjs'), false);
    assert.ok(entriesCollide('scripts/**', 'scripts/ops/**'));
    assert.ok(entriesCollide('scripts/ops/**', 'scripts/ops/lib/*.mjs'));
    assert.equal(entriesCollide('scripts/ops/**', 'scripts/release/**'), false);
    assert.ok(entriesCollide('scripts/ops', 'scripts/ops/*.mjs'));
  });
  test('složka × glob s hvězdičkou v předku: kolize v obou pořadích (fail closed)', () => {
    const pairs = [['scripts/ops', 'scripts/*/lib/a.mjs'], ['functions/lib', '**/*.ts'], ['scripts', '**/a.mjs'], ['scripts/ops/lib', 'scripts/*/lib/*.mjs']];
    for (const [dir, glob] of pairs) {
      assert.ok(entriesCollide(dir, glob), `${dir} × ${glob}`);
      assert.ok(entriesCollide(glob, dir), `${glob} × ${dir}`);
      assert.ok(entriesCollide(`${dir}/`, glob), `${dir}/ × ${glob}`);
    }
    assert.equal(entriesCollide('docs', 'scripts/*/lib/a.mjs'), false);
    assert.equal(entriesCollide('scripts/ops/lib/a.mjs', 'scripts/*/b/*.mjs'), false);
    assert.equal(entriesCollide('scripts/ops/lib/a.mjs', 'scripts/ops/*.mjs'), false);
    assert.ok(entriesCollide('scripts/ops/lib/a.mjs', 'scripts/**/a.mjs'));
    assert.deepEqual(touchesCollide(['scripts/ops'], ['scripts/*/lib/a.mjs']), ['scripts/ops ↔ scripts/*/lib/a.mjs']);
  });
  test('sdílené cesty („jeden soubor na záznam“) se nepočítají', () => {
    const rec = 'docs/platform/zapojeni/Z-P2.md';
    assert.deepEqual(touchesCollide([rec], [rec]).length, 1);
    assert.deepEqual(touchesCollide([rec], [rec], { sharedA: [rec] }), []);
    assert.deepEqual(touchesCollide([rec, 'a/x.mjs'], [rec, 'b/y.mjs'], { sharedA: [rec], sharedB: [rec] }), []);
  });
  test('isSafeGlob', () => {
    for (const ok of ['a/b.mjs', 'a/', 'a/**', '.github/**']) assert.ok(isSafeGlob(ok), ok);
    for (const bad of ['', '/a', 'a/../b', '..', 'a//b', './a', 'a\\b', 'C:/x', 'a\0b', '/']) assert.equal(isSafeGlob(bad), false, bad);
  });
});

describe('c1: project root parameter', () => {
  test('loadRisk(root) reads files.risk of that root, not the code directory', () => {
    const dir = copyProject();
    const custom = { schemaVersion: 1, b: { paths: ['only/here/**'], accounts: [{ name: 'acct-x' }] } };
    writeFileSync(join(dir, 'deploy', 'risk.json'), JSON.stringify(custom));
    const c = loadRisk(dir);
    assert.equal(c.b.paths[0], 'only/here/**');
    assert.ok(c.b.paths.includes('teamwain.config.json'), 'factory control files are always added (review of PR #28)');
    assert.equal(classifyRisk(['only/here/a.md'], c).level, 'B');
    assert.equal(classifyRisk(['package.json'], c).level, 'A', 'fixture paths do not leak into another root');
    assert.deepEqual(loadRisk(FIXTURE_PROJECT).b.accounts.map((a) => a.name), ['svc-admin']);
  });
  test('loadRisk(root) rejects an invalid risk.json of that root (fail closed at load)', () => {
    const dir = copyProject();
    writeFileSync(join(dir, 'deploy', 'risk.json'), JSON.stringify({ b: { paths: [], accounts: [] } }));
    assert.throws(() => loadRisk(dir), /prázdné/);
  });
});
