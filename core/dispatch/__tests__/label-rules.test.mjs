// T2l2 (new in the port): the label rules are project data (`dispatch.label`); invalid data is an exception, absent data blocks every opusOnly path (fail closed). No network.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_LABEL_RULES, factoryLabelProblems, humanGatePath, labelRulesOf, modelOnlyPath } from '../label-rules.mjs';

const OPUS = ['secure/**', 'server/**'];

describe('labelRulesOf', () => {
  test('absent / empty data → no patterns, no canary', () => {
    for (const r of [labelRulesOf(undefined), labelRulesOf({}), DEFAULT_LABEL_RULES]) {
      assert.deepEqual([...r.humanPatterns, ...r.modelOnlyPatterns, ...r.ruleFiles], []);
      assert.equal(r.canary, null);
    }
  });
  test('patterns compile to globs', () => {
    const r = labelRulesOf({ humanPatterns: ['secure/**'], modelOnlyPatterns: ['server/**'] });
    assert.ok(humanGatePath('secure/a.json', r));
    assert.ok(!humanGatePath('server/a.json', r));
    assert.ok(modelOnlyPath('server/a.json', r));
    assert.ok(!modelOnlyPath('src/a.ts', r));
  });
  test('invalid shapes throw (fail closed)', () => {
    for (const bad of [{ humanPatterns: 'x' }, { humanPatterns: [''] }, { modelOnlyPatterns: [1] }, { ruleFiles: {} }, { canary: 'x' }, { canary: { label: 'c' } },
      { canary: { label: 'c', file: 'f', author: 'a', refs: 0, lineRe: 'x', branchRe: 'y' } }, { canary: { label: 'c', file: 'f', author: 'a', refs: 1, lineRe: '(', branchRe: 'y' } }]) {
      assert.throws(() => labelRulesOf(bad), /dispatch config/, JSON.stringify(bad));
    }
  });
  test('a valid canary compiles its regexes', () => {
    const r = labelRulesOf({ canary: { label: 'canary', file: '.github/c.yml', author: 'bot', refs: 1, lineRe: '^x$', branchRe: '^canary/' } });
    assert.ok(r.canary.lineRe.test('x') && r.canary.branchRe.test('canary/1'));
  });
});

describe('factoryLabelProblems', () => {
  test('without rules every opusOnly path blocks the label; other paths do not', () => {
    assert.equal(factoryLabelProblems(['server/a.mjs'], OPUS).length, 1);
    assert.deepEqual(factoryLabelProblems(['src/a.mjs'], OPUS), []);
  });
  test('model-only paths do not block, human gates do, rule files always do', () => {
    const r = labelRulesOf({ humanPatterns: ['secure/**'], modelOnlyPatterns: ['server/**'], ruleFiles: ['rules/label.md'] });
    assert.deepEqual(factoryLabelProblems(['server/a.mjs'], OPUS, r), []);
    assert.equal(factoryLabelProblems(['secure/a.mjs'], OPUS, r).length, 1);
    assert.equal(factoryLabelProblems(['rules/label.md', 'src/a.ts'], OPUS, r).length, 1);
  });
  test('unreadable opusOnlyTouches → fail closed', () => {
    for (const bad of [null, undefined, []]) assert.equal(factoryLabelProblems(['src/a.ts'], bad).length, 1);
  });
});
