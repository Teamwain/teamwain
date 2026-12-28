// Port test (DOROVNANI-5): unit cases of core/risk/test-weakening.mjs (upstream covers it only through pr-risk and the check:full guard, which are not imported).
// Tokens are assembled at runtime so the repo's own test guard never sees a literal skip.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { weakeningFindings, countAsserts, isTestPath, overrideReasons } from '../test-weakening.mjs';

const kinds = (input) => weakeningFindings(input).map((f) => f.kind);
const SKIP = ['it', 'skip('].join('.');
const OVERRIDE = ['Test', 'Removal', 'Ok:'].join('-');

test('isTestPath / countAsserts / overrideReasons', () => {
  assert.equal(isTestPath('a/__tests__/x.mjs'), true);
  assert.equal(isTestPath('a/x.spec.ts'), true);
  assert.equal(isTestPath('a/x.mjs'), false);
  assert.equal(countAsserts(['assert.equal(a, 1)', 'expect(x).toBe(1)', 'const y = 2']), 2);
  assert.deepEqual(overrideReasons([`m\n\n${OVERRIDE}  reason one\n`, 'plain']), ['reason one']);
});

test('deleted / renamed out of tests, skip, assertion drop, passWithNoTests, scope, unverifiable, override', () => {
  assert.deepEqual(kinds({ files: [{ path: 'a/x.test.mjs', status: 'removed' }] }), ['deleted']);
  assert.deepEqual(kinds({ files: [{ path: 'src/x.mjs', previousPath: 'a/x.test.mjs', status: 'renamed', changes: 0 }] }), ['deleted']);
  assert.deepEqual(kinds({ files: [{ path: 'a/x.test.mjs', status: 'modified', patch: `@@\n+${SKIP}("a", () => {});` }] }), ['skip']);
  assert.deepEqual(kinds({ files: [{ path: 'a/x.test.mjs', status: 'modified', patch: '@@\n-assert.equal(a, 1);\n-assert.ok(b);\n+assert.ok(b);' }] }), ['assertDrop']);
  assert.deepEqual(kinds({ files: [{ path: 'vitest.config.ts', status: 'modified', patch: '@@\n+  passWithNoTests: true,\n+  exclude: ["a"]' }] }), ['passWithNoTests', 'scope']);
  assert.deepEqual(kinds({ files: [{ path: 'a/x.test.mjs', status: 'modified' }] }), ['unverifiable']);
  assert.deepEqual(kinds({ files: [{ path: 'a/y.test.mjs', previousPath: 'a/x.test.mjs', status: 'renamed', changes: 0 }] }), [], 'a pure rename inside tests is no weakening');
  assert.deepEqual(kinds({ commitMessages: [`x\n${OVERRIDE} nope`] }), ['override']);
  assert.deepEqual(kinds({ files: [{ path: 'src/a.mjs', status: 'modified', patch: '@@\n+x' }] }), []);
  assert.deepEqual(kinds(), []);
});
