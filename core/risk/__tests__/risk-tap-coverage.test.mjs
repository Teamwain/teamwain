// Parity port of upstream scripts/ops/__tests__/risk-tap-coverage.test.mjs @ f10df66 (AUDIT-BRANA-1B + BRANA-D2D5-1, #2015): every path that requires a tap (release-train data › riskB.tapPaths)
// must be risk B by path (risk data › b.paths). POUCENI(#2015): tapPaths outside b.paths = risk A → the captain would ship it without review and without a tap.
// Port: the data is the sample project (core/fixtures), the "tracked files" are the files of that project plus a sample path per glob; a real project guards its own data the same way.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { classifyRisk, loadRisk } from '#core/risk/risk.mjs';
import { globToRegExp } from '#core/gate/gate-risk.mjs';
import { trainConfig } from '#core/fixtures/train-config.mjs';
import { FIXTURE_PROJECT } from '#core/fixtures/project.mjs';

const risk = loadRisk(FIXTURE_PROJECT);
const tapPaths = trainConfig().riskB.tapPaths;
// Path rules only: without both content fields validateContentRule passes; with one of them it throws and everything is B (fail closed, nothing guarded).
const pathOnly = { ...risk, b: { ...risk.b, contentScope: undefined, contentPatterns: undefined } };
const byPath = (f) => classifyRisk([f], pathOnly).level;
const tapRes = tapPaths.map((g) => ({ g, re: globToRegExp(g) }));

/** Sample path for a glob: `**\/` → `x/`, trailing `/**` → `/x.ts`, `*` → `x`. Strings only, never read. */
const sampleFor = (g) => g.replace(/\/\*\*$/, '/x.ts').replace(/\*\*\//g, 'x/').replace(/\*/g, 'x');

/** Relative file paths of the sample project (stands in for `git ls-files`). */
function projectFiles(dir = FIXTURE_PROJECT) {
  return readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? projectFiles(join(dir, n)) : [relative(FIXTURE_PROJECT, join(dir, n))]));
}

describe('AUDIT-BRANA-1B: b.paths ⊇ riskB.tapPaths', () => {
  test('tapPaths is a non-empty list of globs', () => {
    assert.ok(Array.isArray(tapPaths) && tapPaths.length > 0);
  });
  test('every tracked file matching tapPaths is B by path', () => {
    const files = [...projectFiles(), ...tapPaths.map(sampleFor)];
    const tapFiles = files.filter((f) => tapRes.some(({ re }) => re.test(f)));
    assert.ok(tapFiles.length > 0, 'no tracked file matches tapPaths — test would guard nothing');
    const uncovered = tapFiles.filter((f) => byPath(f) !== 'B');
    const patterns = [...new Set(uncovered.map((f) => tapRes.find(({ re }) => re.test(f)).g))];
    assert.deepEqual(uncovered, [], `${uncovered.length} files / ${patterns.length} tapPaths patterns are risk A: ${patterns.join(', ')}`);
  });
  test('every tapPaths pattern has a sample path that is B by path', () => {
    const uncovered = tapPaths.filter((g) => {
      const s = sampleFor(g);
      assert.ok(globToRegExp(g).test(s), `sample ${s} must match ${g}`);
      return byPath(s) !== 'B';
    });
    assert.deepEqual(uncovered, [], `${uncovered.length} tapPaths patterns are risk A: ${uncovered.join(', ')}`);
  });
  test('self-test: a path outside tapPaths and b.paths is A', () => {
    const f = 'docs/some/unlisted/page.md';
    assert.ok(!tapRes.some(({ re }) => re.test(f)));
    assert.equal(byPath(f), 'A');
  });
});

// BRANA-D2D5-1 (#2199): test configs and gate checks need Chat review (B by path) and the owner's tap (tapPaths).
// POUCENI(#2199): a risk-A PR could narrow the test set (jest/vitest config) or weaken the gate's own checks (scripts/checks, local-checks, scripts/lib) → green gate meant nothing.
// Port: the "tracked files" are the files of the sample project plus one sample path per gate group (a real project guards its own tree the same way).
const gateFileRe = /(^|\/)(jest|vitest)\.config\.[^/]+$|^scripts\/checks\/[^/]+$|^scripts\/local-checks\.mjs$|^scripts\/lib\/[^/]+\.mjs$/;
const GATE_SAMPLES = ['jest.config.js', 'site/vitest.config.ts', 'scripts/checks/test-guard.mjs', 'scripts/local-checks.mjs', 'scripts/lib/gate-status.mjs', 'scripts/lib/other-check.mjs'];
/** Files from the list that are not both B by path and matched by tapPaths (injectable lists → mutation self-test). */
const gateGaps = (files, bPaths, taps) => {
  const cfg = { ...pathOnly, b: { ...pathOnly.b, paths: bPaths } };
  const res = taps.map((g) => globToRegExp(g));
  return files.filter((f) => classifyRisk([f], cfg).level !== 'B' || !res.some((re) => re.test(f)));
};

describe('BRANA-D2D5-1: test configs and gate checks are B and tap', () => {
  const gateFiles = [...new Set([...projectFiles(), ...GATE_SAMPLES].filter((f) => gateFileRe.test(f)))];
  // parity: tracked gate files exist in every group (config, scripts/checks, local-checks, scripts/lib)
  test('gate files exist in every group (config, scripts/checks, local-checks, scripts/lib)', () => {
    for (const re of [/jest\.config\./, /vitest\.config\./, /^scripts\/checks\//, /^scripts\/local-checks\.mjs$/, /^scripts\/lib\//]) {
      assert.ok(gateFiles.some((f) => re.test(f)), `no file for ${re}`);
    }
  });
  test('every such file is B by path and in tapPaths', () => {
    assert.deepEqual(gateGaps(gateFiles, risk.b.paths, tapPaths), []);
  });
  test('mutation: removing a pattern from b.paths or tapPaths opens a gap', () => {
    for (const g of ['**/jest.config.*', '**/vitest.config.*', 'scripts/checks/**', 'scripts/local-checks.mjs', 'scripts/lib/**']) {
      const inB = risk.b.paths.includes(g); const inTap = tapPaths.includes(g);
      assert.ok(inTap, `${g} missing in tapPaths`);
      assert.ok(gateGaps(gateFiles, risk.b.paths, tapPaths.filter((p) => p !== g)).length > 0, `tapPaths without ${g} must leave a gap`);
      if (inB) assert.ok(gateGaps(gateFiles, risk.b.paths.filter((p) => p !== g), tapPaths).length > 0, `b.paths without ${g} must leave a gap`);
    }
  });
});
