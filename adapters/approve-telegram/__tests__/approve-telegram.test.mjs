// Tests of the approve-telegram adapter. No network: the notify client is a fake that records what would be sent.
// Test names that start like the upstream ones are ported from release/__tests__/{b-approval,b-approval-flow,workflows-approval}.test.mjs and ops/__tests__/unveto.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertApproveAdapter, probeApproveAdapter } from '#core/adapters/contract.mjs';
import { B_MAX_PRS, newNonce, parseTapInputs } from '#core/approval/b-approval.mjs';
import { newNonce as newWfNonce } from '#core/approval/workflows-approval.mjs';
import { safeDeliver } from '#core/approval/deliver.mjs';
import { createNotifyTelegram } from '#adapters/notify-telegram/index.mjs';
import { findTelegramPii, redactForTelegram } from '#adapters/notify-telegram/lib/pii.mjs';
import { createApproveTelegram, create } from '../index.mjs';
import { callbackData, fitPrs, parseCallbackData, requestKeyboard, workflowsCallbackData, workflowsKeyboard } from '../lib/callback.mjs';
import { approvalMessage, requestMessage } from '../lib/messages.mjs';
import { parseUnvetoCommand, parseVetoCommand } from '../lib/veto.mjs';

const NONCE = 'A'.repeat(22);
const RNONCE = 'R'.repeat(22);
const SHA = 'a'.repeat(40);
const REPO = 'acme/demo';
const TOKEN = `${'7'.repeat(9)}:${'A'.repeat(35)}`; // fake bot-token shape
const ENV = { TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_CHAT_ID: '-100123' };

/** Fake notify adapter: records messages, answers like the real one. */
function fakeNotify(result = { sent: true, ref: '9' }) {
  const sent = [];
  return { sent, send: async (msg, ctx) => { sent.push({ msg, ctx }); return result; } };
}
const bRequest = (over = {}) => ({ kind: 'b', repo: REPO, runUrl: 'https://github.com/acme/demo/actions/runs/5', items: [{ n: 7, sha: SHA, what: 'mění funkci', verdict: 'bez nálezů' }], tokens: { approve: NONCE, reject: RNONCE }, more: 0, ...over });
const wfRequest = (over = {}) => ({ kind: 'workflows', repo: REPO, runUrl: '', items: [{ n: 7, sha: SHA }], tokens: { approve: NONCE }, more: 0, ...over });

test('contract: approve-telegram satisfies the approve contract and probes without touching the network', async () => {
  const net = fakeNotify();
  const a = assertApproveAdapter(createApproveTelegram({ notify: net }), 'telegram');
  await probeApproveAdapter(a);
  assert.equal(net.sent.length, 0, 'the probe request has no items → nothing is sent');
});

test('tlačítka: bap:/brj:<nonce>:<PR>.<PR>, vždy ≤ 64 bajtů, seznam vzestupně; cokoli jiného se nepřijme', () => {
  const nonce = newNonce();
  assert.match(nonce, /^[A-Za-z0-9_-]{22}$/);
  const p = (d) => parseCallbackData(d);
  assert.deepEqual(p(callbackData('approve', nonce, [616, 617])), { kind: 'b', action: 'approve', nonce, prs: [616, 617] });
  assert.deepEqual(p(callbackData('reject', nonce, [616])), { kind: 'b', action: 'reject', nonce, prs: [616] });
  const six = [1234567, 1234568, 1234569, 1234570, 1234571, 1234572];
  assert.ok(Buffer.byteLength(callbackData('approve', nonce, six)) > 64, 'six seven-digit numbers do not fit');
  assert.equal(fitPrs(six).length, 4, 'fitPrs drops the highest numbers until the button fits into 64 bytes');
  assert.deepEqual(fitPrs([640, 616, 616, 700, 5, 6, 7, 8, 9]), [5, 6, 7, 8, 9, 616], 'unique, ascending, at most B_MAX_PRS');
  assert.equal(B_MAX_PRS, 6, 'the adapter cap equals the core cap');
  for (const bad of ['bap:short:7', `bap:${NONCE}`, `bap:${NONCE}:`, `bap:${NONCE}:0`, `bap:${NONCE}:7.7`, `bap:${NONCE}:8.7`, `bap:${NONCE}:7,8`, `wfa:7:short`,
    `bap:${NONCE}:1.2.3.4.5.6.7`, `bap:${NONCE}:${'1234567.'.repeat(6)}1234567`, null, undefined, 5, {}]) assert.equal(p(bad), null, String(bad));
  assert.deepEqual(requestKeyboard({ approve: NONCE, reject: RNONCE }, [7, 8]).inline_keyboard[0].map((b) => [b.text, b.callback_data]), [['✅ Schválit vše', `bap:${NONCE}:7.8`], ['🚫 Zamítnout', `brj:${RNONCE}:7.8`]]);
});

