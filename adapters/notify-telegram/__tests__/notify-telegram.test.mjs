// Tests of the notify-telegram adapter. No network: the HTTP client, sleep and clock are injected. The token / chat id below are fake test values built at run time.
import { attentionOf } from '#core/messages/attention.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertNotifyAdapter, probeNotifyAdapter } from '#core/adapters/contract.mjs';
import { loadAdapters } from '#core/adapters/load.mjs';
import { REDACTED, REDACTION_PROBE } from '#core/adapters/redact.mjs';
import { parseProjectConfig } from '#core/config/index.mjs';
import { createNotifyTelegram, create } from '../index.mjs';
import { droppedQuiet, inNightQuiet, isQuiet } from '../lib/quiet.mjs';
import { findTelegramPii, redactForTelegram } from '../lib/pii.mjs';
import { TELEGRAM_ATTEMPTS, TELEGRAM_BUTTON_ATTEMPTS, TELEGRAM_BUTTON_BUDGET_MS } from '../lib/constants.mjs';

const TOKEN = `${'7'.repeat(9)}:${'A'.repeat(35)}`; // bot-token shape, fake
const CHAT = '-100123456';
const ENV = { TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_CHAT_ID: CHAT };
const CI_ENV = { ...ENV, GITHUB_ACTIONS: 'true' };
const REF = (wf) => `acme/demo/.github/workflows/${wf}@refs/heads/main`;
const release = { timezone: 'Europe/Prague', quietHours: { from: '22:00', to: '07:00', workflows: ['captain.yml', 'captain-after.yml'] } };
const NIGHT = new Date('2026-11-11T01:30:00Z'); // 02:30 Prague (CET)
const DAY = new Date('2026-11-11T12:30:00Z');

function fakeNet(plan = []) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body) });
    const step = plan[calls.length - 1] ?? { ok: true, status: 200 };
    if (step.throw) throw new Error(step.throw);
    return { ok: step.ok ?? false, status: step.status ?? 500, json: async () => ({ result: { message_id: 42 } }) };
  };
  const sleeps = [];
  return { calls, fetchImpl, sleeps, sleep: async (ms) => { sleeps.push(ms); } };
}
const make = (net, extra = {}) => createNotifyTelegram({ fetchImpl: net.fetchImpl, sleep: net.sleep, ...extra });

test('contract: notify-telegram satisfies the notify contract; the probe does not touch the network, even with credentials set', async () => {
  const net = fakeNet();
  const a = assertNotifyAdapter(make(net), 'telegram');
  await probeNotifyAdapter(a);
  assert.deepEqual(await a.send({ text: 'x', probe: true }, { env: ENV }), { sent: false, reason: 'probe' });
  assert.equal(net.calls.length, 0);
});

test('loader: telegram adapters load by name and bind the project config (create hook)', async () => {
  const adapters = await loadAdapters({ adapters: { deploy: 'none', approve: 'telegram', notify: 'telegram' } });
  assert.equal(adapters.notify.name, 'telegram');
  assert.equal(adapters.approve.name, 'telegram');
  const bound = create({ adapterOptions: { 'notify-telegram': { tokenEnv: 'MY_BOT', chatIdEnv: 'MY_CHAT' } } });
  const net = fakeNet();
  const sent = await createNotifyTelegram({ config: { adapterOptions: { 'notify-telegram': { tokenEnv: 'MY_BOT', chatIdEnv: 'MY_CHAT' } } }, fetchImpl: net.fetchImpl }).send({ text: '🔴 x' }, { env: { MY_BOT: TOKEN, MY_CHAT: CHAT } });
  assert.equal(sent.sent, true);
  assert.equal(bound.name, 'telegram');
});

