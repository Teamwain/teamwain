// Ported from <upstream> scripts/ops/__tests__/touches-rules.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md); adaptations (T2l1b): see docs/rozhodnuti/T2l1b-model-tokeny.md
// TOUCHES-PASTI-1 (#1649): two `touches` traps (trust closure #1640, wiring register row #1571). No network. Paths are built at runtime (Docs Verify hardcoded-paths).
// Port: the PM paths are project data (`touchesRules` of the sample project's dispatch file); the validateIssue wiring is not part of this slice (core/queue, #114) - those assertions are not ported.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadProjectFile } from '#core/config/index.mjs';
import { loadTrustClosure, touchesRuleErrors, touchesRulesOf, trustClosureErrors, trustClosureOptOut, zapojeniErrors } from '../touches-rules.mjs';
import { FIXTURE_PROJECT } from './dispatch-helpers.mjs';

const p = (...seg) => seg.join('/');
const rules = loadProjectFile('dispatch', FIXTURE_PROJECT).touchesRules;
const TRAIN = rules.trainFiles[0];
const DISPATCHER = p('core', 'dispatch', 'dispatcher.mjs');
const TOUCHES_MODULE = p('core', 'dispatch', 'touches-rules.mjs');
const NEW_MOD = `+${p('core', 'dispatch', 'x.mjs')}`;
const NEW_TEST = `+${p('core', 'dispatch', '__tests__', 'x.test.mjs')}`;
const OUTSIDE = p('src', 'a.ts');
const Z = (id) => `docs/platform/zapojeni/${id}.md`;
const closure = [DISPATCHER, TOUCHES_MODULE];
const tcErr = (touches, body = '', tc = closure) => trustClosureErrors(touches, body, tc, rules);

/** Copy of the sample project whose release-train file carries `riskB.trustClosure`. */
function projectWithClosure(trustClosure, raw) {
  const dir = mkdtempSync(join(tmpdir(), 'touches-rules-'));
  cpSync(FIXTURE_PROJECT, dir, { recursive: true });
  const train = loadProjectFile('releaseTrain', FIXTURE_PROJECT);
  writeFileSync(join(dir, TRAIN), raw ?? JSON.stringify({ ...train, riskB: { ...train.riskB, trustClosure } }));
  return dir;
}

describe('trap 1 — trust closure', () => {
  test('live trustClosure is readable and holds the dispatcher and this module', () => {
    assert.deepEqual(loadTrustClosure(projectWithClosure(closure)), closure);
  });
  test('(a) dispatcher.mjs + new scripts/ops module without release-train → error (also through validateIssue)', () => {
    const errs = tcErr([DISPATCHER, NEW_MOD]);
    assert.equal(errs.length, 1);
    assert.ok(errs[0].includes(TRAIN));
    assert.equal(touchesRuleErrors({ touches: [DISPATCHER, p('core', 'dispatch', 'x.mjs')], newFiles: [p('core', 'dispatch', 'x.mjs')] }, '', closure, rules).length, 1);
  });
  test('(b) the same with both release-train files → nothing', () => {
    assert.deepEqual(tcErr([DISPATCHER, NEW_MOD, TRAIN]), []);
    assert.deepEqual(touchesRuleErrors({ touches: [DISPATCHER, p('core', 'dispatch', 'x.mjs'), TRAIN], newFiles: [p('core', 'dispatch', 'x.mjs')] }, '', closure, rules), []);
  });
  test('(c) only a new test under __tests__/ → nothing', () => {
    assert.deepEqual(tcErr([DISPATCHER, NEW_TEST]), []);
  });
  test('(d) file outside trustClosure + new module → nothing', () => {
    assert.deepEqual(tcErr([OUTSIDE, NEW_MOD]), []);
  });
  test('(d2) a glob covering a trustClosure file counts as editing it', () => {
    assert.equal(tcErr([p('core', 'dispatch', '*.mjs'), NEW_MOD]).length, 1);
  });
  test('(e) opt-out line with ≥ 3 words → nothing; fewer words → error', () => {
    const ok = 'trust-closure: ne — modul nic z jádra neimportuje';
    assert.ok(trustClosureOptOut(ok));
    assert.deepEqual(tcErr([DISPATCHER, NEW_MOD], ok), []);
    assert.equal(tcErr([DISPATCHER, NEW_MOD], 'trust-closure: ne — jen dvě').length, 1);
    assert.equal(tcErr([DISPATCHER, NEW_MOD], 'trust-closure: ano — tři slova tady').length, 1);
  });
  test('(e2) opt-out inside the header block does not count', () => {
    const body = '<!-- trust-closure: ne — schované v hlavičce bloku -->';
    assert.ok(!trustClosureOptOut(body));
  });
  test('(g) unreadable trustClosure → error (fail closed)', () => {
    const bad = projectWithClosure(null, '{ not json');
    assert.equal(loadTrustClosure(bad), null);
    assert.equal(loadTrustClosure(projectWithClosure([])), null, 'an empty list is not a closure');
    assert.equal(loadTrustClosure(join(bad, 'missing')), null);
    for (const tc of [null, undefined, loadTrustClosure(bad)]) {
      const errs = tcErr([DISPATCHER, NEW_MOD], '', tc === undefined ? null : tc);
      assert.equal(errs.length, 1);
      assert.ok(errs[0].includes('fail closed'));
    }
  });
});

