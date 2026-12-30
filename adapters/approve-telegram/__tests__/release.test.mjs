// T95c2 (#924): the message and the buttons for a version of the mobile app. No network (a fake sender).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { missingKeys, resetMissing } from '#core/i18n/index.mjs';
import { createApproveTelegram } from '../index.mjs';
import { CALLBACK_MAX_BYTES, parseReleaseCallback, releaseCallbackData } from '../lib/callback.mjs';

const SHA = 'a1'.repeat(20), YES = 'Y'.repeat(22), NO = 'N'.repeat(22);
const REQ = { kind: 'release', repo: 'acme/demo', runUrl: '', items: [], more: 0, version: '1.4.3', tag: 'v1.4.3-rc1', sha: SHA, platforms: ['android', 'ios'], inFiles: '1.4.3', tokens: { approve: YES, reject: NO }, lang: 'cs' };
async function send(over = {}) {
  const sent = [], calls = [];
  const a = createApproveTelegram({ notify: { send: async (m) => { sent.push(m); return { sent: true }; } }, config: { events: { url: 'https://dash.example.test' } }, env: { FACTORY_EVENT_HMAC: 'x', GITHUB_SHA: SHA }, fetchImpl: async (...c) => { calls.push(c); return { ok: true }; } });
  return { a, r: await a.deliver({ ...REQ, ...over }), sent, calls };
}

test('the message in every language says what, for which phones and that nothing goes to a store; each button comes back as its own action', async () => {
  resetMissing();
  for (const lang of ['cs', 'en', 'de']) {
    const { a, r, sent, calls } = await send({ lang, compareUrl: `https://github.com/acme/demo/compare/v1.4.2-rc1...${SHA}`, changes: 12 });
    assert.equal(r.sent, true);
    for (const part of ['1.4.3', 'Android + iPhone', '12', 'v1.4.3-rc1', SHA.slice(0, 12)]) assert.ok(sent[0].text.includes(part), `${lang}: ${part}`);
    const [yes, no] = sent[0].replyMarkup.inline_keyboard[0].map((b) => a.parseResponse(b.callback_data));
    assert.deepEqual([yes, no], [{ kind: 'release', action: 'approve', nonce: YES, sha: SHA }, { kind: 'release', action: 'reject', nonce: NO, sha: SHA }]);
    assert.equal(calls.length, 1, 'one signed copy for the dashboard of the project');
    const { type, version, nonces } = JSON.parse(calls[0][1].body);
    assert.deepEqual([type, version, nonces], ['mr', '1.4.3', { approve: YES, reject: NO }]);
  }
  assert.deepEqual(missingKeys(), []);
});

test('the first version, a different and an unclear number in the project are said', async () => {
  assert.match((await send()).sent[0].text, /první verze/);
  assert.match((await send({ inFiles: '1.4.2' })).sent[0].text, /napsaná verze 1\.4\.2/);
  assert.match((await send({ inFiles: null })).sent[0].text, /nejde jednoznačně/);
});

test('a malformed request is never delivered; a foreign button is not a release', async () => {
  for (const bad of [{ version: '1.4.3 x' }, { higher: 'x' }, { inFiles: '1 https://x' }, { tag: 'v1 2' }, { sha: 'x' }, { platforms: [] }, { platforms: ['web'] }, { compareUrl: 'https://evil.example.test/' }, { tokens: { approve: YES, reject: YES } }, { tokens: { approve: 'x', reject: NO } }]) {
    const { r, sent } = await send(bad);
    assert.deepEqual([r.sent, sent.length], [false, 0], JSON.stringify(bad));
  }
  assert.ok(Buffer.byteLength(releaseCallbackData('approve', YES, SHA)) <= CALLBACK_MAX_BYTES);
  for (const x of ['', null, `nfa:${YES}:${'A'.repeat(27)}`, `mra:${YES}:x`, `xmra:${YES}:${'A'.repeat(27)}`]) assert.equal(parseReleaseCallback(x), null, String(x));
});
