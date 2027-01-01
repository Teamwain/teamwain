// Tests of the command channel of the notify-telegram adapter (T2l4: `poll`, authorisation, redaction). No network: the HTTP client is injected; token and ids are fake values built at run time.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertNotifyAdapter } from '#core/adapters/contract.mjs';
import { REDACTED } from '#core/adapters/redact.mjs';
import { createNotifyTelegram } from '../index.mjs';
import { allowedIdOf, authorized, callApi, pollUpdates, redactBot } from '../lib/bot.mjs';

const TOKEN = `${'7'.repeat(9)}:${'A'.repeat(35)}`;
const ALLOWED = 4242;
const msg = (over = {}) => ({ chat: { type: 'private', id: ALLOWED }, from: { id: ALLOWED }, text: '/teamwain stav', date: 1_700_000_000, ...over });

/** Fake Bot API: `hook` = result of getWebhookInfo, `updates` = result of getUpdates; every call is recorded. */
function fakeApi({ hook = { url: '' }, updates = [], fail = null } = {}) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const method = url.split('/').pop();
    calls.push({ method, body: JSON.parse(init.body), url });
    if (fail) return { ok: false, status: fail, json: async () => ({ ok: false, description: `bad bot${TOKEN.replace(':', ':')}` }) };
    return { ok: true, status: 200, json: async () => ({ ok: true, result: method === 'getWebhookInfo' ? hook : updates }) };
  };
  return { fetchImpl, calls };
}

test('authorized: only a private chat and from.id = chat.id = the allowed id (fail closed on everything else)', () => {
  assert.equal(authorized(msg(), ALLOWED), true);
  assert.equal(authorized(msg({ chat: { type: 'group', id: ALLOWED } }), ALLOWED), false);
  assert.equal(authorized(msg({ from: { id: 1 } }), ALLOWED), false);
  assert.equal(authorized(msg({ chat: { type: 'private', id: 1 } }), ALLOWED), false);
  assert.equal(authorized(null, ALLOWED), false);
  assert.equal(authorized(msg(), null), false);
  assert.equal(authorized(msg(), String(ALLOWED)), false);
});

test('allowedIdOf: a positive integer from the named variable; anything else = null', () => {
  assert.equal(allowedIdOf({ X: ' 4242 ' }, 'X'), 4242);
  for (const v of [undefined, '', '0', '-5', '12ab', '1.5', '9'.repeat(20)]) assert.equal(allowedIdOf({ X: v }, 'X'), null, String(v));
});

test('pollUpdates: only authorised messages are returned, the cursor moves over everything, foreign senders are counted', async () => {
  const net = fakeApi({ updates: [
    { update_id: 10, message: msg({ text: '/Pojistka 99', reply_to_message: { message_id: 7 } }) },
    { update_id: 11, message: msg({ from: { id: 1 }, text: '/teamwain pauza' }) },
    { update_id: 12, message: msg({ chat: { type: 'group', id: ALLOWED }, text: '/strop 3' }) },
    { update_id: 13, message: { chat: { type: 'private', id: ALLOWED }, from: { id: ALLOWED }, photo: [] } },
  ] });
  const r = await pollUpdates({ token: TOKEN, allowedId: ALLOWED, offset: 5, fetchImpl: net.fetchImpl });
  assert.equal(r.ok, true);
  assert.deepEqual(r.items, [{ text: '/Pojistka 99', replyTo: 7, date: 1_700_000_000 }, { text: '', replyTo: null, date: null }]);
  assert.equal(r.ignored, 2);
  assert.equal(r.nextOffset, 14);
  assert.deepEqual(net.calls.map((c) => c.method), ['getWebhookInfo', 'getUpdates']);
  assert.deepEqual(net.calls[1].body, { offset: 5, timeout: 0, allowed_updates: ['message'] });
});