describe('trap 1 — port: the PM paths are data', () => {
  test('no touchesRules = trap 1 is off (nothing to guard); invalid rules = error (fail closed)', () => {
    assert.deepEqual(trustClosureErrors([DISPATCHER, NEW_MOD], '', closure, null), []);
    assert.deepEqual(trustClosureErrors([DISPATCHER, NEW_MOD], '', closure), []);
    for (const bad of [{}, { newModulePattern: '(', trainFiles: ['a'] }, { newModulePattern: 'x', trainFiles: [] }, { newModulePattern: 'x', trainFiles: [''] }, { trainFiles: ['a'] }]) {
      assert.ok(touchesRulesOf(bad).error, JSON.stringify(bad));
      assert.equal(trustClosureErrors([DISPATCHER, NEW_MOD], '', closure, bad).length, 1);
    }
  });
  test('every configured train file satisfies the rule', () => {
    const two = { ...rules, trainFiles: [TRAIN, 'ops/train-copy.json'] };
    assert.equal(trustClosureErrors([DISPATCHER, NEW_MOD], '', closure, two).length, 1);
    assert.deepEqual(trustClosureErrors([DISPATCHER, NEW_MOD, 'ops/train-copy.json'], '', closure, two), []);
  });
});

describe('trap 2 — wiring register row', () => {
  test('(f) body mentions a register row not in touches → error; with `+…` → nothing', () => {
    const body = `Kritéria: smaž řádek \`${Z('Z-AB')}\`.`;
    const errs = zapojeniErrors([OUTSIDE], body);
    assert.equal(errs.length, 1);
    assert.ok(errs[0].includes(Z('Z-AB')));
    assert.deepEqual(zapojeniErrors([OUTSIDE, `+${Z('Z-AB')}`], body), []);
    assert.deepEqual(zapojeniErrors([OUTSIDE, Z('Z-AB')], body), []);
    assert.deepEqual(zapojeniErrors([p('docs', 'platform', 'zapojeni', '*.md')], body), []);
    assert.equal(touchesRuleErrors({ touches: [OUTSIDE] }, body, closure, rules).length, 1);
    assert.deepEqual(touchesRuleErrors({ touches: [OUTSIDE, Z('Z-AB')], newFiles: [Z('Z-AB')] }, body, closure, rules), []);
  });
  test('placeholders (`Z-<ID>`) and mentions only inside the header are ignored', () => {
    assert.deepEqual(zapojeniErrors([OUTSIDE], `vzor ${Z('Z-<ID>')}`), []);
    assert.deepEqual(zapojeniErrors([OUTSIDE], `<!-- ${Z('Z-AB')} -->`), []);
  });
});
