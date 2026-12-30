// The picture of the look in the plan (wizard/js/look.js): the same rules as the project (core/connections/look.mjs), our own SVG only; and CH33: nothing about a project is shown before it was read.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { renderQuestion } from '#core/connections/format.mjs';
import { LOOK, readLook } from '#core/connections/look.mjs';
import { json, wiz } from './helpers.mjs';

const M = wiz('model'), R = wiz('render'), PL = wiz('plan'), LK = wiz('look'), PT = wiz('plan-text'), LANGS = wiz('langs').LANGS;
const cat = Object.fromEntries(LANGS.map((l) => [l, json(`locales/${l}/wizard.json`)])), cfg = { ...json('wizard/config.json'), loginUrl: '/api/login' };
const LOOKS = { primary: '#2f6b3a', onPrimary: '#ffffff', background: '#ffffff', style: 'calm', layout: 'list', title: 'Půjčovna', menu: ['Nářadí', 'Moje'], rows: ['Vrtačka · volná'], button: 'Půjčit', why: 'Zelená je u půjčoven obvyklá.' };
const PLAN = { does: ['Půjčíte si.'], who: 'Vy.', data: 'Smyšlené.', undo: 'Týden.', check: 'Test.', flows: 'Nic.', steps: ['Seznam'], not: [], look: LOOKS };
const text = (lang = 'cs') => renderQuestion({ plan: PLAN, links: [], questions: [] }, { files: 0, lang });
const page = (plan) => { const s = { ...M.initialState('en'), screen: 'building', login: 'jana', handover: true, ai: { choice: 'claude', window: 'always' } }; Object.assign(s.project, { name: 'sklad', finished: 'sklad', lookup: { exists: true, private: true } }); s.progress = { steps: ['install', 'ai'].map((id) => ({ id, state: 'done' })), pulpitUrl: '' }; s.plan = { ...PL.fresh('sklad'), ...plan }; return s; };
const show = (s, lang = 'en') => R.render({ ...s, lang }, cat[lang], cfg);

