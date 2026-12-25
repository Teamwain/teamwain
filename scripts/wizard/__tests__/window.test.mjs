// T50f (#535): the hourly task works in a window (daytime 7-22 or round the clock) of the person's time zone; the zone comes from the browser and travels in the "Finish with Claude" message.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AI_WINDOW_DAY, AI_WINDOW_ALWAYS, AI_WINDOW_HOURS_RE, windowOfChoice } from '#core/dispatch/ai-mode.mjs';
import { LANGUAGES } from '#core/i18n/index.mjs';
import { wiz, mutant, json } from './helpers.mjs';

const M = wiz('model');
const state = (o = {}) => ({ ...M.initialState('cs'), hours: true, ai: { choice: 'claude', window: 'day' }, ...o }); // `day` = a draft of an older wizard

describe('T50f (#535): the hourly task works in a window of the person\'s time zone', () => {
  const cat = (lang) => JSON.parse(readFileSync(new URL(`../../../locales/${lang}/wizard.json`, import.meta.url), 'utf8'));
  const messageOf = (lang, st) => { const c = cat(lang); return M.claudeMessage(c['ai.claude.message'], 'jana', 'muj-obchod', M.claudeWhen(st, c['ai.claude.when.day'], c['ai.claude.when.night'], c['ai.claude.when.always'])); };
  test('`day` of an older draft is still 7-22 and mirrors the constant of the core; the time zone is a safe IANA name, anything else = UTC', () => {
    assert.deepEqual(M.aiWindowOf(state()), AI_WINDOW_DAY);
    assert.deepEqual(M.WINDOW_DAY, AI_WINDOW_DAY);
    assert.equal(M.aiWindowOf(state({ ai: { choice: 'claude', window: 'always' } })), AI_WINDOW_ALWAYS);
    assert.equal(M.aiWindowOf(state({ ai: { choice: 'claude', window: 'rubbish' } })), null, 'an unknown choice is no choice');
    for (const ok of ['Europe/Prague', 'America/New_York', 'Asia/Kolkata', 'UTC', 'Etc/GMT+5']) assert.equal(M.timezoneOf(ok), ok);
    for (const bad of ['', undefined, null, 'x y', 'Europe/Prague"; drop', '../etc', '1abc', 'A'.repeat(65)]) assert.equal(M.timezoneOf(bad), 'UTC', String(bad));
  });
  test('the message names the hours AND the time zone in every language; the round-the-clock choice names no hours', () => {
    for (const lang of LANGUAGES) {
      const day = messageOf(lang, state({ tz: 'America/New_York' }));
      assert.match(day, /\b7\b.*\b22\b/, lang);
      assert.ok(day.includes('America/New_York'), lang);
      assert.doesNotMatch(day, /\{[a-z]+\}/, `${lang}: no placeholder left`);
      const all = messageOf(lang, state({ tz: 'America/New_York', ai: { choice: 'claude', window: 'always' } }));
      assert.ok(!all.includes('America/New_York') && !/\b22\b/.test(all), lang);
      assert.doesNotMatch(all, /\{[a-z]+\}/, lang);
    }
    assert.match(messageOf('cs', state({ tz: 'Europe/Prague' })), /každou hodinu od 7 do 22 .*časové pásmo Europe\/Prague/);
  });
  test('the message stays within 2 000 characters and the link within its limit, even with the longest time zone name', () => {
    const longest = `Region/${'A'.repeat(56)}`; // 64 characters
    assert.equal(M.timezoneOf(longest), longest);
    for (const lang of LANGUAGES) for (const window of ['day', '23-22']) {
      const msg = messageOf(lang, state({ tz: longest, ai: { choice: 'claude', window } }));
      assert.ok(Array.from(msg).length <= M.LIMITS.message, `${lang}: ${Array.from(msg).length}`);
      assert.notEqual(M.claudeLink('https://claude.ai/new', msg), '', lang);
      assert.ok(encodeURIComponent(msg).length <= M.LIMITS.claudeUrl - 30, lang);
    }
  });
  test('T50h: hours over midnight say so in every language; hours inside one day do not', () => {
    const words = { cs: 'od 20 přes půlnoc do 6 následujícího dne', en: 'from 20 over midnight to 6 the next day', de: 'von 20 über Mitternacht bis 6 Uhr am nächsten Tag' };
    for (const lang of LANGUAGES) {
      const night = messageOf(lang, state({ tz: 'Europe/Prague', ai: { choice: 'claude', window: '20-6' } }));
      assert.ok(night.includes(words[lang]) && night.includes('Europe/Prague'), lang);
      assert.doesNotMatch(night, /\{[a-z]+\}/, lang);
      for (const window of ['8-18', '20-24']) assert.doesNotMatch(messageOf(lang, state({ ai: { choice: 'claude', window } })), /půlnoc|midnight|Mitternacht/, `${lang} ${window}`);
    }
  });
  test('T50g: the Claude path sends the window and the time zone as form keys (they become `ai.window` / `project.timezone`); the other paths send no window, only the time zone (T74g)', () => {
    const day = M.buildAnswers(state());
    const always = M.buildAnswers(state({ ai: { choice: 'claude', window: 'always' }, tz: 'Asia/Tokyo' }));
    assert.deepEqual([day.aiWindow, day.timezone, always.aiWindow, always.timezone], ['day', 'UTC', 'always', 'Asia/Tokyo']);
    const other = (o) => M.buildAnswers(state({ ai: { choice: 'chatgpt', ...o } }));
    assert.deepEqual(other({ window: 'day' }), other({ window: 'always' }));
    assert.equal('aiWindow' in other({ window: 'day' }), false);
  });
  test('the catalogs of all languages have the new keys', () => {
    for (const lang of LANGUAGES) for (const k of ['ai.claude.when.day', 'ai.claude.when.night', 'ai.claude.when.always', 'ai.window.title', 'ai.window.from', 'ai.window.to', 'ai.window.pick', 'ai.window.need', 'ai.window.same', 'ai.window.always', 'ai.window.hint']) assert.equal(typeof cat(lang)[k], 'string', `${lang} ${k}`);
  });
});

