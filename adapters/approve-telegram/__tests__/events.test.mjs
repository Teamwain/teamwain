// T94c (#904): the signed event output behind the two chat adapters. The chat is the first path: nothing here may change, delay or stop it. No network.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { parseProjectConfig } from '#core/config/index.mjs';
import { accept } from '#core/events/__tests__/receiver.mjs';
import { createNotifyTelegram } from '#adapters/notify-telegram/index.mjs';
import { createApproveTelegram } from '../index.mjs';

const CHAT = 'api.telegram.org';
const DASH = 'https://dash.example.test/ingest';
const SECRET = 'test-signing-value-0123456789';
const APPROVE = 'A'.repeat(22), REJECT = 'R'.repeat(22), SHA = 'a'.repeat(40);
const ENV = { TELEGRAM_BOT_TOKEN: 'bot', TELEGRAM_CHAT_ID: '1', FACTORY_EVENT_HMAC: SECRET, GITHUB_ACTIONS: 'true', GITHUB_SHA: SHA };
const configOf = (events) => parseProjectConfig({ schemaVersion: 1, project: { repo: 'acme/demo' }, ...(events ? { events } : {}) });
const REQUEST = { kind: 'b', repo: 'acme/demo', runUrl: '', items: [{ n: 7, sha: SHA, what: 'x', verdict: 'y' }], tokens: { approve: APPROVE, reject: REJECT }, more: 0 };

/** Both adapters over one fake network; `dash` / `chat` = the answer of each side. */
function rig({ events = { url: DASH }, env = ENV, dash = () => ({ ok: true, status: 204 }), chat = () => ({ ok: true, status: 200, json: async () => ({ result: { message_id: 5 } }) }) } = {}) {
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push({ url, init }); return url.includes(CHAT) ? chat() : dash(init); };
  const config = configOf(events);
  const notify = createNotifyTelegram({ config, env, fetchImpl, sleep: async () => {} });
  const order = () => calls.map((c) => (c.url.includes(CHAT) ? 'chat' : JSON.parse(c.init.body).kind));
  const event = (kind) => accept(calls.find((c) => c.url === DASH && JSON.parse(c.init.body).kind === kind), { secret: SECRET, nowMs: Date.now() });
  return { calls, order, event, notify, approve: createApproveTelegram({ notify, config, env, fetchImpl }) };
}
const quiet = async (fn) => { const lines = []; const original = console.error; console.error = (...a) => lines.push(a.join(' ')); try { return [await fn(), lines.join('\n')]; } finally { console.error = original; } };

describe('without `events` nothing changes', () => {
  test('the same calls and the same results', async () => {
    const off = rig({ events: null });
    assert.deepEqual(await off.notify.send({ text: 'hello' }), { sent: true, silent: false, attempts: 1, ref: '5' });
    assert.deepEqual(await off.approve.deliver(REQUEST), { sent: true, ref: '5' });
    assert.deepEqual(off.order(), ['chat', 'chat']);
  });
});

describe('with `events`', () => {
  test('a message: the chat first, then the event; the result is the one of the chat', async () => {
    const on = rig();
    assert.deepEqual(await on.notify.send({ text: '🔴 stopped #7' }), { sent: true, silent: false, attempts: 1, ref: '5' });
    assert.deepEqual(on.order(), ['chat', 'message']);
    assert.deepEqual([on.event('message').verdict, on.event('message').refs], ['alarm', [7]]);
  });
  test('a quiet message the chat drops and a chat without credentials still reach the dashboard; an empty one and the probe do not', async () => {
    const on = rig();
    assert.equal((await on.notify.send({ text: '✅ merged' })).reason, 'no action (quiet mode)');
    assert.deepEqual(on.order(), ['message']);
    const bare = rig({ env: { FACTORY_EVENT_HMAC: SECRET } });
    assert.equal((await bare.notify.send({ text: 'x' })).sent, false);
    assert.deepEqual(bare.order(), ['message']);
    const none = rig();
    await none.notify.send({ text: ' ' });
    await none.notify.send({ text: 'probe', probe: true });
    assert.deepEqual(none.order(), []);
  });
  test('an approval request: the codes are in the signed request only, not in the message event', async () => {
    const on = rig();
    assert.deepEqual(await on.approve.deliver(REQUEST), { sent: true, ref: '5' });
    assert.deepEqual(on.order(), ['chat', 'message', 'approval-request']);
    assert.deepEqual(on.event('approval-request').nonces, { approve: APPROVE, reject: REJECT });
    assert.ok(!JSON.stringify(on.event('message')).includes(APPROVE));
    assert.deepEqual([on.event('message').attention, on.event('approval-request').attention], ['waiting', 'waiting']);
    const loud = rig();
    await loud.notify.send({ text: '🔴 a question', replyMarkup: { inline_keyboard: [] } });
    assert.equal(accept(loud.calls.at(-1), { secret: SECRET, nowMs: Date.now() }).attention, 'waiting', 'buttons = a question, not an alarm');
  });
  test('an undelivered request is not announced (the core closes it)', async () => {
    const on = rig({ chat: () => ({ ok: false, status: 400 }) });
    assert.equal((await on.approve.deliver(REQUEST)).sent, false);
    assert.ok(!on.order().includes('approval-request'));
  });
  test('a broken dashboard never changes the result, and the codes stay out of the log', async () => {
    for (const dash of [(init) => { throw new Error(init.body); }, (init) => ({ ok: false, status: 500, statusText: init.body }), () => null]) {
      const on = rig({ dash });
      const [result, log] = await quiet(() => on.approve.deliver(REQUEST));
      assert.deepEqual(result, { sent: true, ref: '5' });
      assert.equal(on.order()[0], 'chat');
      for (const s of [APPROVE, REJECT, SECRET]) assert.ok(!log.includes(s));
    }
  });
});
