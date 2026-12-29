// T85a (#772): the screen "What you build" — one question, one text field, the rest is a click.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseAdvisorResult } from '#core/profiles/advisor-result.mjs';
import { LANGUAGES } from '#core/i18n/index.mjs';
import { wiz, mutant, json, source, ROOT } from './helpers.mjs';

const M = wiz('model');
const B = wiz('build');
const ID = wiz('ideas');
const R = wiz('render');
const cat = Object.fromEntries(LANGUAGES.map((l) => [l, json(`locales/${l}/wizard.json`)]));
const cfg = json('wizard/config.json');
const trOf = (l) => (k) => cat[l][k] ?? '';
const signed = (o = {}) => ({ ...M.initialState('en'), screen: 'build', login: 'jana', project: { name: 'muj-obchod', lookup: { exists: true, appInstalled: true, scope: 'selected' }, waiting: false }, ...o });
const html = (st, lang = 'en') => R.render({ ...st, lang }, cat[lang], cfg);
const resultOf = (state, model = M) => parseAdvisorResult(model.buildAnswers(state).advisor).result;
const PARAMS = { audience: 'team', devices: ['computer'], distribution: 'link', data: 'shared', offline: 'no', visibility: 'public', has: { mac: false, appleDev: false, googlePlay: false }, budget: '0', native: [] };
const RESULT = { schema: 'teamwain-profile/1', profile: 'web-auth', params: PARAMS, appName: 'Nakupy', firstWin: 'The list works in the shop', why: 'Shared.' };
const BLOCK = `<!-- teamwain-profile v1 -->\n\`\`\`json\n${JSON.stringify(RESULT)}\n\`\`\`\n`;
const advisor = () => wiz('advisor').createAdvisor(async () => ({ parseAdvisorResult }));

/** The two protections the mutants switch off. */
const checkEditedExample = (build) => {
  const st = signed();
  assert.ok(build.applyExample(st, 'quiz', trOf('en')));
  const win = st.build.firstWin;
  assert.ok(win);
  build.setDescription(st, st.build.description);
  assert.equal(st.build.firstWin, win, 'the untouched example keeps its first success');
  build.setDescription(st, 'My own idea');
  assert.equal(st.build.firstWin, '', 'an edited description drops it');
  assert.equal(resultOf(st).firstWin, 'My own idea');
};
const checkRequired = (model) => {
  assert.deepEqual(model.buildProblem({ ...model.initialState('en').build, description: '  ' }), { description: 'empty' });
  assert.equal(model.canEnter(signed(), 'building'), false);
};

describe('the screen', () => {
  test('exactly one text field to fill in, the question is its label and the headline; six examples; buttons instead of drop-downs', () => {
    for (const l of LANGUAGES) {
      const out = html(signed(), l);
      const typed = (part) => (part.match(/<textarea|<input [^>]*type="(text|url|password)"|<select/g) || []).length;
      const help = /<details class="help" id="build-help">([^]*?)<\/details>/.exec(out)[1];
      assert.deepEqual([typed(out.replace(help, '')), typed(help)], [1, 1], `${l}: the website of the company (T110) is folded in the help`);
      assert.match(out, /<h2><label for="f-description">/);
      assert.equal((out.match(/data-action="use-example"/g) || []).length, 6);
      for (const name of ['audience', 'devices', 'data']) assert.match(out, new RegExp(`type="radio" id="f-${name}-[a-z]+" name="${name}"`));
      assert.match(out, /id="f-devices-both"[^>]* checked/);
      assert.doesNotMatch(out, /name="audience"[^>]* checked/, 'nobody is preselected');
      assert.match(out, /id="f-data-unsure"[^>]* checked/);
      assert.match(out, /<details class="help" id="build-help">/);
      const folded = /<details class="help" id="build-refine">([\s\S]*)<\/details>/.exec(out)[1];
      for (const name of ['kind', 'devices', 'data']) { assert.ok(folded.includes(`name="${name}"`), `${l} ${name}`); assert.ok(!out.replace(folded, '').includes(`name="${name}"`), `${l}: ${name} is not asked`); }
      assert.ok(!folded.includes('name="audience"'));
      assert.ok(out.includes(R.esc(cat[l]['build.needs'])), `${l}: what they will need`);
    }
  });
  test('the character count shows from 250 only', () => {
    const at = (n) => html(signed({ build: { ...M.initialState('en').build, description: 'x'.repeat(n) } }));
    assert.match(at(249), /id="description-count" hidden>/);
    assert.match(at(250), /id="description-count">250 of 300 characters</);
  });
  test('without a description there is no next step, with a clear sentence', () => {
    checkRequired(M);
    for (const l of LANGUAGES) assert.ok(html(signed({ errors: { description: 'empty' } }), l).includes(cat[l]['build.empty']), l);
  });
  test('mutation: an optional description and a first success kept after an edit are caught', () => {
    assert.throws(() => checkRequired(mutant('model', "if (!trim(b.description)) out.description = 'empty';\n    else if", 'if')), assert.AssertionError);
    checkEditedExample(B);
    assert.throws(() => checkEditedExample(mutant('build', "state.build.firstWin = '';\n    state.advisorOk", 'state.advisorOk', { model: M })), assert.AssertionError);
  });
  test('hostile text in the description is not markup', () => {
    const out = html(signed({ build: { ...M.initialState('en').build, description: '</textarea><img src=x onerror=alert(1)>' } }));
    assert.doesNotMatch(out, /<img|<\/textarea><img/);
  });
});