test('config: the schema accepts adapterOptions.notify-telegram (names only) and rejects other keys', () => {
  const base = { schemaVersion: 1, project: { repo: 'acme/demo' }, adapters: { notify: 'telegram', approve: 'telegram' } };
  const ok = parseProjectConfig({ ...base, adapterOptions: { 'notify-telegram': { tokenEnv: 'MY_BOT' } } });
  assert.deepEqual(ok.adapterOptions['notify-telegram'], { tokenEnv: 'MY_BOT', chatIdEnv: 'TELEGRAM_CHAT_ID', allowedUserEnv: 'TELEGRAM_ALLOWED_USER_ID', quietMode: 'always' });
  assert.throws(() => parseProjectConfig({ ...base, adapterOptions: { 'notify-telegram': { token: 'x' } } }), /unknown field/);
  assert.throws(() => parseProjectConfig({ ...base, adapterOptions: { 'notify-telegram': { tokenEnv: 'lower-case' } } }));
  assert.throws(() => parseProjectConfig({ ...base, adapterOptions: { 'notify-telegram': { quietMode: 'sometimes' } } }));
});

test('missing environment = { sent: false, error } naming the variables, never a throw, never a silent success, no network', async () => {
  const net = fakeNet();
  const r = await make(net).send({ text: '🔴 něco' }, { env: { TELEGRAM_CHAT_ID: CHAT } });
  assert.equal(r.sent, false);
  assert.match(r.error, /TELEGRAM_BOT_TOKEN/);
  assert.doesNotMatch(r.error, new RegExp(CHAT));
  assert.equal(net.calls.length, 0);
  assert.equal((await make(net).send({ text: '🔴 něco' }, { env: {} })).sent, false);
});

test('options: a value pasted instead of a variable name is refused and never echoed', async () => {
  const net = fakeNet();
  const cfg = { adapterOptions: { 'notify-telegram': { tokenEnv: TOKEN } } };
  const r = await make(net, { config: cfg }).send({ text: '🔴 x' }, { env: ENV });
  assert.equal(r.sent, false);
  assert.match(r.error, /NAME of an environment variable/);
  assert.equal(r.error.includes(TOKEN), false);
  assert.equal(net.calls.length, 0);
});

test('send: token only in the URL, chat id in the body; the success carries the message id', async () => {
  const net = fakeNet();
  const r = await make(net).send({ level: 'warn', text: '🔴 spadlo to', links: ['https://example.test/run/1'] }, { env: ENV });
  assert.equal(r.sent, true);
  assert.equal(r.ref, '42');
  const [c] = net.calls;
  assert.equal(c.url, `https://api.telegram.org/bot${TOKEN}/sendMessage`);
  assert.equal(c.body.chat_id, CHAT);
  assert.equal(c.body.text, '🔴 spadlo to\nhttps://example.test/run/1');
  assert.equal(c.body.disable_web_page_preview, true);
  assert.equal(JSON.stringify(c.body).includes(TOKEN), false);
});

test('redaction runs BEFORE sending: credentials and personal data never reach the HTTP client', async () => {
  const net = fakeNet();
  const text = `🔴 chyba, token ${TOKEN} a ${REDACTION_PROBE}\nemail: jan@example.com\nvolal +420 777 123 456 z 192.168.1.20`;
  await make(net).send({ text, links: [`https://x.test/?t=${REDACTION_PROBE}`] }, { env: ENV });
  const sentText = net.calls[0].body.text;
  for (const secret of [TOKEN, REDACTION_PROBE, 'jan@example.com', '777 123 456', '192.168.1.20']) assert.equal(sentText.includes(secret), false, secret);
  assert.match(sentText, new RegExp(REDACTED.replace(/[[\]]/g, '\\$&')));
  assert.deepEqual(findTelegramPii(sentText), []);
});

test('redact: idempotent, never throws, takes anything; the adapter `redact` equals the one used for sending', () => {
  const a = make(fakeNet());
  const t = `Bearer abcdefghijklmnopqrstuvwxyz0123 a uid ${'a1'.repeat(14)} e-mail: a@b.cz`;
  assert.equal(a.redact(a.redact(t)), a.redact(t));
  for (const v of [undefined, null, 5, {}, []]) assert.equal(typeof a.redact(v), 'string');
  assert.equal(redactForTelegram(redactForTelegram(t)), redactForTelegram(t));
});

