// T2g4b3w (#123): the channel delivers the kind `newfn` of the contract (APPROVAL_KINDS) and refuses a kind outside the list; the key never reaches the channel. No network (a fake notify).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { APPROVAL_KINDS, assertApproveAdapter } from '#core/adapters/contract.mjs';
import { createApproveTelegram } from '../index.mjs';

const SHA = 'a1'.repeat(20);
const NA = 'A'.repeat(22);
const NR = 'R'.repeat(22);
const fakeNotify = () => { const sent = []; return { sent, send: async (m) => { sent.push(m); return { sent: true, ref: '1' }; } }; };

test('the channel delivers a `newfn` request of the contract (names + sha + the two tokens) and refuses a kind outside the list', async () => {
  assert.ok(APPROVAL_KINDS.includes('newfn'));
  const notify = fakeNotify();
  const a = assertApproveAdapter(createApproveTelegram({ notify }), 'telegram');
  const ok = await a.deliver({ kind: 'newfn', repo: 'acme/demo', runUrl: '', items: [], names: ['fnA', 'fnB'], sha: SHA, tokens: { approve: NA, reject: NR }, more: 0 });
  assert.equal(ok.sent, true);
  assert.equal(notify.sent.length, 1);
  assert.doesNotMatch(JSON.stringify(notify.sent), /hmac|_key\b/i, 'the key never reaches the channel');
  for (const kind of ['c', 'new-fn', 'NEWFN', '', undefined]) {
    const r = await a.deliver({ kind, repo: 'acme/demo', runUrl: '', items: [], names: ['fnA'], sha: SHA, tokens: { approve: NA, reject: NR }, more: 0 });
    assert.equal(r.sent, false, String(kind));
    assert.match(r.error, /unknown approval kind/);
  }
  assert.equal(notify.sent.length, 1, 'a refused kind sends nothing');
});

