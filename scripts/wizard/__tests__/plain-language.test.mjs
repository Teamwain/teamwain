// T78c (#729): the wizard is for people outside IT. The main path has no technical words, the last step has ONE main button, everything technical sits in a closed block, the money / public-project warning does not.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { wiz, mutant, json, source, stepsCfg } from './helpers.mjs';

const LANGUAGES = wiz('langs').LANGS;
const M = wiz('model');
const R = wiz('render');
const cat = Object.fromEntries(LANGUAGES.map((l) => [l, json(`locales/${l}/wizard.json`)]));
const cfg = { ...stepsCfg(), backendUrl: 'https://worker.example.test' };

const MAIN_PATH = /^(title$|step\.|nav\.|project\.|build\.|look\.|ai\.|building\.|office\.|links\.|err\.|file\.|handover\.|notoken\.copilot\.(authorize|snippet|off|signin|denied|failed|popup|allowed|return\.))/;
/** Read by Claude, not by the person. */
const NOT_FOR_PEOPLE = new Set(['ai.claude.message']);
/** Exact names of buttons the person presses on GitHub; allowed only inside quotes. */
const BUTTONS = ['Create repository', 'Only select repositories', 'All repositories', 'Run workflow'];
const BANNED = [/(?<!\p{L})repo(?![\p{L}])/iu, /(?<!\p{L})(repa|repu|repem|repy|repos|repům|repech)(?!\p{L})/iu, /repozit|repositor/i, /(?<!\p{L})issue/iu, /workflow/i, /(?<!\p{L})runner/iu, /(?<!\p{L})token/iu,
  /(?<!\p{L})commit/iu, /pull[ -]?request/i, /(?<!\p{L})CI(?!\p{L})/u, /dispečer|dispatcher/i, /(?<!\p{L})worker/iu];

function plain(text) {
  let out = text.replace(/\{[A-Za-z_]\w*\}/g, ' ');
  for (const b of BUTTONS) out = out.replace(new RegExp(`(?:[„“"”‘»«「]|« )${b}(?:[“”"’«»」]| »)`, 'g'), ' ');
  return out;
}
const offences = (catalog) => Object.entries(catalog).filter(([k]) => MAIN_PATH.test(k) && !NOT_FOR_PEOPLE.has(k))
  .filter(([, v]) => BANNED.some((re) => re.test(plain(v)))).map(([k]) => k);

const state = (choice, o = {}) => ({ ...M.initialState('en'), screen: 'ai', login: 'jana', ai: { choice, window: 'day' }, project: { name: 'muj-obchod', lookup: {}, waiting: false }, ...o });
const html = (st, lang = 'en', render = R) => render.render({ ...st, lang }, cat[lang], cfg);
const keptHtml = (st, lang) => R.render({ ...st, lang }, cat[lang], { ...cfg, aiSoon: [] }); // T83a: Copilot is "coming soon", its path is kept
const BLOCK = /<details class="card for-it" id="for-it"( open)?>[\s\S]*<\/details>(?=<div class="nav">|<\/section>$)/;
const outside = (out) => { assert.match(out, BLOCK); return out.replace(BLOCK, ''); };