describe('T50h (#896): the person sets the hours', () => {
  const texts = json('locales/cs/wizard.json');
  const page = (window, { model = M, problem = null, screen = 'ai' } = {}) => {
    const R = model === M ? wiz('render') : mutant('render', "'use strict';", "'use strict';", { model, notoken: wiz('notoken'), server: wiz('server'), budget: wiz('budget'), build: wiz('build'), 'claude-steps': wiz('claude-steps'), invite: wiz('invite') });
    const st = model.initialState('cs');
    if (window !== undefined) st.ai.window = window;
    return R.render({ ...st, hours: true, screen, progress: { steps: [{ id: 'install', state: 'done' }, { id: 'ai', state: 'pending' }], pulpitUrl: '' }, login: 'jana', problem, tz: 'Europe/Prague', project: { ...st.project, name: 'sklad' } }, texts, { ...json('wizard/config.json'), loginUrl: '/api/login' });
  };
  /** Nothing chosen: no way to finish, and the page says why. */
  const nothingChosen = (model) => {
    const out = page(undefined, { model });
    assert.equal(model.aiWindowOf(model.initialState('cs')), null);
    assert.doesNotMatch(out, /finish-claude| selected| checked[^=]*data-field="window/);
    assert.match(out, /class="primary finish" disabled aria-describedby="window-need"/);
    assert.ok(out.includes(texts['ai.window.need']));
  };
  test('nothing is preselected and without a choice the last step cannot be finished', () => {
    nothingChosen(M);
    const preselected = mutant('model', "window: '' }", "window: 'day' }");
    assert.throws(() => nothingChosen(preselected), assert.AssertionError, 'the mutant is caught');
    for (const half of ['8-', '-18', '8-8']) assert.doesNotMatch(page(half), /finish-claude/, half);
    assert.match(page('8-8'), /id="window-same" role="alert"/);
    assert.match(page('', { problem: 'err.network' }), /data-action="retry-finish" disabled/, 'nor tried again');
  });
  test('8-18, 20-6 and "any time" can be finished; the message names the hours', () => {
    for (const [w, words] of [['8-18', 'od 8 do 18 (poslední běh před 18:00)'], ['20-6', 'od 20 přes půlnoc do 6 následujícího dne (poslední běh před 6:00)'], ['always', 'nepřetržitě']]) {
      assert.match(page(w), /data-action="finish-claude"/);
      const href = /href="(https:\/\/claude\.ai\/new[^"]+)"/.exec(page(w, { screen: 'building' }))[1];
      assert.ok(decodeURIComponent(href).includes(words), w);
      assert.ok(!page(w).includes(texts['ai.window.need']));
    }
  });
  test('the two fields and "any time" replace each other', () => {
    const st = M.initialState('cs');
    const after = (field, v) => { M.setWindow(st, field, v); return st.ai.window; };
    assert.deepEqual([after('from', '20'), after('to', '6'), after('always', true), after('from', '8'), after('always', false), after('from', ''), after('always', true), after('always', false)], ['20-', '20-6', 'always', '8-', '8-', '', 'always', '']);
  });
  test('the wizard reads a choice exactly as the core does', () => {
    assert.equal(M.WINDOW_HOURS_RE.source, AI_WINDOW_HOURS_RE.source);
    for (const w of ['day', 'always', '8-18', '20-6', '0-24', '8-8', '25-3', '-1-5', '8', 'text', '']) assert.deepEqual(M.windowOf(w), windowOfChoice(w), w);
  });
});
