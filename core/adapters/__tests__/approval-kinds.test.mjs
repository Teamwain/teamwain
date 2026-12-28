// T2g4b3w (#123): the approval kinds of the contract. `newfn` (the list of new functions) is a kind the core delivers through a channel and gets back. The channel side (a kind outside the list is refused): the kinds test of the channel adapter (adapters/*/__tests__/kinds.test.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { APPROVAL_KINDS, APPROVAL_ACTIONS } from '../contract.mjs';
import approveNone from '#adapters/approve-none/index.mjs';

const SHA = 'a1'.repeat(20);
const NA = 'A'.repeat(22);
const NR = 'R'.repeat(22);

test('the contract lists exactly the kinds b, workflows, newfn and release (no duplicate, no other kind)', () => {
  assert.deepEqual(APPROVAL_KINDS, ['b', 'workflows', 'newfn', 'release']);
  assert.equal(new Set(APPROVAL_KINDS).size, APPROVAL_KINDS.length);
  assert.deepEqual(APPROVAL_ACTIONS, ['approve', 'reject']);
});

test('approve-none cannot deliver a `newfn` request (no channel) and the tap of another kind parses to null', async () => {
  assert.deepEqual(await approveNone.deliver({ kind: 'newfn', repo: 'acme/demo', runUrl: '', items: [], names: ['fnA'], sha: SHA, tokens: { approve: NA, reject: NR }, more: 0 }), { sent: false, error: 'no approval channel' });
  assert.equal(approveNone.parseResponse(`nfa:${NA}:x`), null);
});
