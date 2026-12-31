// CH24: the company desk beside an unfinished step of the app: a question of the desk is always shown, and a step that Claude repairs is not called finished and keeps nobody from the rest of the page. Every check is also run against a broken copy.
import { afterEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { ADMIN } from '#core/office/__tests__/fake-cloudflare.mjs';
import { renderQuestion } from '#core/connections/format.mjs';
import { ready } from './office-harness.mjs';
import { json, mutant, renderWith, wiz } from './helpers.mjs';

const { readQuestion } = wiz('plan-text'), M = wiz('model'), PL = wiz('plan'), ST = wiz('steps'), OF = wiz('office'), R = wiz('render'), LANGS = wiz('langs').LANGS, cat = Object.fromEntries(LANGS.map((l) => [l, json(`locales/${l}/wizard.json`)])), cfg = { ...json('wizard/config.json'), loginUrl: '/api/login' }, SHA = 'a'.repeat(40);
const PART = (state) => ({ number: 9, url: 'https://github.com/owner/stock/pull/9', sha: SHA, lang: 0, text: [], app: '', said: '', back: false, state }), STEP = { number: 6, title: 'Ceník', state: 'review', text: 'x', url: 'https://github.com/owner/stock/issues/6', since: 1 };
const steps = (part, more = {}) => ({ at: 'review', list: [STEP], why: '', change: 'https://github.com/owner/stock/pull/9', part, ...more });
const page = (plan, office = {}) => { const s = { ...M.initialState('en'), screen: 'building', login: 'owner', solo: true, handover: true, officeSetup: true, ideaFor: 'stock', ai: { choice: 'claude', window: 'always' } }; Object.assign(s.project, { name: 'stock', finished: 'stock', lookup: { exists: true, private: true } }); s.build = { ...s.build, kind: 'tool', data: 'shared', description: 'x' }; s.progress = { steps: ['install', 'ai'].map((id) => ({ id, state: 'done' })), pulpitUrl: '' }; s.plan = { ...PL.fresh('stock'), ...plan }; s.office = { ...OF.fresh('owner/stock'), open: true, looked: true, ...office }; return s; };
const task = (status, more) => ({ number: 1, url: 'https://github.com/owner/stock/issues/1', fields: { what: 'setup', admin: ADMIN }, print: '0a1b2c3d', text: 'a\n\nb\n\nc', last: 1, since: 0, by: 'yes', accounts: [{ id: '1'.repeat(32), name: 'Acme' }], notes: '', status, ...more });
const show = (s, l = 'en', render = R) => render.render({ ...s, lang: l }, cat[l], cfg), has = (out, key, l = 'en') => out.includes(R.esc(cat[l][key])), mains = (out) => out.split('class="btn main').length - 1, deskOf = (out) => out.slice(out.indexOf('id="office"'));
const broken = (deps) => renderWith({ finish: mutant('finish', "'use strict';", "'use strict';", deps) });
const caught = async (check, bad) => { await check(R); for (const [name, r] of bad) await assert.rejects(async () => check(r), assert.AssertionError, name); };
const DONE = (s) => ({ at: 'done', steps: s }), READY = DONE(steps(PART('ready'))), BLIND = DONE(steps(null, { blind: true })), WAITS = DONE({ at: 'waiting', list: [{ ...STEP, state: 'waiting' }], why: '', change: '', part: null });

describe('a question of the desk', () => {
  test('is shown whatever else waits on the page, in every language, and the page has one main button', () => caught((r) => {
    for (const plan of [READY, BLIND, WAITS]) for (const status of ['plan', 'key1', 'key2', 'account', 'value', 'trouble']) for (const l of LANGS) { const out = show(page(plan, { task: task(status) }), l, r), why = `${l} ${status}`; assert.ok(!has(out, 'office.first', l), why); assert.equal(mains(out), 1, why); assert.equal(mains(deskOf(out)), 0, why); }
    const out = show(page(READY, { task: task('plan') }), 'en', r); assert.ok(out.includes('data-action="office-yes"') && out.includes('data-action="office-no"') && out.includes('data-action="change-yes"'));
    const file = page({}, { task: task('plan') }); file.hasFile = true; assert.ok(show(file, 'en', r).includes('data-action="office-yes"'), 'a promised file does not hide it either');
  }, [['hidden', broken({ office: mutant('office', 'if (first && !yours) return', 'if (first) return') })], ['two main buttons', broken({ office: mutant('office', "first && yours ? inside.replaceAll('class=\"btn main', 'class=\"btn') : inside", 'inside') })]]));
  test('what wants nothing now still lets the step go first', () => { for (const t of [null, task('busy'), task('making'), task('quiet')]) assert.ok(has(show(page(READY, { task: t })), 'office.first')); });
  test('the page learns about it by itself while the step is on the page', async (t) => {
    const check = async (from) => {
      t.mock.timers.reset(); t.mock.timers.enable({ apis: ['setInterval'] }); globalThis.document = { getElementById: () => null }; const h = ready(), s = page(READY, { open: false }), now = { clock: Date.parse('2026-12-27T20:00:30Z') };
      const desk = from.createDesk({ api: () => ({ handover: async () => ({ token: 'lent' }), endHandover: async () => null }), repo: () => 'owner/stock', login: () => 'owner', words: () => OF.WORDS.en, alone: (w) => w(), fetch: h.fetch, page: { addEventListener() {}, removeEventListener() {} } });
      const g = from.create({ state: s, desk, store: () => null, ref: () => 'stock', paint() {}, signedIn: () => true, signedOut() {}, login() {}, visible: () => true, ideaSent() {}, copy: async () => {}, now: () => now.clock, everyMs: 1000 }); running.push(g);
      h.on = false; await g.actions['office-open'](); s.office.email = ADMIN; s.office.step = 5; await g.actions['office-on'](); assert.equal(s.office.task.status, 'quiet'); await h.s.label(h.task('setup').number); t.mock.timers.tick(1000); for (let i = 0; i < 60; i += 1) await new Promise((ok) => { setImmediate(ok); }); assert.equal(s.office.task.status, 'plan');
    };
    await check(OF); await assert.rejects(check(mutant('office', 'if (!o.visible()) return; looks += 1;', 'if (!o.visible() || PL.asks(state)) return; looks += 1;')), assert.AssertionError);
  });
});
const running = [];
afterEach(() => { for (const g of running.splice(0)) g.stop(); });

describe('a step in the hands of Claude', () => {
  test('returned: "Claude repairs it, you do not have to do anything", not "finished"; the desk goes on under it', () => caught((r) => {
    for (const l of LANGS) { const out = show(page(DONE(steps(PART('fixing')))), l, r); assert.ok(has(out, 'building.change.fixing', l) && has(out, 'building.change.fixing.text', l), l); assert.ok(!has(out, 'building.steps.ready.title', l) && !has(out, 'office.first', l) && has(out, 'office.account', l), l); assert.equal(mains(out), 1, l); }
    for (const state of ['checking', 'sent']) assert.ok(!has(show(page(DONE(steps(PART(state)))), 'en', r), 'office.first'), state);
  }, [['still', broken({ office: mutant('office', 'PL.needs(state)', 'PL.asks(state)') })]]));
  test('what needs the person does hold the first steps of the desk', () => { for (const state of ['ready', 'sensitive', 'help']) assert.ok(has(show(page(DONE(steps(PART(state))))), 'office.first'), state); assert.ok(has(show(page(WAITS)), 'office.first')); assert.equal(PL.needs(page({ at: 'waiting', plan: {} })), true); });
  test('a step nobody here can read is not called finished', () => caught((r) => { for (const l of LANGS) { const out = show(page(BLIND), l, r); assert.ok(has(out, 'building.steps.blind.title', l) && has(out, 'building.steps.blind', l), l); assert.ok(!has(out, 'building.steps.ready.title', l), l); } },
    [['title', broken({ plan: mutant('plan', "'use strict';", "'use strict';", { steps: mutant('steps', "blind(s) ? 'building.steps.blind.title' : ", '') }) })]]));
  test('M3: with working hours for the AI "at the latest" would not be true, so no text promises it', () => { const LATEST = /nejpozději do hodiny|at the latest|spätestens|senest|como muy tarde|como máximo|viimeistään|au plus tard|al più tardi|al massimo|遅くとも|늦어도|uiterlijk|najpóźniej w|no máximo em|senast|最晚/i; for (const l of LANGS) for (const key of ['office.convert.plan', 'building.done.1.redo.text', 'building.done.1.text', 'building.plan.sent', 'building.steps.queued', 'help.answer.claude']) assert.doesNotMatch(cat[l][key], LATEST, `${l} ${key}`); });
  test('the words are for a person who waits', () => { assert.match(cat.cs['building.change.fixing.text'], /^Nemusíte dělat nic\./); assert.match(cat.cs['building.steps.queued'], /sám/); assert.ok(ST.still(steps(PART('fixing'))) && !ST.still(steps(null)) && !ST.still({ ...steps(PART('fixing')), at: 'waiting' })); });
});

describe('CH25: the app is made ready for the colleagues', () => {
  const OVER = { at: 'done', number: 5, steps: { at: 'done', list: [{ ...STEP, state: 'done' }], why: '', change: '', part: null } }, convert = (move) => ({ task: task('convert', { fields: { what: 'app' }, move }) }), MOVE = { number: 18, over: false, refused: false, tasks: 0, approved: 0 };
  const PLAN = { state: 'waiting', number: 18, url: 'https://github.com/owner/stock/issues/18', plan: readQuestion(renderQuestion({ plan: { does: ['Tlačítko uloží data do souboru.'], who: 'Vy.', data: 'Nářadí.', undo: 'Zpět.', check: 'Test.', flows: 'Nic.', steps: ['Tlačítko'], not: [] }, links: [], questions: [] }, { files: 0, lang: 'cs' })) };
  const none = { at: 'none', number: 18 }, finish = (a, b) => broken({ plan: mutant('plan', a, b) });
  test('while the plan is being written the page says so, in every language, and claims neither "all is done" nor "you may close the window"', () => caught((r) => {
    for (const plan of [OVER, none]) for (const move of [null, MOVE]) for (const l of LANGS) { const out = show(page(plan, convert(move)), l, r), why = `${plan.at} ${l}`; assert.ok(has(out, 'office.convert.plan', l) && has(out, 'building.done.1.text', l), why); for (const key of ['building.steps.over', 'building.done.title', 'building.done.lead']) assert.ok(!has(out, key, l), `${why} ${key}`); assert.ok(mains(out) <= 1, why); }
    const after = show(page({ ...OVER, number: 18 }, convert(MOVE)), 'en', r); assert.ok(has(after, 'office.wait') && !has(after, 'building.steps.over') && !has(after, 'office.convert.plan'), 'its own steps are over: the desk goes on');
  }, [['nothing', finish("if (!t || (s.at !== 'none'", "if (true || (s.at !== 'none'")], ['the older idea', finish("t.move.number === s.number ? 'after' : 'plan'", "true ? 'after' : 'plan'")]]));
  test('without such an idea the words are as always: no desk, a desk of another project, an idea that is over', () => {
    for (const s of [page(OVER), page(OVER, { ...convert(MOVE), repo: 'owner/other' }), page(OVER, convert({ ...MOVE, over: true })), page(OVER, { task: task('done') })]) { const out = show(s); assert.ok(has(out, 'building.steps.over') && !has(out, 'office.convert.plan')); }
  });
  test('the plan is shown as any other, with "Yes, build it", and the desk waits under it', () => { for (const l of LANGS) { const out = show(page({ at: 'waiting', number: 18, plan: PLAN.plan, url: PLAN.url }, convert(MOVE)), l); assert.ok(out.includes('data-action="plan-yes"') && out.includes('Tlačítko uloží data do souboru.') && has(out, 'office.first', l), l); assert.equal(mains(out), 1, l); } });
  const quiet = async () => { for (let i = 0; i < 60; i += 1) await new Promise((ok) => { setImmediate(ok); }); };
  test('the list of GitHub does not have the idea yet: the page looks again by itself until the plan is there, and nobody is signed out meanwhile', async (t) => {
    const check = async (from, office = convert(MOVE), found = true) => {
      t.mock.timers.reset(); t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] }); const s = page({}, office), answers = [{ state: 'done', number: 5, steps: OVER.steps }, { state: 'done', number: 5, steps: OVER.steps }, { state: 'none', number: 18 }, PLAN]; let asked = 0, out = 0;
      const g = from.create({ state: s, api: () => ({ plan: async () => answers[Math.min(asked++, 3)] }), ref: () => 'stock', paint() {}, signedIn: () => true, signedOut() {}, over: () => { out += 1; }, login() {}, visible: () => true, everyMs: 1000 }); running.push(g);
      await g.look(); for (let i = 0; i < 4; i += 1) { t.mock.timers.tick(1000); await quiet(); } assert.deepEqual([s.plan.at, out > 0], found ? ['waiting', false] : ['done', true]); if (found) assert.equal(s.plan.number, 18); else assert.equal(asked, 1, 'nothing more comes, so it stops as before');
    };
    await check(PL); await check(PL, {}, false); for (const cut of [["ST.over(state.plan.steps) && !moving(state)) stop();", "state.plan.steps.at === 'done') stop();"], ["at === 'done' && !moving(state) && (state.plan.steps.at === 'running'", "at === 'done' && (state.plan.steps.at === 'running'"]]) await assert.rejects(check(mutant('plan', ...cut)), assert.AssertionError, cut[0]);
  });
  test('CH27: a step of the conversion starts to wait while the page is open: "Yes, build all the steps" comes by itself, also beside a step that is being built', async (t) => {
    const at = (state, more = []) => ({ state: 'done', number: 18, steps: { at: state, list: [{ ...STEP, number: 19, state: state === 'waiting' ? 'running' : state }, ...more], why: '', change: '', part: null } }), wait = { ...STEP, number: 20, title: 'Appka pro kolegy', state: 'waiting' };
    const check = async (from) => {
      t.mock.timers.reset(); t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] }); const s = page({}, convert(MOVE)), answers = [{ state: 'done', number: 5, steps: OVER.steps }, { state: 'answered', number: 18, agreed: true }, at('running'), at('waiting', [wait])]; let asked = 0, out = 0;
      const g = from.create({ state: s, api: () => ({ plan: async () => answers[Math.min(asked++, 3)] }), ref: () => 'stock', paint() {}, signedIn: () => true, signedOut() {}, over: () => { out += 1; }, login() {}, visible: () => true, everyMs: 1000 }); running.push(g);
      await g.look(); assert.ok(!show(s).includes('steps-yes')); for (let i = 0; i < 4; i += 1) { t.mock.timers.tick(1000); await quiet(); }
      for (const l of LANGS) { const html = show(s, l); assert.ok(html.includes('data-action="steps-yes"') && has(html, 'building.steps.yes', l) && html.includes('Appka pro kolegy'), l); } assert.equal(out, 0, 'nobody was signed out');
    };
    await check(PL); for (const cut of [["ST.over(state.plan.steps) && !moving(state)) stop();", "state.plan.steps.at === 'done') stop();"], ["at === 'done' && !moving(state) && (state.plan.steps.at === 'running'", "at === 'done' && (state.plan.steps.at === 'running'"]]) await assert.rejects(check(mutant('plan', ...cut)), assert.AssertionError, cut[0]);
  });
  test('loaded again in the middle: the desk wakes the plan card, once', async () => {
    const check = async (from) => {
      globalThis.document = { getElementById: () => null }; const s = page(OVER, { open: false }); let sent = 0, move = MOVE;
      const g = from.create({ state: s, desk: { ready: true, look: async () => convert(move).task }, store: () => null, ref: () => 'stock', paint() {}, signedIn: () => true, signedOut() {}, login() {}, visible: () => true, ideaSent: () => { sent += 1; }, copy: async () => {}, now: () => 1, everyMs: 1e6 }); running.push(g);
      await g.actions['office-open'](); await g.look(); assert.equal(sent, 1); move = { ...MOVE, over: true, refused: true }; s.office = OF.fresh('owner/stock'); await g.actions['office-open'](); assert.equal(sent, 1, 'an idea that is over wakes nobody');
    };
    await check(OF); await assert.rejects(check(mutant('office', "if (moved && t.status === 'convert' && t.move && !t.move.over) o.ideaSent();", '')), assert.AssertionError);
  });
});
