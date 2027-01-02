// Risk classification (A/B), touches collisions and the PR risk gate — node --test, no network, sample project from core/fixtures.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyRisk, contentCandidates, entriesCollide, IMPLIED_TOUCHES, impliedTouches, forbiddenTouches, isSafeGlob, loadRisk, touchesCollide, validateRisk } from '#core/risk/risk.mjs';
import { applyRiskGate, loadRiskConfig, riskGate, riskTag } from '#core/risk/pr-risk.mjs';
import { FIXTURE_PROJECT } from '#core/fixtures/project.mjs';

const cfg = loadRisk(FIXTURE_PROJECT);
const clean = { readFile: () => 'const a = 1', readBase: () => null };
const level = (files, opts) => classifyRisk(files, cfg, { ...clean, ...opts }).level;

test('loadRisk reads files.risk of the project root and validates it', () => {
  assert.ok(cfg.b.paths.length > 0);
  assert.throws(() => validateRisk({ b: { paths: [], accounts: [] } }), /nesmí být prázdné/);
  assert.throws(() => validateRisk({ b: { paths: ['../x'], accounts: [] } }), /bez „..“/);
});

test('A for non-sensitive paths, B for sensitive paths', () => {
  assert.equal(level(['src/ui/button.js', 'docs/a.md']), 'A');
  assert.equal(level(['src/ui/button.js', '.github/workflows/x.yml']), 'B');
  assert.equal(level(['deploy/risk.json']), 'B');
});

test('fail closed: empty list, odd paths, broken config = B', () => {
  assert.equal(level([]), 'B');
  assert.equal(level(['../etc/passwd']), 'B');
  assert.equal(level(['src/*.js']), 'B');
  assert.equal(classifyRisk(['a.js'], null).level, 'B');
});

test('content rule: a file carrying an endpoint is B only when its content says so (missing reader = B)', () => {
  const readFile = (p) => (p === 'api/x.js' ? 'export const a = handler(req)' : 'export const a = 1');
  assert.equal(level(['api/x.js'], { readFile }), 'B');
  assert.equal(level(['api/y.js'], { readFile }), 'A');
  assert.equal(classifyRisk(['api/y.js'], cfg).level, 'B');
  assert.deepEqual(contentCandidates(['api/y.js', 'docs/a.md', 'api/__tests__/y.test.js'], cfg), ['api/y.js']);
});

test('functionsByAccount marks B for a configured account and fails closed on a wrong shape', () => {
  assert.equal(level(['src/a.js'], { functionsByAccount: { 'svc-admin': ['fnA'] } }), 'B');
  assert.equal(level(['src/a.js'], { functionsByAccount: { other: ['fnA'] } }), 'A');
  assert.equal(level(['src/a.js'], { functionsByAccount: [] }), 'B');
});

test('touches collisions: file, folder, glob', () => {
  assert.equal(entriesCollide('src/a.js', 'src/a.js'), true);
  assert.equal(entriesCollide('src/', 'src/a.js'), true);
  assert.equal(entriesCollide('src/**', 'docs/a.md'), false);
  assert.equal(touchesCollide(['core/**'], ['core/x.js']).length > 0, true);
  assert.equal(isSafeGlob('/abs'), false);
});

test('loadRiskConfig returns null on a read error; riskGate honours requireTap and tapApproved', () => {
  assert.equal(loadRiskConfig(() => { throw new Error('x'); }), null);
  assert.equal(riskGate({ risk: { level: 'B', reasons: ['r'] }, requireTap: true }).ok, false);
  assert.equal(riskGate({ risk: { level: 'B', reasons: ['r'] }, requireTap: true, tapApproved: true }).ok, true);
  assert.equal(riskGate({ risk: { level: 'A' }, planRisk: 'B' }).ok, false);
  assert.equal(riskTag({ risk: 'A' }), 'riziko A');
  assert.equal(riskTag({}), 'riziko B');
});

test('applyRiskGate defers B PRs when requireTap is set', () => {
  const r = applyRiskGate([{ number: 1, risk: 'A' }, { number: 2, risk: 'B' }], { riskB: { requireTap: true } });
  assert.deepEqual(r.kept.map((p) => p.number), [1]);
  assert.deepEqual(r.deferred.map((p) => [p.number, p.kind]), [[2, 'risk-b']]);
  assert.equal(applyRiskGate([{ number: 3, risk: 'B' }], {}).kept.length, 1);
});

// T2r1: VETO-B2-4 (#1009) in applyRiskGate, Parity port of upstream <upstream> scripts/release/lib/pr-risk.mjs @ f10df66ff0732660f2eca10cd23e7910af356701: a signed veto hint passes, a waiting veto defers with its own kind, never to the tap request.
test('applyRiskGate: bVetoHint → slot; vetoWait → odloženo s kind veto-wait (ne risk-b); bez příznaku riziko B čeká na klepnutí', () => {
  const cfg = { riskB: { requireTap: true } };
  const r = applyRiskGate([{ n: 1, risk: 'B', bVetoHint: true }, { n: 2, risk: 'B', vetoWait: 'čeká na podpis' }, { n: 3, risk: 'B' }, { n: 4, risk: 'A' }], cfg);
  assert.deepEqual(r.kept.map((p) => p.n), [1, 4]);
  assert.deepEqual(r.deferred.map((p) => [p.n, p.kind]), [[2, 'veto-wait'], [3, 'risk-b']]);
  assert.match(r.deferred[0].reason, /čeká na veto B2 \(čeká na podpis\)/);
  assert.deepEqual(applyRiskGate([{ n: 5, risk: 'B' }], {}).deferred, [], 'bez requireTap nic nefiltruje');
});

