// Ported from <upstream> scripts/ops/__tests__/self-check.test.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// EFEKT-1-SELF-CHECK (#1145): the plan of the checks before the REPORT. Pure function, no IO. Product folder names (admin, modules-functions) are replaced
// by neutral ones (ui, mods); the renamed tests are mapped in docs/testy-parita-aliasy.json. The product plan data is in examples/ (examples test below).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { docsSkipProblems, literalPathProblems, planChecks } from '../self-check-plan.mjs';

const dirs = new Set(['scripts/deploy/__tests__', 'scripts/release/__tests__', 'scripts/ops/__tests__']);
const DATA = {
  appDirs: ['ui', 'svc'],
  suites: [
    { id: 'tests:scripts/deploy/__tests__', when: ['deploy/', 'scripts/deploy/'], testDir: 'scripts/deploy/__tests__' },
    { id: 'tests:scripts/release/__tests__', when: ['scripts/release/', '.github/workflows/'], testDir: 'scripts/release/__tests__' },
    { id: 'agent-eval-report', when: ['mods/', 'svc/src/agents/'], label: 'Agent Eval report (bez --write)', bin: 'node', args: ['mods/eval/cli.mjs', 'report'], onFail: 'Reporty se liší' },
    { id: 'agent-eval-gate', when: ['mods/', 'svc/src/agents/'], label: 'Agent Eval brána', bin: 'node', args: ['tools/eval-gate.mjs'] },
  ],
  literalPaths: { roots: ['docs', 'scripts'], extensions: ['md', 'mjs'] },
  docsVerify: { requires: '../app-repo', steps: [{ id: 'docs-sync', label: 'docs-sync', bin: 'node', args: ['../app-repo/docs-sync.js'] }] },
};
const opts = (o = {}) => ({ data: DATA, testDirs: (d) => dirs.has(d), testFiles: (d) => [`${d}/a.test.mjs`], ...o });
const ids = (plan) => plan.map((p) => p.id);

describe('planChecks', () => {
  test('(a) jen ui/** → local-checks + app testy', () => {
    const p = ids(planChecks([['ui', 'src', 'x.ts'].join('/')], opts()));
    assert.ok(p.includes('local-checks') && p.includes('npm-test:ui'));
    assert.ok(!p.some((i) => i.startsWith('agent-eval')));
  });
  test('(b) deploy/credentials.json → deploy testy', () => {
    assert.ok(ids(planChecks(['deploy/credentials.json'], opts())).includes('tests:scripts/deploy/__tests__'));
  });
  test('(c) mods/analytics/** → Agent Eval', () => {
    const p = ids(planChecks(['mods/analytics/x.ts'], opts()));
    assert.ok(p.includes('agent-eval-report') && p.includes('agent-eval-gate'));
    const rep = planChecks(['mods/analytics/x.ts'], opts()).find((i) => i.id === 'agent-eval-report');
    assert.ok(!rep.args.includes('--write'));
  });
  test('release a workflow → release testy; změna v scripts/ops → ops testy', () => {
    assert.ok(ids(planChecks(['.github/workflows/a.yml'], opts())).includes('tests:scripts/release/__tests__'));
    assert.ok(ids(planChecks([['scripts', 'ops', 'lib', 'x.mjs'].join('/')], opts())).includes('tests:scripts/ops/__tests__'));
  });
  test('(d) tříslovný [docs-skip] → ❌, pětislovný → ✅', () => {
    assert.equal(docsSkipProblems(['X [docs-skip] jen tři slova']).length, 1);
    assert.equal(docsSkipProblems(['X [docs-skip] důvod má celkem pět slov']).length, 0);
    const item = planChecks(['a.md'], opts({ subjects: ['[docs-skip] tři slova tady'] })).find((i) => i.id === 'docs-skip');
    assert.equal(item.problems.length, 1);
  });
  test('(e) bez ../example-mobile → docs-sync přeskočen, ne ❌', () => {
    const item = planChecks(['a.md'], opts()).find((i) => i.id === 'docs-sync');
    assert.equal(item.kind, 'skip');
    assert.match(item.note, /chybí APP repo/);
    assert.equal(planChecks(['a.md'], opts({ hasDocsVerify: true })).find((i) => i.id === 'docs-sync').kind, 'run');
  });
  test('mutace: bez pravidla (c) deploy/** by deploy testy nevznikly', () => {
    assert.ok(!ids(planChecks([['docs', 'a.md'].join('/')], opts())).includes('tests:scripts/deploy/__tests__'));
  });
});

describe('literalPathProblems (f)', () => {
  // Cesty se skládají za běhu, aby samotný test neprošel kontrolou doslovných cest jako smyšlený literál.
  const real = ['docs', 'platform', 'routines.md'].join('/');
  const fake = ['docs', 'x.md'].join('/');
  const exists = (p) => p === real;
  const lp = DATA.literalPaths;
  test('smyšlená cesta → ❌', () => assert.equal(literalPathProblems([`const p = "${fake}";`], exists, lp).length, 1));
  test('existující cesta → ✅', () => assert.equal(literalPathProblems([`read("${real}")`], exists, lp).length, 0));
});