describe('the data sent', () => {
  test('the app is named after the project; a name of a pasted block comes first', () => {
    const st = signed({ build: { ...M.initialState('en').build, description: 'Sells candles' } });
    assert.equal(resultOf(st).appName, 'muj-obchod');
    assert.equal(resultOf(signed({ project: { name: 'a'.repeat(60), lookup: null }, build: st.build })).appName.length, 40);
    assert.equal(resultOf(signed({ project: { name: '___', lookup: null }, build: st.build })).appName, 'App');
    assert.equal(resultOf({ ...st, build: { ...st.build, name: 'Nakupy' } }).appName, 'Nakupy');
  });
  test('every example gives the profile it gave before (web-pwa), with its first success', () => {
    for (const l of LANGUAGES) for (const id of M.EXAMPLES) {
      const st = signed();
      assert.ok(B.applyExample(st, id, trOf(l)));
      const r = resultOf(st);
      assert.equal(r.profile, 'web-pwa', `${l}/${id}`);
      assert.equal(r.firstWin, M.ideaText(st.build), `${l}/${id}`);
    }
  });
  test('a pasted old block pre-fills; its first success becomes the description and travels as before; an example then drops it', async () => {
    const st = signed();
    B.setDescription(st, BLOCK);
    assert.deepEqual(M.buildProblem(st.build), { description: 'shape' }, 'a block is never a description');
    B.applyAdvisor(st, await advisor().parse(BLOCK));
    assert.deepEqual([st.build.description, st.build.audience, st.build.devices, st.build.data], ['The list works in the shop', 'team', 'computer', 'shared']);
    const r = resultOf(st);
    assert.deepEqual([r.appName, r.profile, r.firstWin, r.why], ['Nakupy', 'web-auth', 'The list works in the shop', 'Shared.']);
    B.applyExample(st, 'quiz', trOf('en'));
    assert.deepEqual([resultOf(st).appName, resultOf(st).profile], ['muj-obchod', 'web-pwa']);
  });
  test('a broken block is an understandable error and the text stays', async () => {
    const st = signed();
    B.setDescription(st, '<!-- teamwain-profile v1 -->\nnothing');
    B.applyAdvisor(st, await advisor().parse(st.build.description));
    assert.match(html(st), /The result cannot be read/);
    assert.match(st.build.description, /nothing/);
  });
  test('drafts: an older one loads (typed name and first success are no longer used), a block is never stored', () => {
    const old = B.fromDraft({ name: 'Old', kind: 'tool', description: '', firstWin: 'It works', audience: 'me', devices: '', data: 'none' });
    assert.deepEqual(old, { name: '', kind: 'tool', description: 'It works', firstWin: '', audience: 'me', devices: 'both', data: 'none' });
    const st = signed();
    B.applyExample(st, 'quiz', trOf('en'));
    assert.deepEqual(B.fromDraft(JSON.parse(JSON.stringify(B.toDraft(st.build)))), st.build);
    assert.equal(B.toDraft({ ...st.build, description: BLOCK }).description, '');
  });
});

describe('the short message for an advisor', () => {
  test('at most 1200 characters; the Claude and ChatGPT links carry it in every language', () => {
    for (const l of LANGUAGES) {
      const message = cat[l]['build.advisor.message'];
      assert.ok(Array.from(message).length <= 1200, l);
      const links = ID.links(cfg, message);
      for (const [url, base] of [[links.claude, 'https://claude.ai/new?q='], [links.chatgpt, 'https://chatgpt.com/?q=']]) {
        assert.ok(url.startsWith(base) && url.length <= M.LIMITS.claudeUrl, `${l} ${base}`);
        assert.equal(decodeURIComponent(url.slice(base.length)), message);
        assert.ok(html(signed(), l).includes(`href="${R.esc(url)}"`), l);
      }
    }
  });
});

describe('page', () => {
  test('build.js is loaded before render.js, stays small and touches no network or storage', () => {
    const idx = source('index.html');
    assert.ok(idx.indexOf('js/build.js') > 0 && idx.indexOf('js/build.js') < idx.indexOf('js/render.js'));
    for (const f of ['wizard/js/build.js', 'wizard/js/model.js', 'wizard/js/render.js', 'wizard/js/app.js']) assert.ok(readFileSync(`${ROOT}/${f}`, 'utf8').split('\n').length <= 350, f);
    assert.doesNotMatch(source('js/build.js'), /fetch\(|localStorage|sessionStorage|XMLHttpRequest/);
  });
  test('the padding reset of a field label does not reach the cards of choices inside a fieldset', () => {
    const css = source('app.css');
    assert.match(css, /\.field > label, \.field > legend, \.field > h2 > label \{[^}]*padding: 0;/);
    assert.doesNotMatch(css, /\.field label\b/);
  });
});