test('#1453: sensitive paths match case-insensitively; a case-only difference is B with a reason; exact A paths stay A', () => {
  const reasons = (files) => classifyRisk(files, cfg, clean).reasons.join(' | ');
  assert.equal(level(['.GitHub/workflows/x.yml']), 'B');
  assert.match(reasons(['.GitHub/workflows/x.yml']), /liší jen velikostí písmen/);
  assert.equal(level(['Deploy/risk.json']), 'B');
  const dup = classifyRisk(['src/ui/a.js', 'src/ui/A.js'], cfg, clean);
  assert.equal(dup.level, 'B');
  assert.match(dup.reasons.join(' '), /liší jen velikostí písmen/);
  assert.equal(level(['src/ui/button.js']), 'A');
  assert.doesNotMatch(reasons(['deploy/risk.json']), /liší jen velikostí/);
});

test('#1255: forbiddenTouches and entriesCollide(ignoreCase) ignore letter case; CLAUDE.md by name in any case', () => {
  assert.equal(entriesCollide('Scripts/IAM/x.mjs', 'scripts/iam/x.mjs'), false);
  assert.equal(entriesCollide('Scripts/IAM/x.mjs', 'scripts/iam/x.mjs', { ignoreCase: true }), true);
  assert.equal(forbiddenTouches(['Scripts/IAM/x.mjs'], ['scripts/iam/**']).length, 1);
  assert.equal(forbiddenTouches(['docs/claude.md']).length, 1);
  assert.equal(forbiddenTouches(['src/app.js'], ['scripts/iam/**']).length, 0);
});

test('DLUH-135: implied touches are empty (mechanism kept); a change of the same file still collides, shared does not unblock', () => {
  assert.deepEqual(IMPLIED_TOUCHES, []);
  assert.deepEqual(impliedTouches(['a/x.ts']), []);
  assert.deepEqual(touchesCollide(['pkg/a.ts'], ['pkg/b.ts']), []);
  assert.ok(touchesCollide(['pkg/a.ts'], ['pkg/a.ts']).length > 0);
  assert.deepEqual(touchesCollide(['pkg/a.ts'], ['pkg/a.ts'], { sharedA: ['pkg/a.ts'], sharedB: ['pkg/a.ts'] }), []);
});

test('slop.json, docs-checks a docs-sync → B', () => {
  // DOKUMENTY-ZAMEK-1: relaxing documentation rules is sensitive; the paths come from the project's risk file (here added to the sample).
  const withDocsRules = { ...cfg, b: { ...cfg.b, paths: [...cfg.b.paths, 'deploy/slop.json', 'scripts/docs-checks/**', 'scripts/docs-sync/**'] } };
  for (const f of ['deploy/slop.json', 'scripts/docs-checks/slop-guard.js', 'scripts/docs-sync/pre-push']) {
    assert.equal(classifyRisk([f], withDocsRules, clean).level, 'B', f);
  }
});

test('(a)(b) jiná velikost písmen v citlivé cestě = B', () => {
  const up = (p) => p.replace(/^[a-z]/, (c) => c.toUpperCase());
  assert.equal(level([up('deploy/risk.json')]), 'B');
  assert.equal(level(['.GitHub/workflows/x.yml']), 'B');
  assert.match(classifyRisk(['.GitHub/workflows/x.yml'], cfg, clean).reasons.join(' '), /liší jen velikostí písmen/);
});

test('(c) dvě cesty lišící se jen velikostí = B s důvodem', () => {
  const r = classifyRisk(['site/src/a.ts', 'site/src/A.ts'], cfg, clean);
  assert.equal(r.level, 'B');
  assert.match(r.reasons.join(' '), /liší jen velikostí písmen/);
});

test('(e) běžná cesta se správnou velikostí zůstává A, přesná citlivá bez falešné pojistky', () => {
  assert.equal(level(['docs/platform/x.md']), 'A');
  assert.doesNotMatch(classifyRisk(['deploy/risk.json'], cfg, clean).reasons.join(' '), /liší jen velikostí/);
});

test('DLUH-135: změna jádra už implicitně nekoliduje; stejný soubor jádra koliduje dál', () => {
  const core = 'packages/platform-core/src/agents';
  assert.deepEqual(IMPLIED_TOUCHES, []);
  assert.deepEqual(touchesCollide([`${core}/a.ts`], [`${core}/b.ts`]), []);
  assert.ok(touchesCollide([`${core}/a.ts`], [`${core}/a.ts`]).length > 0);
  assert.ok(touchesCollide(['packages/**'], [`${core}/a.ts`]).length > 0);
  assert.deepEqual(touchesCollide([`${core}/a.ts`], [`${core}/a.ts`], { sharedA: [`${core}/a.ts`], sharedB: [`${core}/a.ts`] }), []);
});