test('text is cut to the Telegram limit AFTER redaction', async () => {
  const net = fakeNet();
  await make(net).send({ text: `🔴 ${'x'.repeat(6000)}` }, { env: ENV });
  assert.equal(net.calls[0].body.text.length, 4000);
});

test('retry: network error, 5xx and 429 are repeated (gaps 5 / 15 s); success on the third attempt', async () => {
  const net = fakeNet([{ throw: 'fetch failed' }, { status: 503 }, { ok: true, status: 200 }]);
  const r = await make(net).send({ text: '🔴 x' }, { env: ENV });
  assert.deepEqual([r.sent, r.attempts], [true, 3]);
  assert.deepEqual(net.sleeps, [5000, 15000]);
  const rate = fakeNet([{ status: 429 }, { ok: true, status: 200 }]);
  assert.equal((await make(rate).send({ text: '🔴 x' }, { env: ENV })).attempts, 2);
});

test('retry: a 4xx (bad token / chat) ends at once; after the last attempt { sent: false, error } without secrets', async () => {
  const bad = fakeNet([{ status: 401 }]);
  const r = await make(bad).send({ text: '🔴 x' }, { env: ENV });
  assert.deepEqual([r.sent, r.error, r.attempts, bad.calls.length], [false, 'HTTP 401', 1, 1]);
  const down = fakeNet(Array.from({ length: 5 }, () => ({ throw: `connect to ${TOKEN} failed` })));
  const d = await make(down).send({ text: '🔴 x' }, { env: ENV });
  assert.equal(d.sent, false);
  assert.equal(down.calls.length, TELEGRAM_ATTEMPTS);
  assert.equal(d.error.includes(TOKEN), false);
});

test('retry: a message with buttons gets 5 attempts and a time budget', async () => {
  const net = fakeNet(Array.from({ length: 6 }, () => ({ status: 502 })));
  const r = await make(net).send({ text: '🟡 schválit', replyMarkup: { inline_keyboard: [] } }, { env: ENV });
  assert.deepEqual([r.sent, net.calls.length], [false, TELEGRAM_BUTTON_ATTEMPTS]);
  assert.deepEqual(net.sleeps, [5000, 15000, 45000, 90000]);
  let now = 0;
  const slow = fakeNet(Array.from({ length: 6 }, () => ({ status: 502 })));
  const clock = () => now;
  const s = createNotifyTelegram({ fetchImpl: slow.fetchImpl, sleep: async (ms) => { now += ms + 30000; }, clock });
  await s.send({ text: '🟡 schválit', replyMarkup: { inline_keyboard: [] } }, { env: ENV });
  assert.ok(slow.calls.length < TELEGRAM_BUTTON_ATTEMPTS, `budget ${TELEGRAM_BUTTON_BUDGET_MS} ms stops the loop`);
});

test('isQuiet: ✅ without an action is quiet; 🟡 / 🔴 lines and other verdicts ring; [DRY-RUN] first line is skipped', () => {
  assert.equal(isQuiet('✅ hotovo'), true);
  assert.equal(isQuiet('[DRY-RUN] nic\n✅ hotovo'), true);
  assert.equal(isQuiet('✅ hotovo\n🟡 #3 odloženo → řekni Chatu'), false);
  assert.equal(isQuiet('🔴 spadlo'), false);
  assert.equal(isQuiet(''), false);
});

// parity: inNightQuiet: hranice 22:00 a 07:00 Praha, přes půlnoc, letní i zimní čas
test('inNightQuiet: boundaries 22:00 and 07:00, across midnight, summer and winter time', () => {
  const q = (iso, wf = 'captain.yml') => inNightQuiet(new Date(iso), { GITHUB_WORKFLOW_REF: REF(wf) }, release);
  assert.equal(q('2026-11-11T20:59:00Z'), false);
  assert.equal(q('2026-11-11T21:00:00Z'), true);
  assert.equal(q('2026-11-11T05:59:00Z'), true);
  assert.equal(q('2026-11-11T06:00:00Z'), false);
  assert.equal(q('2026-10-09T19:59:00Z'), false);
  assert.equal(q('2026-10-09T20:00:00Z'), true);
});