test('pollUpdates: no updates = the cursor stays; a webhook = nothing is read (getUpdates is not called)', async () => {
  const none = await pollUpdates({ token: TOKEN, allowedId: ALLOWED, offset: 9, fetchImpl: fakeApi().fetchImpl });
  assert.deepEqual(none, { ok: true, items: [], ignored: 0, nextOffset: 9 });
  const net = fakeApi({ hook: { url: 'https://example.invalid/hook' } });
  const r = await pollUpdates({ token: TOKEN, allowedId: ALLOWED, fetchImpl: net.fetchImpl });
  assert.equal(r.ok, false);
  assert.match(r.error, /webhook/);
  assert.deepEqual(net.calls.map((c) => c.method), ['getWebhookInfo']);
});

test('pollUpdates: an unset allowed id = no network call at all (fail closed)', async () => {
  const net = fakeApi();
  const r = await pollUpdates({ token: TOKEN, allowedId: null, fetchImpl: net.fetchImpl });
  assert.equal(r.ok, false);
  assert.equal(net.calls.length, 0);
});

test('errors never carry the token: callApi / pollUpdates redact it (also the bot<id>:<token> URL form)', async () => {
  const net = fakeApi({ fail: 401 });
  await assert.rejects(() => callApi(TOKEN, 'getUpdates', {}, { fetchImpl: net.fetchImpl }), (e) => !e.message.includes(TOKEN) && /HTTP 401/.test(e.message));
  const r = await pollUpdates({ token: TOKEN, allowedId: ALLOWED, fetchImpl: net.fetchImpl });
  assert.equal(r.ok, false);
  assert.ok(!JSON.stringify(r).includes(TOKEN));
  const boom = async () => { throw new Error(`connect failed https://api.telegram.org/bot${TOKEN}/getUpdates`); };
  const r2 = await pollUpdates({ token: TOKEN, allowedId: ALLOWED, fetchImpl: boom });
  assert.ok(!JSON.stringify(r2).includes(TOKEN));
  assert.match(redactBot(`url bot${TOKEN}/x`), /bot\[redacted\]/);
});

test('adapter.poll: the names of the variables come from the options; missing token / allowed id = { ok: false } without a throw', async () => {
  const config = { adapterOptions: { 'notify-telegram': { tokenEnv: 'MY_BOT', allowedUserEnv: 'MY_USER' } } };
  const net = fakeApi({ updates: [{ update_id: 1, message: msg() }] });
  const adapter = createNotifyTelegram({ config, env: { MY_BOT: TOKEN, MY_USER: String(ALLOWED) }, fetchImpl: net.fetchImpl });
  assertNotifyAdapter(adapter, 'telegram');
  const r = await adapter.poll({ offset: 0 });
  assert.equal(r.ok, true);
  assert.equal(r.items.length, 1);
  const noToken = await createNotifyTelegram({ config, env: { MY_USER: '1' }, fetchImpl: net.fetchImpl }).poll();
  assert.equal(noToken.ok, false);
  assert.match(noToken.error, /MY_BOT/);
  const noUser = await createNotifyTelegram({ config, env: { MY_BOT: TOKEN }, fetchImpl: fakeApi().fetchImpl }).poll();
  assert.equal(noUser.ok, false);
  const bad = await createNotifyTelegram({ config: { adapterOptions: { 'notify-telegram': { allowedUserEnv: 'lower' } } }, env: {} }).poll();
  assert.equal(bad.ok, false);
});

test('adapter.redact also removes the bot URL form; the contract accepts an adapter with and without poll, refuses a non-function poll', () => {
  const a = createNotifyTelegram({});
  assert.ok(!a.redact(`x bot${TOKEN}/send`).includes(TOKEN));
  const SYNTHETIC = ['ghp', '0123456789abcdefghijABCDEFGHIJ'].join('_'); // built at run time: no token-like literal in the file
  assert.ok(a.redact(SYNTHETIC).includes(REDACTED));
  const without = { kind: 'notify', name: 'x', send: async () => ({ sent: false }), redact: (s) => String(s).replaceAll(SYNTHETIC, REDACTED) };
  assertNotifyAdapter(without, 'x');
  assert.throws(() => assertNotifyAdapter({ ...without, poll: 1 }, 'x'), /poll must be a function/);
});
