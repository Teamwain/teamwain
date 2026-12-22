// Parity port of the generic part of <upstream> scripts/ops/__tests__/require-wiring.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md).
// Adapted: the decision comes from the approve adapter (request + verify) instead of `approval.mjs require`; no network, no Firestore.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import approveNone from '#adapters/approve-none/index.mjs';
import { requireApproval, todayIn, levelOf, EXIT_FILIP_ONLY } from '../require.mjs';

// Tiers as in the project data (files.approvalTiers): A = no approval, C = owner only, anything else = B (adapter).
const TIERS = { A: { 'merge-pr': 'x' }, C: { pricing: 'x' } };

/** Approve adapter double: records calls, `verdict` is returned from verify. */
function adapter(verdict, { requestThrows = false } = {}) {
  const calls = [];
  return {
    calls,
    approve: {
      kind: 'approve', name: 'fake',
      async verify(c) { calls.push(['verify', c]); if (verdict instanceof Error) throw verdict; return verdict; },
      async request(c) { calls.push(['request', c]); if (requestThrows) throw new Error('channel down'); return { state: 'pending', message: '' }; },
      denialMessage: (code, level, subject, detail) => `denied ${code} ${level} ${subject}${detail ? ` (${detail})` : ''}`,
    },
  };
}

describe('todayIn', () => {
  test('date in the project time zone (after midnight UTC+2 it is already the next day)', () => {
    assert.equal(todayIn('Europe/Prague', new Date('2026-10-14T10:00:00Z')), '2026-10-14');
    assert.equal(todayIn('Europe/Prague', new Date('2026-10-14T22:30:00Z')), '2026-10-15');
    assert.equal(todayIn('UTC', new Date('2026-10-14T22:30:00Z')), '2026-10-14');
  });
});

describe('requireApproval', () => {
  test('verify ok -> approved, no request sent; level and subject reach the adapter', async () => {
    const a = adapter({ ok: true, code: 0, message: 'consumed' });
    const r = await requireApproval('ruleset-apply', 'all', { adapters: a, tiers: TIERS, usedBy: 'ruleset' });
    assert.deepEqual(r, { ok: true, code: 0, message: 'consumed' });
    assert.deepEqual(a.calls.map((c) => c[0]), ['verify']);
    assert.equal(a.calls[0][1].level, 'B');
    assert.equal(a.calls[0][1].subject, 'ruleset-apply all');
    assert.equal(a.calls[0][1].usedBy, 'ruleset');
  });

  test('levels come from the project tiers like upstream approval.mjs: A without asking, C never, the rest B via the adapter', async () => {
    assert.deepEqual([levelOf('merge-pr', TIERS), levelOf('pricing', TIERS), levelOf('ruleset-apply', TIERS), levelOf('toString', TIERS)], ['A', 'C', 'B', 'B']);
    const a = adapter(new Error('must not be asked'));
    const okA = await requireApproval('merge-pr', 7, { adapters: a, tiers: TIERS });
    assert.deepEqual([okA.ok, okA.code], [true, 0]);
    const noC = await requireApproval('pricing', 'x', { adapters: adapter({ ok: true, code: 0 }), tiers: TIERS });
    assert.deepEqual([noC.ok, noC.code], [false, EXIT_FILIP_ONLY], 'C is never automated even if the adapter would approve');
    assert.equal(a.calls.length, 0, 'A and C never reach the adapter');
    const b = adapter({ ok: true, code: 0 });
    await requireApproval('something-new', 'x', { adapters: b, tiers: TIERS });
    assert.equal(b.calls[0][1].level, 'B');
  });

  test('unreadable tiers file → denied (fail closed)', async () => {
    const r = await requireApproval('merge-pr', 7, { adapters: adapter({ ok: true, code: 0 }), root: '/nonexistent-project' });
    assert.equal(r.ok, false);
    assert.match(r.message, /denied: .*nothing done/);
  });

  test('not approved -> denied with the adapter message and code, and the human is asked once', async () => {
    const a = adapter({ ok: false, code: 2, message: 'no record' });
    const r = await requireApproval('merge-workflow-pr', 594, { adapters: a, tiers: TIERS });
    assert.equal(r.ok, false);
    assert.equal(r.code, 2);
    assert.equal(r.message, 'denied 2 B merge-workflow-pr 594');
    assert.deepEqual(a.calls.map((c) => c[0]), ['verify', 'request']);
  });

  test('fail closed: verify throws, unclear verdict, ok without code 0, truthy-but-not-true, missing adapter, failing request', async () => {
    for (const verdict of [new Error('boom'), undefined, null, 'yes', { ok: 'true', code: 0 }, { ok: true, code: 1 }, { ok: true }, {}]) {
      const r = await requireApproval('ruleset-apply', 'all', { adapters: adapter(verdict), tiers: TIERS });
      assert.equal(r.ok, false, String(verdict));
      assert.notEqual(r.code, 0);
    }
    for (const adapters of [undefined, {}, { approve: {} }, { approve: { verify() {} } }]) {
      assert.equal((await requireApproval('ruleset-apply', 'all', { adapters, tiers: TIERS })).ok, false);
    }
    const r = await requireApproval('ruleset-apply', 'all', { adapters: adapter({ ok: false, code: 3 }, { requestThrows: true }), tiers: TIERS });
    assert.deepEqual([r.ok, r.code], [false, 3]);
  });

  test('a throwing denialMessage still yields a denial with a message', async () => {
    const a = adapter({ ok: false, code: 2 });
    a.approve.denialMessage = () => { throw new Error('x'); };
    const r = await requireApproval('ruleset-apply', 'all', { adapters: a, tiers: TIERS });
    assert.equal(r.ok, false);
    assert.match(r.message, /denied \(code 2\) level B "ruleset-apply all"/);
  });

  test('approve-none denies every B step; A steps (upstream: no approval) still pass', async () => {
    for (const step of ['ruleset-apply', 'merge-workflow-pr', 'something-new']) {
      const r = await requireApproval(step, '7', { adapters: { approve: approveNone }, tiers: TIERS });
      assert.equal(r.ok, false, step);
      assert.match(r.message, /no approval channel/);
    }
    assert.equal((await requireApproval('merge-pr', '7', { adapters: { approve: approveNone }, tiers: TIERS })).ok, true);
  });
});
