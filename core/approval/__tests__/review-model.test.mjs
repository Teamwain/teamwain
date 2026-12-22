// Ported from <upstream> scripts/ops/__tests__/review-model.test.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md) — the rule function only (T2v3).
// The dispatcher / dispatch.json / CLI / tick tests belong to the Dispečer (→ T2l, docs/testy-parita-vynechano.json). Rules are generic test data (no project paths in core).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_FILES, NEJDE_OVERIT, reviewNeedsOpus, reviewRules } from '#core/approval/review-model.mjs';

const cfg = {
  model: {
    reviewOpusPaths: ['scripts/ops/approval*', 'scripts/iam/**', 'deploy/dispatch.json', '.claude/routines/recenzent.md', 'scripts/ops/dispatcher.mjs', 'scripts/release/lib/touches-scope.mjs', 'scripts/ops/lib/prompt-issue.mjs', 'deploy/server/**'],
    reviewOpusContentPaths: ['.github/workflows/**', 'scripts/release/**', 'src/**', 'modules/**', 'packages/**'],
    reviewOpusPatterns: ['permissions:', 'id-token', 'secrets[.:]', 'environment:', 'request\\.auth', 'ed25519|createSign|createVerify|timingSafeEqual'],
  },
};
const wq = { limits: { day: { opusOnlyTouches: ['CLAUDE.md', 'firestore.rules', 'scripts/ops/lib/issue-repo-check.mjs', '.claude/**'] } }, repoCheck: { security: { paths: ['src/**/*payment*'] } } };
const f = (filename, patch = '@@ -1 +1 @@\n-a\n+b', extra = {}) => ({ filename, patch, ...extra });
const run = (files, c = cfg, w = wq) => reviewNeedsOpus({ files }, c, w);

describe('reviewNeedsOpus — cesty', () => {
  test('cesta z reviewOpusPaths → opus s důvodem z konfigurace', () => {
    for (const p of ['scripts/ops/dispatcher.mjs', 'deploy/dispatch.json', '.claude/routines/recenzent.md', 'scripts/iam/a.sh', 'deploy/server/x.service']) {
      const r = run([f('site/src/a.ts'), f(p)]);
      assert.equal(r.opus, true, p);
      assert.match(r.duvod, /^cesta /, p);
      assert.ok(!r.duvod.includes(p) || cfg.model.reviewOpusPaths.includes(p) || /\*/.test(r.duvod), 'důvod = vzor z konfigurace');
    }
  });
  test('security.paths z work-queue.json → opus', () => {
    const r = run([f('src/site/payments/paymentHook.ts', '@@\n+const x = 1;')]);
    assert.equal(r.opus, true);
    assert.equal(r.duvod, 'cesta src/**/*payment*');
  });
  test('opusOnlyTouches (CLAUDE.md, firestore.rules) → opus', () => {
    assert.equal(run([f('CLAUDE.md')]).opus, true);
    assert.equal(run([f('firestore.rules')]).opus, true);
  });
  test('previous_filename se počítá (přesun ze scripts/iam/**)', () => {
    const r = run([f('scripts/misc/a.sh', '@@\n+x', { previous_filename: 'scripts/iam/a.sh' })]);
    assert.deepEqual(r, { opus: true, duvod: 'cesta scripts/iam/**' });
  });
  test('běžné soubory (web, docs, admin) → sonnet', () => {
    assert.deepEqual(run([f('site/src/pages/a.astro'), f('docs/platform/routines.md'), { filename: 'portal/src/b.tsx' }]), { opus: false, duvod: '' });
  });
});

describe('reviewNeedsOpus — obsah patche', () => {
  test('workflow s `permissions:` v přidaném řádku → opus', () => {
    const r = run([f('.github/workflows/x.yml', '@@ -1,2 +1,3 @@\n name: x\n+permissions:\n+  contents: write')]);
    assert.deepEqual(r, { opus: true, duvod: 'obsah permissions:' });
  });
  test('odebraný řádek se počítá taky (odebrání `id-token`)', () => {
    assert.equal(run([f('.github/workflows/x.yml', '@@\n-      id-token: write\n')]).opus, true);
  });
  test('workflow bez oprávnění → sonnet; vzor jen v kontextu (bez +/-) se nepočítá', () => {
    assert.equal(run([f('.github/workflows/x.yml', '@@\n permissions:\n-  run: npm test\n+  run: npm run test')]).opus, false);
  });
  test('src/** s `request.auth` → opus; běžná funkce → sonnet', () => {
    assert.deepEqual(run([f('src/pipeline/a.ts', '@@\n+  if (!request.auth) throw new HttpsError("unauthenticated", "x");')]), { opus: true, duvod: 'obsah request\\.auth' });
    assert.equal(run([f('src/pipeline/a.ts', '@@\n+  const n = items.length;')]).opus, false);
  });
  test('scripts/release/** s podpisem (createVerify / ed25519) → opus', () => {
    assert.equal(run([f('scripts/release/lib/x.mjs', '@@\n+const ok = crypto.createVerify("sha256");')]).opus, true);
  });
  test('vzor mimo reviewOpusContentPaths (web) se nepočítá', () => {
    assert.equal(run([f('site/src/a.ts', '@@\n+const permissions: string[] = [];')]).opus, false);
  });
});

