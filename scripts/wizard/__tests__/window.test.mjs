// T50f (#535): the hourly task works in a window (daytime 7-22 or round the clock) of the person's time zone; the zone comes from the browser and travels in the "Finish with Claude" message.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AI_WINDOW_DAY, AI_WINDOW_ALWAYS } from '#core/dispatch/ai-mode.mjs';
import { LANGUAGES } from '#core/i18n/index.mjs';
import { wiz } from './helpers.mjs';

const M = wiz('model');
const state = (o = {}) => ({ ...M.initialState('cs'), ...o });

describe('T50f (#535): the hourly task works in a window of the person\'s time zone', () => {
  const cat = (lang) => JSON.parse(readFileSync(new URL(`../../../locales/${lang}/wizard.json`, import.meta.url), 'utf8'));
  const messageOf = (lang, st) => { const c = cat(lang); return M.claudeMessage(c['ai.claude.message'], 'jana', 'muj-obchod', M.claudeWhen(st, c['ai.claude.when.day'], c['ai.claude.when.always'])); };
  test('the default is daytime 7-22 and mirrors the constant of the core; the time zone is a safe IANA name, anything else = UTC', () => {
    assert.equal(state().ai.window, 'day');
    assert.deepEqual(M.aiWindowOf(state()), AI_WINDOW_DAY);
    assert.deepEqual(M.WINDOW_DAY, AI_WINDOW_DAY);
    assert.equal(M.aiWindowOf(state({ ai: { choice: 'claude', window: 'always' } })), AI_WINDOW_ALWAYS);
    assert.deepEqual(M.aiWindowOf(state({ ai: { choice: 'claude', window: 'rubbish' } })), AI_WINDOW_DAY, 'an unknown choice = the default');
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
    for (const lang of LANGUAGES) {
      const msg = messageOf(lang, state({ tz: longest }));
      assert.ok(Array.from(msg).length <= M.LIMITS.message, `${lang}: ${Array.from(msg).length}`);
      assert.notEqual(M.claudeLink('https://claude.ai/new', msg), '', lang);
      assert.ok(encodeURIComponent(msg).length <= M.LIMITS.claudeUrl - 30, lang);
    }
  });
  test('T50g: the Claude path sends the window and the time zone as form keys (they become `ai.window` / `project.timezone`); the other paths are unchanged by them', () => {
    const day = M.buildAnswers(state());
    const always = M.buildAnswers(state({ ai: { choice: 'claude', window: 'always' }, tz: 'Asia/Tokyo' }));
    assert.deepEqual([day.aiWindow, day.timezone, always.aiWindow, always.timezone], ['day', 'UTC', 'always', 'Asia/Tokyo']);
    const other = (o) => M.buildAnswers(state({ ai: { choice: 'chatgpt', ...o } }));
    assert.deepEqual(other({ window: 'day' }), other({ window: 'always' }));
  });
  test('the catalogs of all languages have the new keys', () => {
    for (const lang of LANGUAGES) for (const k of ['ai.claude.when.day', 'ai.claude.when.always', 'ai.window.title', 'ai.window.day', 'ai.window.always', 'ai.window.hint']) assert.equal(typeof cat(lang)[k], 'string', `${lang} ${k}`);
  });
});
