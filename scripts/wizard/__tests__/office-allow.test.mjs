// T272 (#1624): Cloudflare is let into the project on GitHub in a step of its own, before the desk is switched on (wizard/js/office.js), and when the permission is missing anyway, `notConnected` of the project sends to the same place in the same words. Every check is also run against a broken copy.
import { afterEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { texts } from '#core/office/actions.mjs';
import { ALLOW_PAGE } from '#core/office/app.mjs';
import { ALL_WORDS, LANGS as SPOKEN } from '#core/office/words.mjs';
import { APP, ready as project } from '#core/office/__tests__/fake-project.mjs';
import { json, mutant, renderWith, wiz } from './helpers.mjs';

const M = wiz('model'), R = wiz('render'), PL = wiz('plan'), OF = wiz('office'), LANGS = wiz('langs').LANGS, cat = Object.fromEntries(LANGS.map((l) => [l, json(`locales/${l}/wizard.json`)])), cfg = { ...json('wizard/config.json'), loginUrl: '/api/login' };
const PARTS = ['git', 'project', 'back'], fill = (text, values) => text.replace(/\{(\w+)\}/g, (_, k) => values[k]), NAMES = { owner: 'owner', repo: 'owner/stock' };
const running = [];
afterEach(() => { for (const g of running.splice(0)) g.stop(); });

/** The card as a tab shows it, signed out behind GitHub: nothing is asked there, so only the page itself is tried. `note` = what the tab kept. */
function tab(from = OF, note = null) {
  globalThis.document = { getElementById: () => null };
  const state = { ...M.initialState('en'), screen: 'building', login: 'owner', solo: true, handover: true, officeSetup: true, ideaFor: 'stock', ai: { choice: 'claude', window: 'always' } }, store = { value: note && JSON.stringify(note) };
  Object.assign(state.project, { name: 'stock', finished: 'stock', lookup: { exists: true, private: true } }); state.build = { ...state.build, kind: 'tool', data: 'shared', description: 'What is where' }; state.progress = { steps: ['install', 'ai'].map((id) => ({ id, state: 'done' })), pulpitUrl: '' }; state.plan = PL.fresh('stock');
  const render = renderWith({ finish: mutant('finish', "'use strict';", "'use strict';", { office: from }) });
  const g = from.create({ state, desk: { look: async () => null, open: async () => null }, store: (v) => { if (v !== undefined) store.value = v; return store.value; }, ref: () => 'stock', paint: () => {}, signedIn: () => true, signedOut() {}, login() {}, visible: () => true, ideaSent() {}, copy: async () => {}, now: () => 0, everyMs: 1e6 });
  running.push(g); return { g, state, store, press: (name) => g.actions[`office-${name}`](), html: (l = 'en') => render.render({ ...state, lang: l }, cat[l], cfg) };
}
const at = (from, more) => { const t = tab(from); t.state.office = { ...from.fresh('owner/stock'), open: true, ...more }; return t; };
/** The check holds for the real file and fails for every broken one. */
const caught = async (check, broken) => { await check(OF); for (const [a, b] of broken) await assert.rejects(async () => check(mutant('office', a, b)), assert.AssertionError, a); };

describe('the step with the permission', () => {
  test('it stands between the second key and "switch on"; the numbers fit, back and forth', () => caught(async (from) => {
    const t = tab(from), says = (key) => t.html().includes(R.esc(cat.en[key])), counted = (n) => assert.ok(t.html().includes(fill(cat.en['step.of'], { n, total: 5 })), `${n} of 5`);
    await t.press('open'); counted(1); t.press('next'); counted(2); t.press('saved'); counted(3); assert.ok(says('office.key2')); t.press('saved'); counted(4); assert.ok(says('office.step4') && !t.html().includes('id="office-email"'));
    t.press('saved'); counted(5); assert.ok(says('office.step5') && t.html().includes('id="office-email"')); t.press('back'); assert.ok(says('office.step4')); t.press('back'); assert.ok(says('office.key2'));
  }, [['s.step === 4 ? allow() : ', ''], ['STEPS = 5', 'STEPS = 4']]));
  test('in every language: the link, three sentences with the names of this project and "it is allowed"; one main button, first the link, then the word', () => caught((from) => {
    for (const l of LANGS) for (const did of [0, 1]) {
      const out = at(from, { step: 4, did }).html(l), card = out.slice(out.indexOf('id="office"'));
      assert.deepEqual(/<ol class="how">(.*?)<\/ol>/s.exec(card)[1].split('</li>').filter(Boolean), PARTS.map((k) => `<li>${R.esc(fill(cat[l][`office.allow.${k}`], NAMES))}`), l);
      assert.ok(card.includes(`href="${R.esc(ALLOW_PAGE)}"`), l); assert.ok(card.includes(R.esc(cat[l]['office.allow.done'])), l);
      const main = card.match(/<(?:a|button)[^>]*class="btn main"[^>]*>/g); assert.equal(main.length, 1, l); assert.ok(main[0].includes(did ? 'office-saved' : 'office-cloudflare'), `${l} ${did}`);
    }
  }, [["'office.allow.project', 'office.allow.back']", "'office.allow.project']"], ["o.link(ALLOW_PAGE, s.did ? 'btn' : 'btn main'", "o.link(ALLOW_PAGE, 'btn main'"]]));
  test('every language warns to pick only this project and not to go on to "Next"', () => {
    const wrong = (words) => ['Continue with GitHub', 'Add GitHub account', '{owner}'].some((x) => !words['office.allow.git'].includes(x)) || ['Only select repositories', '{repo}', 'Install'].some((x) => !words['office.allow.project'].includes(x)) || !words['office.allow.back'].includes('Next');
    for (const l of LANGS) assert.equal(wrong(cat[l]), false, l);
    assert.equal(wrong({ ...cat.en, 'office.allow.back': 'Come back here.' }), true);
  });
});

describe('a tab that was left in the middle', () => {
  /** What the page kept before this step existed: four steps, and 4 was "switch on". */
  const OLD = { repo: 'owner/stock', open: true, did: 0, app: { n: 2, at: 5 }, moved: { n: 3, at: 6 }, went: { n: 7, of: 1, last: 4, at: 8 }, idea: 7 };
  test('the older note: steps 1 to 3 stay, from "switch on" the person comes to the permission, the rest is kept', () => caught(async (from) => {
    for (const [step, did, key] of [[1, 1, 'office.account'], [2, 2, 'office.key1'], [3, 1, 'office.key2'], [4, 0, 'office.step4']]) {
      const t = tab(from, { ...OLD, step, did }); await t.g.resume(); const { office: o } = t.state;
      assert.deepEqual([o.open, o.step, o.did, o.app, o.moved, o.went, o.idea], [true, step, did, OLD.app, OLD.moved, OLD.went, 7]); assert.ok(t.html().includes(R.esc(cat.en[key])), key);
    }
  }, [['[1, 2, 3, 4, 5].includes(d.step)', '[1, 2, 3, 5].includes(d.step)'], ['idea: d.idea || 0 }', 'idea: 0 }']]));
  test('the new note: loaded again at "switch on", the person stays there', () => caught(async (from) => {
    const a = tab(from); await a.press('open'); a.press('next'); for (let i = 0; i < 3; i += 1) a.press('saved');
    const b = tab(from, JSON.parse(a.store.value)); await b.g.resume(); assert.equal(b.state.office.step, 5); assert.ok(b.html().includes('id="office-email"'));
  }, [['[1, 2, 3, 4, 5].includes(d.step)', '[1, 2, 3, 4].includes(d.step)']]));
});

describe('the permission is missing anyway', () => {
  test('the link in the step and in the words of the project is one', () => caught((from) => { assert.equal(from.ALLOW_PAGE, ALLOW_PAGE); }, [['/workers-and-pages/create', '/workers-and-pages']]));
  test('the same three sentences in the three languages of the project', () => {
    const check = (words) => { for (const [i, l] of SPOKEN.entries()) { assert.ok(words[i].includes('{link}'), l); assert.ok(words[i].includes(PARTS.map((k) => `\n- ${cat[l][`office.allow.${k}`]}`).join('')), l); } };
    check(ALL_WORDS.notConnected); assert.throws(() => check(ALL_WORDS.notConnected.map((x) => x.replace('Next', 'Weiter'))), assert.AssertionError);
  });
  test('the project that was not connected writes the link and the names filled in, and the card shows both', async () => {
    const shown = (l, text) => at(OF, { task: { number: 1, url: 'https://github.com/owner/stock/issues/1', fields: { what: 'app' }, status: 'trouble', text, notes: '', accounts: [], by: 'yes', last: 1, since: 0 } }).html(l);
    const check = (l, text, names) => { assert.doesNotMatch(text, /\{(?:repo|owner|link|why)\}|undefined/); const card = shown(l, text); assert.ok(card.includes(`href="${R.esc(ALLOW_PAGE)}"`), l); for (const k of PARTS) assert.ok(card.includes(`<li>${R.esc(fill(cat[l][`office.allow.${k}`], names))}</li>`), `${l} ${k}`); };
    const s = await project(); s.cf.apart = true; await s.hand(APP); assert.equal((await s.say('yes')).code, 1); check('en', s.last(), { owner: 'acme', repo: 'acme/stock' });
    const values = { ...NAMES, why: 'Cloudflare 404', link: ALLOW_PAGE }, failed = (l, v) => texts({ repo: 'owner/stock', lang: l }).failed([['notConnected', v]], 'https://github.com/owner/stock/actions/runs/1');
    for (const l of SPOKEN) { check(l, failed(l, values), NAMES); assert.throws(() => check(l, failed(l, { ...values, link: 'https://dash.cloudflare.com' }), NAMES), assert.AssertionError); assert.throws(() => check(l, failed(l, { ...values, owner: undefined }), NAMES), assert.AssertionError); }
  });
});