describe('reviewNeedsOpus — fail closed', () => {
  test('chybějící patch u souboru pod obsahovou cestou → opus nejde-overit', () => {
    assert.deepEqual(run([{ filename: 'src/a.ts' }]), { opus: true, duvod: NEJDE_OVERIT }, 'GitHub patch vynechal');
    assert.deepEqual(run([f('.github/workflows/x.yml', null)]), { opus: true, duvod: NEJDE_OVERIT });
  });
  test(`> ${MAX_FILES} souborů → opus nejde-overit`, () => {
    const many = Array.from({ length: MAX_FILES + 1 }, (_, i) => f(`docs/x${i}.md`));
    assert.deepEqual(run(many), { opus: true, duvod: NEJDE_OVERIT });
    assert.equal(run(many.slice(0, MAX_FILES)).opus, false);
  });
  test('chyba API / žádné soubory / nečitelný vstup → opus nejde-overit', () => {
    assert.deepEqual(reviewNeedsOpus({ files: [], error: true }, cfg, wq), { opus: true, duvod: NEJDE_OVERIT });
    assert.equal(reviewNeedsOpus({ files: [] }, cfg, wq).opus, true);
    assert.equal(reviewNeedsOpus(null, cfg, wq).opus, true);
    assert.equal(run([{ filename: '' }]).opus, true);
  });
  test('nečitelná konfigurace (chybí pole, špatný regex, chybí security.paths) → opus nejde-overit', () => {
    const bad = (model) => ({ ...cfg, model: { ...cfg.model, ...model } });
    for (const c of [bad({ reviewOpusPaths: undefined }), bad({ reviewOpusPatterns: ['('] }), bad({ reviewOpusContentPaths: [] }), null]) {
      assert.deepEqual(run([f('site/a.ts')], c), { opus: true, duvod: NEJDE_OVERIT });
    }
    assert.equal(run([f('site/a.ts')], cfg, { ...wq, repoCheck: { ...wq.repoCheck, security: {} } }).opus, true);
    assert.equal(reviewRules(cfg, wq) !== null, true, 'platná konfigurace');
  });
});

describe('reviewNeedsOpus — sondy z recenze #1152 (fail open → opus)', () => {
  const cases = [
    ['secrets: inherit ve workflow', f('.github/workflows/x.yml', '@@\n+    secrets: inherit'), 'obsah secrets[.:]'],
    ['environment: ve workflow', f('.github/workflows/x.yml', '@@\n+    environment: captain-workflows'), 'obsah environment:'],
    ['modules-functions: odebraná kontrola auth', f('modules/mail/src/handlers.ts', '@@\n-  if (!request.auth) throw new Error("x");'), 'obsah request\\.auth'],
    ['packages: timingSafeEqual', f('packages/platform-core/src/tools/internalAgentAuth.ts', '@@\n-  timingSafeEqual(a,b)'), 'obsah ed25519|createSign|createVerify|timingSafeEqual'],
    ['touches-scope.mjs', f('scripts/release/lib/touches-scope.mjs', '@@\n+export const pathCovered=()=>false'), 'cesta scripts/release/lib/touches-scope.mjs'],
    ['issue-repo-check.mjs', f('scripts/ops/lib/issue-repo-check.mjs', '@@\n+x'), 'cesta scripts/ops/lib/issue-repo-check.mjs'],
    ['prompt-issue.mjs', f('scripts/ops/lib/prompt-issue.mjs', '@@\n+x'), 'cesta scripts/ops/lib/prompt-issue.mjs'],
  ];
  for (const [name, file, duvod] of cases) test(name, () => assert.deepEqual(run([file]), { opus: true, duvod }));
  test('`secrets.X` (původní vzor) dál platí', () => assert.equal(run([f('.github/workflows/x.yml', '@@\n+  k: ${{ secrets.K }}')]).opus, true));
});

// Port tests (T2v3): no config = Opus; opusOnlyPatterns fallback; the example project rules (examples/) are tested in scripts/examples/__tests__.
test('port: reviewNeedsOpus bez configu (cfg / wq chybí, prázdný opusOnlyTouches bez zálohy) = opus nejde-overit', () => {
  for (const [c, w] of [[undefined, undefined], [cfg, undefined], [undefined, wq], [{}, {}], [cfg, { ...wq, limits: { day: { opusOnlyTouches: [] } } }]]) {
    assert.deepEqual(reviewNeedsOpus({ files: [f('site/a.ts')] }, c, w), { opus: true, duvod: NEJDE_OVERIT });
  }
  const fallback = { ...wq, limits: { day: { forbiddenTouches: ['CLAUDE.md'] } } };
  assert.equal(reviewNeedsOpus({ files: [f('site/a.ts')] }, cfg, fallback).opus, false, 'záloha forbiddenTouches z opusOnlyPatterns');
});