function checkStep(render) {
  for (const l of LANGUAGES) {
    const out = html(state('claude'), l, render);
    assert.equal(BLOCK.exec(out)[1], undefined, `${l}: the block is closed`);
    const top = outside(out);
    assert.equal(top.match(/class="btn main[^"]*"/g).length, 1, `${l}: one main button`);
    assert.match(top, /data-action="use-claude"/);
    assert.ok(top.includes(R.esc(cat[l]['ai.billing'])), `${l}: the warning is visible`);
    for (const k of ['notoken.title', 'server.title', 'budget.title']) { assert.ok(!top.includes(R.esc(cat[l][k])), `${l}: ${k} outside`); assert.ok(out.includes(R.esc(cat[l][k])), `${l}: ${k} kept`); }
  }
}

describe('plain language (T78c)', () => {
  test('no technical word in the main path, in any language', () => {
    for (const l of LANGUAGES) assert.deepEqual(offences(cat[l]), [], l);
    assert.ok(BUTTONS.length <= 4, 'the list of exceptions stays short');
  });
  test('mutation: "runner" in building.claude.lead is caught; a button name without quotes is caught', () => {
    for (const l of LANGUAGES) {
      assert.deepEqual(offences({ ...cat[l], 'building.claude.lead': `${cat[l]['building.claude.lead']} runner` }), ['building.claude.lead'], l);
      assert.deepEqual(offences({ ...cat[l], 'building.claude.lead': 'Run workflow' }), ['building.claude.lead'], l);
    }
  });
  test('the Claude step: one main button, a closed block for IT, the warning outside it', () => checkStep(R));
  test('mutation: a block that starts open is caught', () => {
    const m = mutant('render', "(state.itOpen ? ' open' : '')", "' open'", { model: M, notoken: wiz('notoken'), server: wiz('server'), budget: wiz('budget'), build: wiz('build'), 'claude-steps': wiz('claude-steps'), invite: wiz('invite') });
    assert.throws(() => checkStep(m), assert.AssertionError);
  });
  test('a block the person opened stays open after a repaint', () => {
    assert.match(html(state('claude', { itOpen: true })), /<details class="card for-it" id="for-it" open>/);
    assert.equal(M.initialState('en').itOpen, false);
    assert.match(source('js/app.js'), /\['#for-it', 'itOpen'\][^\n]*state\[d\[1\]\] = el\.open;[^\n]*\n\s*if \(first\) first\.ready\(\);[^\n]*\n\s*if \(\(!add \|\| !add\.live\(\)\) && [^\n]*\) root\.innerHTML = R\.render/, 'the page is read before it is replaced');
  });
  test('what Copilot cannot work without is outside the block; the other AIs get no such card', () => {
    for (const l of LANGUAGES) {
      const top = outside(keptHtml(state('copilot'), l));
      assert.match(top, /data-action="copilot-authorize"/, l); assert.match(top, /id="notoken-copilot"/, l);
      assert.ok(top.indexOf('class="card need"') < top.indexOf('data-action="finish-provider"'), `${l}: before the button that moves the page on`);
      for (const c of ['claude', 'chatgpt']) assert.doesNotMatch(keptHtml(state(c), l), /class="card need"/, `${l}/${c}`);
    }
  });
  test('the Copilot steps in the block point up to the card, never "below"', () => {
    const BELOW = /níže|below|unten|nedenfor|nedan|hieronder|poniżej|alla olev|abajo|ci-dessous|sotto|abaixo|下の|下に|아래|下方/i;
    for (const l of LANGUAGES) {
      const steps = /class="card notoken"[^>]*><summary>[^<]*<\/summary><ol class="how">([\s\S]*?)<\/ol>/.exec(keptHtml(state('copilot'), l))[1];
      assert.equal(steps.match(/<li>/g).length, 3, l);
      assert.doesNotMatch(steps, BELOW, l);
    }
  });
});

// T80a (#742): no internal words anywhere in the wizard texts, and no "Done" headline before the person has chosen anything.
const INTERNAL = [/factory/i, /fabrik/i, /tov\u00e1rn/iu, /(?<![\p{L}\d])T\d+[a-z]*\d*(?![\p{L}\d])/u];
const EARLY_DONE = /^\s*(Hotovo|Done|Fertig)(?!\p{L})/u;
/** A code or reason in parentheses reads as an error dump. */
const CODE_IN_PARENS = /\(\s*\{(code|path|reason)\}/;
const internal = (catalog) => Object.entries(catalog)
  .filter(([k, v]) => INTERNAL.some((re) => re.test(v)) || CODE_IN_PARENS.test(v) || (/^(ai\.finish\.\w+|building\.claude)\.(title|lead)$/.test(k) && EARLY_DONE.test(v))).map(([k]) => k);

describe('plain language (T80a)', () => {
  test('no internal word, task code, code in parentheses or early "Done", in any language', () => {
    for (const l of LANGUAGES) assert.deepEqual(internal(cat[l]), [], l);
  });
  test('mutation: the old factory title, a task code and an early "Done" are caught', () => {
    assert.deepEqual(internal({ ...cat.en, 'ai.window.title': 'When should the factory work?' }), ['ai.window.title']);
    assert.deepEqual(internal({ ...cat.cs, 'server.yes.step5': 'JIT pool (T69b2)' }), ['server.yes.step5']);
    for (const [l, word] of [['cs', 'Hotovo.'], ['en', 'Done.'], ['de', 'Fertig.']]) {
      for (const key of ['ai.finish.copilot.title', 'building.claude.lead', 'ai.finish.chatgpt.lead']) assert.deepEqual(internal({ ...cat[l], [key]: word }), [key], l);
      assert.deepEqual(internal({ ...cat[l], 'build.paste.err': 'x ({code}{path})' }), ['build.paste.err'], l);
    }
  });
});