// parity: inNightQuiet: fail safe — jiný workflow, chybějící ref, chybějící / neplatná sekce nebo prázdný seznam = zprávy chodí
test('inNightQuiet: fail safe - other workflow, missing ref, missing / invalid section or empty list = messages go out', () => {
  const env = { GITHUB_WORKFLOW_REF: REF('captain.yml') };
  assert.equal(inNightQuiet(NIGHT, env, release), true);
  assert.equal(inNightQuiet(NIGHT, { GITHUB_WORKFLOW_REF: REF('night-summary.yml') }, release), false);
  assert.equal(inNightQuiet(NIGHT, {}, release), false);
  assert.equal(inNightQuiet(NIGHT, env, {}), false);
  assert.equal(inNightQuiet(NIGHT, env, null), false);
  for (const quietHours of [undefined, { from: '22:00', to: '07:00' }, { from: '22:00', to: '07:00', workflows: [] }, { from: '25:00', to: '07:00', workflows: ['captain.yml'] }, { from: '07:00', to: '07:00', workflows: ['captain.yml'] }]) {
    assert.equal(inNightQuiet(NIGHT, env, { quietHours }), false);
  }
});

// parity: TG-MENE-1: výchozí režim je always; ✅ bez akce se v 12:00 z libovolného workflow nepošle
// parity: TG-MENE-1: 🟡, 🔴, tlačítko, silent:false i digest se pošlou i v režimu always
// parity: TG-MENE-1: režim always platí jen v CI (GITHUB_ACTIONS) a režim night chová jako dřív
test('quiet mode always: ✅ without an action is dropped in CI at any hour; 🟡, 🔴, buttons, silent:false and digest go out', async () => {
  const net = fakeNet();
  const a = make(net);
  const dropped = await a.send({ text: '✅ Kapitán — sloučeno 1: #7' }, { env: CI_ENV, now: DAY, release });
  assert.deepEqual([dropped.sent, dropped.reason, net.calls.length], [false, 'no action (quiet mode)', 0]);
  for (const m of [{ text: '🟡 #7 odloženo → řekni Chatu' }, { text: '🔴 spadlo' }, { text: '✅ ok', replyMarkup: { inline_keyboard: [] } }, { text: '✅ ok', silent: false }, { text: '✅ denní shrnutí', digest: true }]) {
    assert.equal((await a.send(m, { env: CI_ENV, now: DAY, release })).sent, true, m.text);
  }
  // outside CI the mode `always` drops nothing
  assert.equal((await a.send({ text: '✅ ok' }, { env: ENV, now: DAY, release })).sent, true);
});

// parity: noční souhrn bez akce (✅ sloučeno, dry-run) se nepošle; ve dne ano (tichý)
// parity: noční ship-blocked, chyba, master-red a 🟡 akce projdou (tiše jen ✅ bez akce)
// parity: noční zpráva s tlačítkem nebo výslovně hlasitá projde; jiný workflow (ranní souhrn noci) projde
test('quiet mode night: only inside quietHours of the listed workflows; mode never: nothing dropped', async () => {
  const cfg = (quietMode) => ({ adapterOptions: { 'notify-telegram': { quietMode } } });
  const env = { ...ENV, GITHUB_WORKFLOW_REF: REF('captain-after.yml') };
  const net = fakeNet();
  const night = make(net, { config: cfg('night') });
  assert.equal((await night.send({ text: '✅ ok' }, { env, now: NIGHT, release })).reason, 'night quiet');
  assert.equal((await night.send({ text: '✅ ok' }, { env, now: DAY, release })).sent, true);
  assert.equal((await night.send({ text: '🔴 chyba' }, { env, now: NIGHT, release })).sent, true);
  assert.equal((await night.send({ text: '✅ ok' }, { env, now: NIGHT })).sent, true); // no release data = fail safe
  assert.equal((await night.send({ text: '🟡 #7 odloženo → řekni Chatu' }, { env, now: NIGHT, release })).sent, true);
  assert.equal((await night.send({ text: '✅ ok', replyMarkup: { inline_keyboard: [] } }, { env, now: NIGHT, release })).sent, true);
  assert.equal((await night.send({ text: '✅ ok', silent: false }, { env, now: NIGHT, release })).sent, true);
  assert.equal((await night.send({ text: '✅ ok' }, { env: { ...ENV, GITHUB_WORKFLOW_REF: REF('night-summary.yml') }, now: NIGHT, release })).sent, true);
  assert.equal((await make(net, { config: cfg('never') }).send({ text: '✅ ok' }, { env: { ...CI_ENV, GITHUB_WORKFLOW_REF: env.GITHUB_WORKFLOW_REF }, now: NIGHT, release })).sent, true);
  assert.equal(droppedQuiet('✅ ok', { env: CI_ENV, mode: 'never' }), null);
});

