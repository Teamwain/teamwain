// T83a (#812): the cards of ChatGPT, Copilot and Google say "coming soon" before anyone clicks; an older draft with such a choice is not stuck.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { json, mutant, wiz } from './helpers.mjs';

const M = wiz('model');
const NT = wiz('notoken');
const R = wiz('render');
const LANGUAGES = ['en', 'cs', 'de'];
const cat = Object.fromEntries(LANGUAGES.map((l) => [l, json(`locales/${l}/wizard.json`)]));
const cfg = { ...json('wizard/config.json'), loginUrl: '/api/login', backendUrl: 'https://worker.example.test' };
const demo = { exists: true, appInstalled: true, scope: 'selected' };
const state = (choice, o = {}) => ({ ...M.initialState('en'), screen: 'ai', login: 'jana', project: { name: 'muj-obchod', lookup: demo, waiting: false, failures: 0 }, ai: { choice, window: 'day' }, ...o });
const html = (st, lang = 'en', render = R) => render.render({ ...st, lang }, cat[lang], cfg);
const SOON = ['chatgpt', 'copilot', 'google'];
const radio = (out, value) => new RegExp(`<input type="radio" name="ai"[^>]*value="${value}"[^>]*>`).exec(out)?.[0] ?? '';

function check(render) {
  for (const l of LANGUAGES) {
    const out = html(state('claude'), l, render);
    for (const k of SOON) {
      assert.match(radio(out, k), / disabled>$/, `${l}/${k}: cannot be picked`);
      assert.doesNotMatch(radio(out, k), /data-field|checked/, `${l}/${k}`);
    }
    assert.equal(out.split(`<span class="cx">${cat[l]['ai.soon.badge']}</span>`).length - 1, SOON.length, l);
    assert.doesNotMatch(out, /finish-provider|copilot-authorize|codex-login|coding_agent/, `${l}: no dead-end button or link`);
    assert.doesNotMatch(radio(out, 'claude'), /disabled/, l);
    assert.match(out, /data-action="finish-claude"/, l);
  }
}

describe('T83a: "coming soon" AI cards', () => {
  test('the list is the three unfinished ones; every id of model.js but Claude is on it', () => {
    assert.deepEqual(NT.SOON_CHOICES, SOON);
    assert.deepEqual(NT.AI_CARDS, ['claude', ...SOON]);
    for (const k of M.AIS) assert.ok(NT.AI_CARDS.includes(k), k);
  });
  test('the cards cannot be selected and lead nowhere; Claude is unchanged (en, cs, de)', () => check(R));
  test('mutation: a selectable "coming soon" card is caught', () => {
    const m = mutant('render', '\'" disabled><span class="ct">\'', '\'"><span class="ct">\'', { model: M, notoken: NT, server: wiz('server'), budget: wiz('budget'), build: wiz('build'), 'claude-steps': wiz('claude-steps'), invite: wiz('invite') });
    assert.throws(() => check(m), assert.AssertionError);
  });
  test('an older draft with another AI: no button, a plain sentence, nothing picked; picking Claude finishes it', () => {
    for (const choice of ['chatgpt', 'copilot']) for (const l of LANGUAGES) {
      const st = state(choice, { problem: null });
      const out = html(st, l);
      assert.ok(out.includes(R.esc(cat[l]['ai.soon.pick'])), `${choice} ${l}`);
      assert.doesNotMatch(out, /data-action="(finish|retry)|class="card need"| checked/, `${choice} ${l}`);
      assert.doesNotMatch(radio(out, 'claude'), /disabled/);
      assert.match(radio(out, 'claude'), /data-field="aiChoice"/, 'the switch is one click');
      assert.match(out, /data-action="back"/);
      const after = html({ ...st, ai: { ...st.ai, choice: 'claude' } }, l); // what app.js does on the change of the radio
      assert.match(after, /data-action="finish-claude"/, `${choice} ${l}`);
      assert.equal(M.buildAnswers({ ...st, ai: { ...st.ai, choice: 'claude' } }).sessions, 'claude-routines');
    }
  });
  test('the welcome text promises only what works today', () => {
    for (const l of LANGUAGES) {
      assert.doesNotMatch(cat[l]['intro.lead'], /(Claude, ChatGPT|ChatGPT (nebo|or|oder) GitHub)/, l);
      assert.match(cat[l]['intro.lead'], /Claude.*ChatGPT, Copilot/s, l);
    }
  });
});