test('nonce a tlačítko: 22 znaků base64url, callback_data ≤ 64 bajtů, tam a zpět', () => {
  const n1 = newWfNonce();
  assert.match(n1, /^[A-Za-z0-9_-]{22}$/);
  assert.notEqual(n1, newWfNonce());
  const data = workflowsCallbackData(1234567, n1);
  assert.ok(Buffer.byteLength(data) <= 64);
  assert.deepEqual(parseCallbackData(data), { kind: 'workflows', action: 'approve', nonce: n1, prs: [1234567] });
  for (const bad of ['wfa:7:short', `wfa:0:${NONCE}`, `approve:7:${NONCE}`, `wfa:7:${NONCE}:x`, null]) assert.equal(parseCallbackData(bad), null);
  assert.deepEqual(workflowsKeyboard(7, NONCE), { inline_keyboard: [[{ text: '✅ Schválit', callback_data: `wfa:7:${NONCE}` }]] });
});

test('parseResponse: bare callback_data, callback_query and a whole update are understood; garbage and non-strings give null', () => {
  const a = createApproveTelegram({ notify: fakeNotify() });
  const want = { kind: 'b', action: 'approve', nonce: NONCE, prs: [7, 8] };
  const data = `bap:${NONCE}:7.8`;
  assert.deepEqual(a.parseResponse(data), want);
  assert.deepEqual(a.parseResponse({ data }), want);
  assert.deepEqual(a.parseResponse({ callback_query: { data } }), want);
  for (const bad of [undefined, null, 0, [], {}, { data: 5 }, { callback_query: {} }, '', '\u0000 not a response {', `bap:${NONCE}:8.7`, `${data}\n`]) assert.equal(a.parseResponse(bad), null, JSON.stringify(bad));
  // the output is safe for the core: it goes through parseTapInputs (strict shapes, duplicates, cap)
  const r = a.parseResponse(data);
  assert.deepEqual(parseTapInputs({ action: r.action, prs: r.prs.join(','), run: '123', nonce: r.nonce }), { action: 'approve', prs: [7, 8], run: '123', nonce: NONCE });
});

test('deliver b: one loud message with both buttons, the PRs ascending, the link composed from the number, the run link last', async () => {
  const net = fakeNotify();
  const a = createApproveTelegram({ notify: net });
  const req = bRequest({ items: [{ n: 9, sha: SHA, what: 'B', verdict: 'k opravě' }, { n: 7, sha: SHA, what: 'A', verdict: 'bez nálezů' }], more: 2 });
  assert.deepEqual(await safeDeliver((r) => a.deliver(r), req), { sent: true, ref: '9' });
  const { msg } = net.sent[0];
  assert.equal(msg.silent, false);
  assert.match(msg.text, /^🟡 Schválit 2 změny řídicího systému\?/);
  assert.ok(msg.text.indexOf('#7 —') < msg.text.indexOf('#9 —'));
  assert.match(msg.text, /https:\/\/github\.com\/acme\/demo\/pull\/7/);
  assert.match(msg.text, /Dalších 2 počká/);
  assert.deepEqual(msg.links, [req.runUrl]);
  assert.deepEqual(msg.replyMarkup.inline_keyboard[0].map((b) => b.callback_data), [`bap:${NONCE}:7.9`, `brj:${RNONCE}:7.9`]);
});

test('deliver b → parseResponse round trip: the tap gives back exactly the tokens the core generated', async () => {
  const net = fakeNotify();
  const a = createApproveTelegram({ notify: net });
  const tokens = { approve: newNonce(), reject: newNonce() };
  await a.deliver(bRequest({ tokens }));
  const [ok, no] = net.sent[0].msg.replyMarkup.inline_keyboard[0].map((b) => a.parseResponse({ callback_query: { data: b.callback_data } }));
  assert.deepEqual(ok, { kind: 'b', action: 'approve', nonce: tokens.approve, prs: [7] });
  assert.deepEqual(no, { kind: 'b', action: 'reject', nonce: tokens.reject, prs: [7] });
});

test('deliver workflows: one PR, a button wfa:<PR>:<nonce>, round trip to kind workflows', async () => {
  const net = fakeNotify();
  const a = createApproveTelegram({ notify: net });
  assert.equal((await a.deliver(wfRequest())).sent, true);
  const btn = net.sent[0].msg.replyMarkup.inline_keyboard[0];
  assert.equal(btn.length, 1);
  assert.equal(btn[0].callback_data, `wfa:7:${NONCE}`);
  assert.deepEqual(a.parseResponse(btn[0].callback_data), { kind: 'workflows', action: 'approve', nonce: NONCE, prs: [7] });
});

