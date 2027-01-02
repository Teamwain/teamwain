// T10g: one human sentence per queue state, the estimate only from real history, never invented.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { humanStatus, stateOf, estimateMinutes } from '../status.mjs';
import { TOKENS } from '#core/protocol/tokens.mjs';
import { missingKeys, resetMissing } from '#core/i18n/index.mjs';

const URL = 'https://github.com/o/r/pull/7';
describe('stateOf', () => {
  test('reads cs, en and project labels (objects or strings); the later stage wins', () => {
    assert.equal(stateOf(['prompt:bezi']), 'bezi');
    assert.equal(stateOf([{ name: 'prompt:running' }]), 'bezi');
    assert.equal(stateOf(['PROMPT:Review']), 'review');
    assert.equal(stateOf(['stav:hotovo'], { labels: { state: { slouceno: 'stav:hotovo' } } }), 'slouceno');
    assert.equal(stateOf(['prompt:ready', 'prompt:running']), 'bezi');
    assert.equal(stateOf(['bug']), null);
    assert.equal(stateOf(undefined), null);
  });
  test('every state of the registry is understood', () => {
    for (const s of ['navrh', 'pripraveno', 'bezi', 'review', 'slouceno', 'blokovano']) for (const l of ['cs', 'en']) assert.equal(stateOf([TOKENS[`label.${s}`][l]]), s);
  });
});
describe('waiting for its turn (T35k, #1169)', () => {
  test('its own state and sentence in every language; a task started by hand is ready, a draft label loses', () => {
    for (const l of ['cs', 'en', 'de']) assert.equal(stateOf([TOKENS['label.veFronte'][l]]), 'veFronte');
    const say = (lang) => humanStatus({ labels: ['prompt', TOKENS['label.veFronte'][lang]] }, lang);
    assert.deepEqual(['cs', 'en', 'de'].map((l) => [say(l).id, say(l).text.split(' – ')[0]]), [['queued', 'Čeká na řadu'], ['queued', 'Waiting for its turn'], ['queued', 'Wartet, bis es an der Reihe ist']]);
    assert.equal(stateOf(['prompt:ve-fronte', 'prompt:pripraveno']), 'pripraveno'); assert.equal(stateOf(['prompt:navrh', 'prompt:ve-fronte']), 'veFronte');
  });
});
describe('estimateMinutes', () => {
  test('median rounded up to 5 min; fewer than 3 usable samples = null', () => {
    assert.equal(estimateMinutes([]), null);
    assert.equal(estimateMinutes([10, 12]), null);
    assert.equal(estimateMinutes([10, 12, NaN, -3, 'x']), null);
    assert.equal(estimateMinutes([8, 12, 40]), 15);
    assert.equal(estimateMinutes([10, 10, 10]), 10);
    assert.equal(estimateMinutes([1, 1, 1]), 5);
    assert.equal(estimateMinutes(undefined), null);
  });
});
describe('humanStatus', () => {
  test('cs sentences from the issue; "tap here" carries the link, the others do not', () => {
    resetMissing();
    assert.equal(humanStatus({ labels: ['prompt:bezi'] }, 'cs').text, 'AI na tom pracuje.');
    const r = humanStatus({ labels: ['prompt:review'], url: URL }, 'cs');
    assert.equal(r.text, 'Čeká na vaše schválení – klepněte sem.');
    assert.equal(r.markdown, `[${r.text}](${URL})`);
    assert.equal(humanStatus({ merged: true, labels: [] }, 'cs').text, 'Hotovo, otevřete appku.');
    assert.equal(humanStatus({ labels: ['prompt:bezi'], url: URL }, 'cs').markdown, 'AI na tom pracuje.');
    assert.deepEqual(missingKeys(), []);
  });
  test('en sentences; closed / unknown have their own text', () => {
    assert.equal(humanStatus({ labels: ['prompt:running'] }, 'en').text, 'The AI is working on it.');
    assert.equal(humanStatus({ labels: [], closed: true }, 'en').id, 'closed');
    assert.equal(humanStatus({ labels: [] }, 'en').id, 'unknown');
    assert.equal(humanStatus({ labels: ['prompt:blocked'] }, 'en').id, 'blocked');
  });
  test('the estimate is shown only while the AI works and only with enough history', () => {
    assert.equal(humanStatus({ labels: ['prompt:bezi'], history: [8, 12, 40] }, 'cs').text, 'AI na tom pracuje. Obvykle to trvá asi 15 min.');
    assert.equal(humanStatus({ labels: ['prompt:bezi'], history: [8, 12] }, 'cs').estimateMinutes, null);
    assert.equal(humanStatus({ labels: ['prompt:pripraveno'], history: [8, 12, 40] }, 'cs').estimateMinutes, null);
  });
  test('a link that is not https is never put into markdown', () => {
    assert.equal(humanStatus({ labels: ['prompt:review'], url: 'javascript:alert(1)' }, 'en').markdown, 'Waiting for your approval – tap here.');
  });
});