describe('the look in the plan', () => {
  test('the same limits, styles and layouts as the project, and the same yes or no', () => {
    for (const key of ['title', 'menu', 'label', 'rows', 'row', 'button', 'why', 'textContrast', 'areaContrast']) assert.equal(LK.LIMITS[key], LOOK[key], key);
    const lum = (LK.contrast(LOOK.text, '#000000') - 1) * 0.05; // design-ok
    assert.ok(Math.abs(LK.TEXT_LUMINANCE - lum) < 0.00001, String(lum));
    assert.deepEqual(Object.keys(LK.STYLES), Object.keys(LOOK.styles));
    for (const [name, s] of Object.entries(LOOK.styles)) { assert.ok(LK.STYLES[name].font.startsWith(s.font), name); assert.equal(`${LK.STYLES[name].radius}px`, s.radius, name); }
    assert.deepEqual([...LK.LAYOUTS], [...LOOK.layouts]);
    assert.deepEqual(LK.read(LOOKS), readLook(LOOKS));
    assert.deepEqual(LK.read({ ...LOOKS, given: true }), readLook({ ...LOOKS, given: true }));
    for (const lang of ['cs', 'en', 'de']) {
      const said = json(`locales/${lang}/connections.json`), w = LK.SAID[lang];
      assert.deepEqual([w.label, w.line, w.given], [said['plan.look.label'], said['plan.look.line'], said['plan.look.given']], lang);
      for (const kind of ['style', 'layout']) for (const [name, word] of Object.entries(w[kind])) assert.equal(word, said[`plan.look.${kind}.${name}`], `${lang} ${name}`);
      for (const given of [false, true]) {
        const q = PT.readQuestion(renderQuestion({ plan: { does: ['A'], who: 'b', data: 'c', undo: 'd', check: 'e', flows: 'f', steps: ['S'], not: [], look: { ...LOOKS, given } }, links: [], questions: [] }, { files: 0, lang }));
        assert.ok(q.look && q.whole, `${lang} ${given}`);
      }
    }
    for (const bad of [{ primary: 'red' }, { onPrimary: '#2f6b3a' }, { background: '#000000' }, { primary: '#eeeeee', onPrimary: '#000000' }, { style: 'toString' }, { layout: 'map' }, { title: '' }, { why: 'x'.repeat(141) }, { button: '<b>' }, { menu: ['a', 'b', 'c', 'd', 'e'] }, { rows: [1] }]) {
      assert.equal(LK.read({ ...LOOKS, ...bad }), null, JSON.stringify(bad));
    }
  });
  test('read from the comment in every language, also with its longest values; a changed one is shown as words only', () => {
    for (const lang of ['cs', 'en', 'de']) { const q = PT.readQuestion(text(lang)); assert.deepEqual([q.look, q.rest, q.answers], [LOOKS, [], true], lang); }
    const long = { ...PLAN, look: { ...LOOKS, title: 't'.repeat(30), menu: Array(4).fill('m'.repeat(16)), rows: Array(3).fill('r'.repeat(40)), why: 'w'.repeat(140) } };
    assert.equal(PT.readQuestion(renderQuestion({ plan: long, links: [], questions: [] }, { files: 0, lang: 'cs' })).answers, true);
    const hidden = PT.readQuestion(text().replace('"button":"Půjčit"', '"button":"Zaplatit"'));
    assert.ok(!hidden.look && hidden.rest.some((x) => x.includes('Půjčit') && x.endsWith(LOOKS.why)), 'a hidden word that the line does not say: not drawn, the line stays whole');
    const changed = PT.readQuestion(text().replace('"primary":"#2f6b3a"', '"primary":"#7a1f1f"'));
    assert.equal(changed.look, undefined);
    assert.equal(changed.rest.filter((l) => l.startsWith('Vzhled: ')).length, 1);
  });
  test('the picture is ours: every value escaped, a text for who does not see it, above the button, in every language', () => {
    for (const layout of LK.LAYOUTS) {
      const svg = LK.svg(LK.read({ ...LOOKS, layout, title: "a&'b\"" }), R.esc, 'x"y');
      assert.match(svg, /^<svg viewBox="[-\d ]+" role="img" aria-label="x&quot;y"/, layout);
      assert.doesNotMatch(svg, /href|url\(|<image|<script|<foreignObject| style=| on\w+=/, layout);
      assert.ok(svg.includes('fill="#2f6b3a"') && !svg.includes("a&'b"), layout);
    }
    const plan = PT.readQuestion(text());
    for (const lang of LANGS) {
      const out = show(page({ at: 'waiting', number: 5, url: 'https://github.com/jana/sklad/issues/5', plan }), lang);
      assert.ok(out.indexOf('<svg viewBox="-6') > 0 && out.indexOf('<svg viewBox="-6') < out.indexOf('data-action="plan-yes"'), lang);
      assert.ok(out.includes(R.esc(LOOKS.why)) && out.includes(R.esc(cat[lang]['building.plan.design.title'])), lang);
      assert.doesNotMatch(out, /\{(title|menu|rows|button|color)\}/, lang);
    }
    assert.ok(!show(page({ at: 'waiting', number: 5, plan: { ...plan, look: undefined } })).includes('look-picture'));
  });
});

describe('CH33: the project before it was read', () => {
  test('one quiet line, and nothing that may not be true', () => {
    for (const lang of LANGS) {
      const out = show(page({ reading: true }), lang);
      assert.ok(out.includes(R.esc(cat[lang]['building.loading'])), lang);
      assert.ok(!out.includes(R.esc(cat[lang]['building.done.1'])) && !out.includes('class="progress plan"'), lang);
    }
    const after = show(page({ reading: true, busy: true }));
    assert.ok(after.includes(R.esc(cat.en['building.plan.loading'])) && !after.includes(R.esc(cat.en['building.done.1'])), 'after a sign-in: the card says it is loading, and nothing else');
    assert.ok(show(page({})).includes(cat.en['building.done.1']));
  });
  test('the first look says it is reading; an answer and a failure both end that', async () => {
    for (const answer of [{ state: 'none' }, new Error('down')]) for (const byHand of [undefined, 'auto']) {
      const state = page({}), seen = [];
      let settle;
      const api = () => ({ plan: () => new Promise((ok, no) => { settle = () => (answer instanceof Error ? no(answer) : ok(answer)); }) });
      const p = PL.create({ state, api, ref: () => 'sklad', paint: () => seen.push(state.plan.reading), signedIn: () => true, signedOut: () => {}, over: () => {}, visible: () => true, everyMs: 1e6 });
      const looked = p.look(byHand);
      assert.equal(PL.reading(state), true);
      settle();
      await looked;
      p.stop();
      assert.equal(PL.reading(state), false, `${byHand} ${answer.message ?? ''}`);
      assert.equal(seen[0], true);
    }
  });
});
