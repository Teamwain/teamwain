// The switch `hours` of wizard/config.json: the released template (v0.4.0, teamwain-start) stops the installation on own hours like `8-18`, so without exactly `true`
// the wizard offers and sends only `day` and `always`. Every protection also runs on a MUTANT without it, where the check must fail. The glue (app.js): ai-wait.test.mjs, add-app.test.mjs.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { LANGUAGES } from '#core/i18n/index.mjs';
import { json, mutant, settingsPage, wiz } from './helpers.mjs';

const M = wiz('model');
/** What core/setup/issue-form.mjs of v0.4.0 accepts (AI_WINDOW_CHOICES there); written out, because this repository is already newer. */
const RELEASED = ['day', 'always'];
const OFF = [undefined, null, false, 'true', 1, {}];
const OWN = ['8-18', '20-6', '7-22', '0-24', '8-', '', 'night'];
const state = (hours, window, model = M) => ({ ...model.initialState('cs'), hours, ai: { choice: 'claude', window }, screen: 'build', progress: { steps: [{ id: 'install', state: 'done' }, { id: 'ai', state: 'pending' }], pulpitUrl: '' }, login: 'jana', tz: 'Europe/Prague', project: { ...model.initialState('cs').project, name: 'sklad' } });
const cutBuild = (to) => ({ build: mutant('build', 'if (state.hours !== true) {', to) });
/** The hours stand in Settings since 0.14.0; `deps` = a broken copy of build.js. */
const hoursOf = (st, lang = 'cs', deps) => /<details class="help" id="set-hours">([^]*?)<\/details>/.exec(settingsPage(st, json(`locales/${lang}/wizard.json`), json('wizard/config.json'), deps))[1];
const page = (st, lang = 'cs', R = wiz('render')) => R.render(st, json(`locales/${lang}/wizard.json`), { ...json('wizard/config.json'), loginUrl: '/api/login' });

test('the switches of config.json are plain true / false', () => {
  const c = json('wizard/config.json');
  assert.deepEqual([typeof c.hours, typeof c.handover], ['boolean', 'boolean']);
});

describe('own hours are off unless exactly `true`', () => {
  const nothingUnknownIsSent = (model) => {
    for (const hours of OFF) {
      for (const w of OWN) assert.equal(model.buildAnswers(state(hours, w, model)).aiWindow, undefined, `${JSON.stringify(hours)} ${w}`);
      for (const w of RELEASED) assert.equal(model.buildAnswers(state(hours, w, model)).aiWindow, w);
    }
  };
  test('an older draft with own hours is no choice; day and always are sent', () => {
    nothingUnknownIsSent(M);
    assert.throws(() => nothingUnknownIsSent(mutant('model', 'state.hours === true ||', 'true ||')), assert.AssertionError);
    assert.throws(() => nothingUnknownIsSent(mutant('model', 'state.hours === true ||', 'state.hours ||')), assert.AssertionError, 'a text is not `true`');
    assert.equal(M.buildAnswers(state(true, '8-18')).aiWindow, '8-18', 'switched on');
  });
  const onlyTwoChoices = (deps) => {
    for (const hours of OFF) for (const lang of LANGUAGES) {
      const texts = json(`locales/${lang}/wizard.json`), out = hoursOf(state(hours, '8-18'), lang, deps);
      assert.doesNotMatch(out, /<select|windowFrom|windowTo|windowAlways/);
      assert.deepEqual([...out.matchAll(/data-field="aiWindow" value="(\w+)"( checked)?/g)].map((m) => [m[1], m[2]]), RELEASED.map((w) => [w, undefined]), 'two choices, none preselected');
      for (const k of ['ai.window.day', 'ai.window.always']) assert.ok(out.includes(texts[k]), `${lang} ${k}`);
      assert.ok(out.includes(texts['ai.window.zone'].replace('{tz}', 'Europe/Prague')));
      assert.ok(!out.includes(texts['ai.window.hint'].split('{tz}. ')[1]), `${lang}: nothing about hours over midnight`);
      assert.doesNotMatch(page({ ...state(hours, '8-18'), screen: 'building' }, lang), /claude\.ai\/new|windowFrom|name="aiWindow"/, 'the last step neither guesses nor asks');
    }
  };
  test('the page offers two choices, says nothing about own hours and preselects none', () => {
    onlyTwoChoices();
    assert.throws(() => onlyTwoChoices(cutBuild('if (false) {')), assert.AssertionError);
    assert.throws(() => onlyTwoChoices(cutBuild('if (!state.hours) {')), assert.AssertionError);
    assert.match(hoursOf(state(true, '')), /windowFrom[\s\S]*windowAlways/, 'switched on');
  });
  test('a chosen one is ticked, can be finished and the message names it', () => {
    for (const [w, words] of [['day', 'od 7 do 22'], ['always', 'nepřetržitě']]) {
      const out = hoursOf(state(false, w));
      assert.match(out, new RegExp(`value="${w}" checked`));
      assert.ok(decodeURIComponent(/href="(https:\/\/claude\.ai\/new[^"]+)"/.exec(page({ ...state(false, w), screen: 'building' }))[1]).includes(words), w);
    }
  });
  test('the choice of the two takes nothing else', () => {
    const st = state(false, '');
    for (const v of ['8-18', 'x', '']) { M.setWindow(st, 'named', v); assert.equal(st.ai.window, ''); }
    for (const v of RELEASED) { M.setWindow(st, 'named', v); assert.equal(st.ai.window, v); }
  });
});
