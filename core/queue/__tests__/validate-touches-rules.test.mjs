// T2l2: wiring of `touchesRuleErrors` (touches-rules.mjs, T2l1b) into `validateIssue`. The trust closure and rules are passed explicitly (no I/O besides the sample project).
// Parity: upstream touches-rules.test.mjs asserted "(also through validateIssue)" - the pure traps are tested in core/dispatch/__tests__/touches-rules.test.mjs.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { loadProjectFile } from '#core/config/index.mjs';
import { validateIssue } from '../prompt-issue.mjs';
import { FIXTURE_PROJECT } from '#core/fixtures/project.mjs';
import { base, body } from './parity-helpers.mjs';

const rules = loadProjectFile('dispatch', FIXTURE_PROJECT).touchesRules;
const TRAIN = rules.trainFiles[0];
const GUARDED = 'core/dispatch/dispatcher.mjs';
const closure = [GUARDED];
const issue = (touches) => body({ meta: { touches } });
const errs = (touches, opts = {}) => validateIssue(issue(touches), base, { touchesRules: rules, trustClosure: closure, ...opts });
const touchesErrs = (list) => list.filter((e) => /trust|touches|zapojen/i.test(e));

describe('validateIssue + touchesRules (T2l2)', () => {
  test('guarded file + new module without the train file → error from the trap', () => {
    const e = touchesErrs(errs(`${GUARDED}, +core/dispatch/x.mjs`));
    assert.equal(e.length, 1);
    assert.ok(e[0].includes(TRAIN));
  });
  test('the same with the train file in touches → valid', () => {
    assert.deepEqual(touchesErrs(errs(`${GUARDED}, +core/dispatch/x.mjs, ${TRAIN}`)), []);
  });
  test('no rules (null) → trap 1 off, plain valid issue stays valid', () => {
    assert.deepEqual(errs(`${GUARDED}, +core/dispatch/x.mjs`, { touchesRules: null, trustClosure: null }), []);
  });
  test('invalid rules → error (fail closed), not a silent pass', () => {
    const e = validateIssue(issue(`${GUARDED}, +core/dispatch/x.mjs`), base, { touchesRules: { newModulePattern: '(' }, trustClosure: closure });
    assert.ok(e.length > 0);
  });
  test('new module + unreadable trust closure → error (fail closed); without a new module nothing to check', () => {
    assert.ok(touchesErrs(validateIssue(issue('+core/dispatch/x.mjs'), base, { touchesRules: rules, trustClosure: null })).length > 0);
    assert.deepEqual(validateIssue(issue('src/a.ts'), base, { touchesRules: rules, trustClosure: null }), []);
  });
  test('trap 2: a wiring-register row named in the body but missing from touches → error, even without rules', () => {
    const row = 'docs/platform/zapojeni/Z-X1.md';
    const withRow = body({ meta: { touches: 'src/a.ts' } }).replace('# P2 název', `# P2 název\nŘádek registru: ${row}`);
    const e = validateIssue(withRow, base, { touchesRules: null, trustClosure: null });
    assert.equal(e.length, 1);
    assert.ok(e[0].includes(row));
    assert.deepEqual(validateIssue(withRow.replace('touches: src/a.ts', `touches: src/a.ts, ${row}`), base, { touchesRules: null, trustClosure: null }), []);
  });
  test('issue without any guarded file → no trap error', () => {
    assert.deepEqual(errs('src/a.ts'), []);
  });
});