test('deliver fails closed: bad kind, no items, bad / equal tokens, PR numbers that do not fit one button, a failing channel', async () => {
  const net = fakeNotify();
  const a = createApproveTelegram({ notify: net });
  const cases = [
    [undefined, /unknown approval kind/], [{ ...bRequest(), kind: 'x' }, /unknown approval kind/], [bRequest({ items: [] }), /no items/],
    [bRequest({ items: [{ n: 0, sha: SHA }] }), /invalid PR number/], [bRequest({ tokens: { approve: 'short', reject: RNONCE } }), /approve token/],
    [bRequest({ tokens: { approve: NONCE } }), /reject token/], [bRequest({ tokens: { approve: NONCE, reject: NONCE } }), /reject token/],
    [wfRequest({ items: [{ n: 7, sha: 'nope' }] }), /exactly one PR/], [wfRequest({ items: [{ n: 7, sha: SHA }, { n: 8, sha: SHA }] }), /exactly one PR/],
    [bRequest({ items: [1234567, 1234568, 1234569, 1234570, 1234571, 1234572].map((n) => ({ n, sha: SHA })) }), /do not fit into one button/],
  ];
  for (const [req, re] of cases) {
    const r = await a.deliver(req);
    assert.equal(r.sent, false);
    assert.match(r.error, re);
  }
  assert.equal(net.sent.length, 0, 'nothing was sent for an invalid request');
  const failing = createApproveTelegram({ notify: fakeNotify({ sent: false, error: 'HTTP 401' }) });
  assert.deepEqual(await failing.deliver(bRequest()), { sent: false, error: 'HTTP 401' });
  assert.deepEqual(await createApproveTelegram({ notify: fakeNotify({ sent: false, reason: 'night quiet' }) }).deliver(bRequest()), { sent: false, error: 'night quiet' });
});

test('step approvals (level B, /schvaluji) are never granted by this adapter; denial messages as upstream', async () => {
  const a = createApproveTelegram({ notify: fakeNotify() });
  assert.equal((await a.request({ level: 'B', subject: 'deploy x' })).state, 'denied');
  const v = await a.verify({ level: 'B', subject: 'deploy x', sha: SHA });
  assert.deepEqual([v.ok, v.code], [false, 2]);
  assert.equal(a.denialMessage(2, 'B', 'iam-apply 2026-10-14'), '❌ chybí schválení: /schvaluji iam-apply 2026-10-14');
  assert.match(a.denialMessage(3, 'C', 'x'), /jen vlastník mimo systém/); // T2l4: the owner's name is data, the default is neutral
  assert.match(a.denialMessage(1, 'B', 'x', 'síť'), /nejde ověřit \(kód 1\): síť — nic neprovedeno/);
});

test('Telegram: zpráva s tlačítky je hlasitá, nonce jen v reply_markup (ne v logu ani souhrnu), osobní údaje se filtrují', async () => {
  const bodies = [];
  const logs = [];
  const orig = console.log;
  console.log = (...x) => logs.push(x.join(' '));
  try {
    const notify = createNotifyTelegram({ fetchImpl: async (_u, init) => { bodies.push(JSON.parse(init.body)); return { ok: true, status: 200, json: async () => ({}) }; } });
    const r = await createApproveTelegram({ notify }).deliver(bRequest({ items: [{ n: 7, sha: SHA, what: 'píše jan@example.com', verdict: 'bez nálezů' }] }), { env: ENV });
    assert.equal(r.sent, true);
  } finally { console.log = orig; }
  assert.equal(bodies[0].disable_notification, undefined, 'the request rings');
  assert.equal(bodies[0].reply_markup.inline_keyboard[0][0].callback_data, `bap:${NONCE}:7`);
  assert.ok(!logs.join('\n').includes(NONCE));
  assert.ok(!bodies[0].text.includes(NONCE) && !bodies[0].text.includes('jan@example.com'));
  assert.match(bodies[0].text, /^🟡 Schválit 1 změnu/);
});

