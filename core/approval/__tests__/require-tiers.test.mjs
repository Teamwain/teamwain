// Hardening after the adversarial review of PR #34: tiers are read like upstream `loadTiers` / `runRequire`
// (a step in two sections is an error, steps are lower-cased, a known B allow-list refuses unknown steps).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { requireApproval, levelOf } from '../require.mjs';

const okAdapter = () => {
  const calls = [];
  return { calls, approve: { kind: 'approve', name: 'fake', async verify(c) { calls.push(c); return { ok: true, code: 0, message: 'ok' }; }, async request() { return {}; }, denialMessage: () => '' } };
};

test('a step in A and C, or in A and B, is an error → denied, the adapter is not asked', async () => {
  for (const tiers of [{ A: { cena: 'x' }, C: { cena: 'x' } }, { A: { 'ruleset-apply': 'x' }, B: { 'ruleset-apply': 'x' } }]) {
    assert.throws(() => levelOf(Object.keys(tiers.A)[0], tiers), /two levels/);
    const a = okAdapter();
    const r = await requireApproval(Object.keys(tiers.A)[0], 1, { adapters: a, tiers });
    assert.equal(r.ok, false);
    assert.equal(r.code, 1);
    assert.equal(a.calls.length, 0);
  }
});

test('the step is lower-cased like upstream (CENA is still C)', async () => {
  const tiers = { A: { 'merge-pr': 'x' }, C: { cena: 'x' } };
  assert.equal(levelOf('CENA', tiers), 'C');
  assert.equal((await requireApproval('Merge-PR', 1, { adapters: okAdapter(), tiers })).message.includes('no approval needed'), true);
});

test('with a B allow-list an unknown step is denied (fail closed); without one it goes to the adapter as B', async () => {
  assert.throws(() => levelOf('nope', { A: {}, B: { deploy: 'x' } }), /unknown step/);
  assert.equal((await requireApproval('nope', 1, { adapters: okAdapter(), tiers: { B: { deploy: 'x' } } })).ok, false);
  assert.equal(levelOf('nope', { A: {}, C: {} }), 'B');
});

test('a section that is not a plain object (array, string) is an error, not a silent fall to B', () => {
  assert.throws(() => levelOf('cena', { C: ['cena'] }), /section C must be an object/);
  assert.throws(() => levelOf('cena', { A: 'cena' }), /section A must be an object/);
  assert.throws(() => levelOf('x', []), /must be an object/);
});

test('a typo in the tiers file is an error, not a silent B (verifier of PR #34)', async () => {
  for (const tiers of [{ A: {}, C: { Cena: 'x' } }, { A: {}, c: { cena: 'x' } }, { C: { 'cena ': 'x' } }]) {
    assert.throws(() => levelOf('cena', tiers), /approval tiers/);
    const a = okAdapter();
    assert.equal((await requireApproval('cena', 1, { adapters: a, tiers })).ok, false);
    assert.equal(a.calls.length, 0);
  }
});
