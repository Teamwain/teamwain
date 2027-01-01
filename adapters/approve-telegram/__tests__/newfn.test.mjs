// approve-telegram: the request / tap of a list of NEW FUNCTIONS (kind `newfn`, T2g4b3). Ported from the upstream newfn-approval callback / message tests. No network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertApproveAdapter } from '#core/adapters/contract.mjs';
import { safeDeliver } from '#core/approval/deliver.mjs';
import { NF_MAX_FUNCTIONS as CORE_MAX } from '#core/train/newfn-approval.mjs';
import { createApproveTelegram } from '../index.mjs';
import { newFnCallbackData, newFnKeyboard, parseNewFnCallback, shaToB64, b64ToSha } from '../lib/callback.mjs';
import { NF_MAX_FUNCTIONS, newFnRequestMessage, parseFunctionsLine } from '../lib/messages.mjs';

const SHA = 'a1'.repeat(20);
const NA = 'A'.repeat(22);
const NR = 'R'.repeat(22);
const req = (over = {}) => ({ kind: 'newfn', repo: 'acme/demo', runUrl: '', items: [], names: ['fnA', 'fnB'], sha: SHA, tokens: { approve: NA, reject: NR }, more: 0, ...over });
const fakeNotify = () => { const sent = []; return { sent, send: async (msg) => { sent.push(msg); return { sent: true, ref: '1' }; } }; };

test('newfn limit parity: the channel cap equals the core cap', () => assert.equal(NF_MAX_FUNCTIONS, CORE_MAX));

test('shaToB64 / b64ToSha: a round trip, 27 characters, garbage is null', () => {
  assert.equal(shaToB64(SHA).length, 27);
  assert.equal(b64ToSha(shaToB64(SHA)), SHA);
  assert.equal(b64ToSha('short'), null);
  assert.equal(b64ToSha(null), null);
});

test('newfn callback: fits 64 bytes, round trips, the reject nonce never approves', () => {
  const a = newFnCallbackData('approve', NA, SHA);
  const r = newFnCallbackData('reject', NR, SHA);
  assert.ok(Buffer.byteLength(a) <= 64);
  assert.deepEqual(parseNewFnCallback(a), { kind: 'newfn', action: 'approve', nonce: NA, sha: SHA });
  assert.deepEqual(parseNewFnCallback(r), { kind: 'newfn', action: 'reject', nonce: NR, sha: SHA });
  const kb = newFnKeyboard({ approve: NA, reject: NR }, SHA).inline_keyboard[0];
  assert.equal(kb[0].callback_data, a);
  assert.equal(kb[1].callback_data, r);
  for (const bad of ['', 'nfa:x:y', `nfx:${NA}:${shaToB64(SHA)}`, `nfa:${NA}:${shaToB64(SHA)}:extra`, null]) assert.equal(parseNewFnCallback(bad), null);
});

test('newFnRequestMessage / parseFunctionsLine: the line round trips; an odd list is rejected', () => {
  const text = newFnRequestMessage(['fnA', 'fnB'], { sha: SHA, more: 2 });
  assert.match(text, /^🟡 Nasadit 2 nové funkce/);
  assert.match(text, /Dalších 2 /);
  assert.deepEqual(parseFunctionsLine(text), ['fnA', 'fnB']);
  assert.equal(parseFunctionsLine('nothing'), null);
  assert.equal(parseFunctionsLine('Funkce: a, a'), null);
  assert.equal(parseFunctionsLine('Funkce: a b'), null);
  assert.equal(parseFunctionsLine(`Funkce: ${Array.from({ length: NF_MAX_FUNCTIONS + 1 }, (_, i) => `f${i}`).join(', ')}`), null);
});

test('adapter: delivers a newfn request with the two buttons and still satisfies the contract', async () => {
  const notify = fakeNotify();
  const adapter = createApproveTelegram({ notify });
  assert.doesNotThrow(() => assertApproveAdapter(adapter));
  const res = await safeDeliver((r) => adapter.deliver(r, {}), req());
  assert.equal(res.sent, true);
  assert.deepEqual(parseFunctionsLine(notify.sent[0].text), ['fnA', 'fnB']);
  assert.equal(notify.sent[0].replyMarkup.inline_keyboard[0].length, 2);
});

test('adapter: invalid newfn requests are refused before anything is sent', async () => {
  const notify = fakeNotify();
  const adapter = createApproveTelegram({ notify });
  const bad = [req({ names: [] }), req({ names: ['a b'] }), req({ names: ['a', 'a'] }), req({ names: Array.from({ length: NF_MAX_FUNCTIONS + 1 }, (_, i) => `f${i}`) }), req({ sha: 'x' }), req({ tokens: { approve: NA, reject: NA } }), req({ tokens: { approve: NA } })];
  for (const b of bad) assert.equal((await adapter.deliver(b, {})).sent, false);
  assert.equal(notify.sent.length, 0);
});

test('adapter.parseResponse: newfn taps are recognised next to the existing kinds', () => {
  const adapter = createApproveTelegram({ notify: fakeNotify() });
  const data = newFnCallbackData('approve', NA, SHA);
  assert.deepEqual(adapter.parseResponse(data), { kind: 'newfn', action: 'approve', nonce: NA, sha: SHA });
  assert.deepEqual(adapter.parseResponse({ callback_query: { data } }).kind, 'newfn');
  assert.equal(adapter.parseResponse('garbage'), null);
});

// parity: parseFunctionsLine: shodné tělo .ts ↔ .mjs a hranice limitu
// parity: zpráva: verdikt nahoře, řádek Funkce: …, který jde zpět rozložit; popis statusu ≤ 140 znaků
// parity: NF_MAX_FUNCTIONS, NF_FUNCTIONS_LINE a NAME_RE shodné v .ts i .mjs