// parity: notify: ✅ bez akce je tichá (disable_notification), 🟡 / 🔴 / zpráva s tlačítkem zvoní, jde přebít
test('silent flag: ✅ without an action is sent quietly (disable_notification), a button message is loud, `silent` overrides, digest is quiet', async () => {
  const net = fakeNet();
  const a = make(net);
  await a.send({ text: '✅ ok' }, { env: ENV });
  await a.send({ text: '🔴 chyba' }, { env: ENV });
  await a.send({ text: '🟡 schválit', replyMarkup: { inline_keyboard: [] } }, { env: ENV });
  await a.send({ text: '🔴 chyba', silent: true }, { env: ENV });
  await a.send({ text: '🔴 shrnutí', digest: true }, { env: ENV });
  assert.deepEqual(net.calls.map((c) => c.body.disable_notification === true), [true, false, false, true, true]);
});

test('empty text sends nothing; the buttons go to Telegram only and the hook gets neither buttons nor secrets', async () => {
  const net = fakeNet();
  const seen = [];
  const a = make(net, { onMessage: async (m) => { seen.push(m); throw new Error('hook failure must not matter'); } });
  assert.equal((await a.send({ text: '  ' }, { env: ENV })).reason, 'empty message');
  assert.equal(net.calls.length, 0);
  const markup = { inline_keyboard: [[{ text: 'ok', callback_data: `bap:${'N'.repeat(22)}:7` }]] };
  const r = await a.send({ level: 'warn', text: `🟡 ${TOKEN}`, replyMarkup: markup }, { env: ENV });
  assert.equal(r.sent, true);
  assert.deepEqual(net.calls[0].body.reply_markup, markup);
  assert.equal(JSON.stringify(seen).includes('callback_data'), false);
  assert.equal(JSON.stringify(seen).includes(TOKEN), false);
});

test('no token or chat id in the adapter code, tests-independent: a scan of the adapter sources', async () => {
  const { readFileSync, readdirSync } = await import('node:fs');
  const dirs = ['adapters/notify-telegram', 'adapters/approve-telegram'];
  const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (e.name === '__tests__' ? [] : walk(`${d}/${e.name}`)) : [`${d}/${e.name}`]));
  for (const f of dirs.flatMap(walk)) {
    const src = readFileSync(f, 'utf8');
    assert.doesNotMatch(src, /\b\d{6,}:[A-Za-z0-9_-]{30,}\b/, f);
    assert.doesNotMatch(src, /process\.env\.TELEGRAM_/, f);
  }
});

test('T94o: a message that is quiet in the chat asks for nothing in the signed copy either', () => {
  for (const text of ['✅ a', '✅ a\n⚠️ b', '[DRY-RUN]\n✅ a']) assert.deepEqual([isQuiet(text), attentionOf({ text })], [true, 'info'], text);
  for (const text of ['🟡 a', '✅ a\n🔴 b']) assert.deepEqual([isQuiet(text), attentionOf({ text }) === 'info'], [false, false], text);
});