test('Telegram: zpráva bez osobních údajů a bez titulku (#N, odkaz složený z čísla, krátké sha), tlačítko jen v reply_markup, ne v logu', async () => {
  const text = approvalMessage({ n: 7, sha: SHA, repo: REPO, title: 'TG-1 fix @jan https://evil/ /schvaluji deploy-admin 2026-10-16' });
  assert.equal(text, `🟡 Schválit sloučení? #7 mění workflow\nhttps://github.com/acme/demo/pull/7\nBrána zelená (${SHA.slice(0, 12)}). Sloučí se jen tahle verze.\nPlatí 24 h. Neschválíš-li, nic se nestane; kapitán PR vezme znovu v dalším okně.`);
  assert.doesNotMatch(text, /@|evil|schvaluji|TG-1|claude\//, 'a title (or a code from it) never gets into an approval request');
  assert.equal((text.match(/https?:\/\/\S+/g) ?? []).length, 1, 'a single link, composed from the PR number');
  assert.ok(!text.includes(SHA), 'the sha is cut to 12 characters');
  const net = fakeNotify();
  const logs = [];
  const orig = console.log;
  console.log = (...x) => logs.push(x.join(' '));
  try { await createApproveTelegram({ notify: net }).deliver(wfRequest()); } finally { console.log = orig; }
  assert.equal(net.sent[0].msg.replyMarkup.inline_keyboard[0][0].callback_data, `wfa:7:${NONCE}`);
  assert.ok(!net.sent[0].msg.text.includes(NONCE));
  assert.ok(!logs.join('\n').includes(NONCE), 'the nonce must not reach the log');
});

test('Telegram (#476): text jde přes redactForTelegram, tlačítko s nonce beze změny; zprávy Z filtr nemění (nic v nich není)', async () => {
  const m = approvalMessage({ n: 7, sha: SHA, repo: REPO });
  assert.equal(redactForTelegram(m), m);
  assert.deepEqual(findTelegramPii(m), []);
  assert.equal(redactForTelegram(requestMessage([{ n: 7, what: 'x', verdict: 'bez nálezů' }], { repo: REPO })).includes('pull/7'), true);
  const bodies = [];
  const notify = createNotifyTelegram({ fetchImpl: async (_u, init) => { bodies.push(JSON.parse(init.body)); return { ok: true, status: 200, json: async () => ({}) }; } });
  const a = createApproveTelegram({ notify });
  await notify.send({ text: `${m}\ne-mail: jan@example.com`, replyMarkup: workflowsKeyboard(7, NONCE) }, { env: ENV });
  assert.ok(!bodies[0].text.includes('jan@example.com'), 'the filter runs also for a message with buttons');
  assert.ok(bodies[0].text.startsWith('🟡 Schválit sloučení? #7 mění workflow'));
  assert.equal(bodies[0].disable_notification, undefined, 'a message with a button is loud');
  assert.equal(bodies[0].reply_markup.inline_keyboard[0][0].callback_data, `wfa:7:${NONCE}`);
  assert.equal(a.parseResponse(bodies[0].reply_markup.inline_keyboard[0][0].callback_data).kind, 'workflows');
});

test('repo in the link comes from the request; an invalid repo value never produces a link to another place', () => {
  assert.match(requestMessage([{ n: 7, what: 'x', verdict: 'y' }], { repo: 'a/b' }), /github\.com\/a\/b\/pull\/7/);
  assert.match(requestMessage([{ n: 7, what: 'x', verdict: 'y' }], { repo: 'evil.test/x?y' }), /invalid\/repo\/pull\/7/);
  assert.doesNotMatch(requestMessage([{ n: 7, what: 'x\nhttps://evil.test', verdict: 'y' }], { repo: 'a/b' }), /\nhttps:\/\/evil/);
});

test('parseVetoCommand: /veto_N, /veto N, /veto_N@bot; anything else is null', () => {
  for (const [t, n] of [['/veto_7', 7], ['/veto 7', 7], ['/veto_7@pm_bot', 7], ['/veto_1234567', 1234567]]) assert.equal(parseVetoCommand(t), n, t);
  for (const t of ['/veto_0', '/veto_7 extra', '/veto', '/veto_', '/veto_-1', '/veto_7x', '/unveto_7', ' /veto_7', '/veto_12345678', null, 7, undefined]) assert.equal(parseVetoCommand(t), null, String(t));
});

test('parseUnvetoCommand: přesný tvar /unveto_N, jinak null', () => {
  assert.equal(parseUnvetoCommand('/unveto_42'), 42);
  assert.equal(parseUnvetoCommand('/unveto 42'), 42);
  assert.equal(parseUnvetoCommand('/unveto_42@pm_bot'), 42);
  for (const t of ['/unveto_0', '/unveto_42 extra', '/unveto', '/unveto_', '/unveto_-1', '/unveto_42x', '/veto_42', ' /unveto_1', null, 5]) assert.equal(parseUnvetoCommand(t), null, String(t));
});

test('T2l4: the shown name of the owner in the denial message is project data (names.owner → first trust actor → neutral); the adapter source names nobody', async () => {
  const msg = (config) => create(config).denialMessage(3, 'C', 'x');
  assert.match(msg({ names: { owner: 'Dana' }, trust: { actors: ['dana-login'] } }), /jen Dana mimo systém/);
  assert.match(msg({ trust: { actors: ['dana-login'] } }), /jen dana-login mimo systém/);
  assert.match(msg({}), /jen vlastník mimo systém/);
  const { readFileSync } = await import('node:fs');
  assert.ok(!new RegExp(['Fil' + 'ip', 'Fil' + 'HerCZ'].join('|')).test(readFileSync(new URL('../index.mjs', import.meta.url), 'utf8')));
});
