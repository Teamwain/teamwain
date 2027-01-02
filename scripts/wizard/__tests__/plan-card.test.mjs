// T102b: the plan of the app on the last page of the wizard (wizard/js/plan.js, finish.js): what the person sees, what is sent, and what a repaint or a late answer may not do.
import { afterEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { renderQuestion } from '#core/connections/format.mjs';
import { json, mutant, renderWith, wiz, stepsCfg } from './helpers.mjs';

const M = wiz('model'), R = wiz('render'), PL = wiz('plan'), { readQuestion } = wiz('plan-text'), LANGS = wiz('langs').LANGS;
const cat = Object.fromEntries(LANGS.map((l) => [l, json(`locales/${l}/wizard.json`)])), cfg = { ...stepsCfg(), backendUrl: 'https://worker.example.test', loginUrl: '/api/login' };
const DRAFT = { plan: { does: ['Každý si zarezervuje místnost.'], who: 'Šest lidí.', data: 'Jméno a čas.', undo: 'Týden zpátky.', check: 'Test souběhu.', flows: 'Nic nečte odjinud a nic neposílá.', steps: ['Seznam'], not: ['Platby'] }, links: [{ from: 'Místnosti', to: 'Rezervace', why: 'Číslo.' }], questions: [{ text: 'Kdo smí rušit?', example: 'jen vedoucí' }, { text: 'Jak dlouho dopředu?', example: 'měsíc' }] };
const URL5 = 'https://github.com/jana/sklad/issues/5#issuecomment-1', read = (draft = DRAFT) => readQuestion(renderQuestion(draft, { files: 2, lang: 'cs' })), WAITS = (plan = read()) => ({ state: 'waiting', number: 5, url: URL5, plan });
const page = (plan = {}, more = {}) => { const s = { ...M.initialState('en'), screen: 'building', login: 'jana', handover: true, ai: { choice: 'claude', window: 'always' }, ...more }; Object.assign(s.project, { name: 'sklad', finished: 'sklad', lookup: { exists: true, private: true } }); s.progress = { steps: ['install', 'ai'].map((id) => ({ id, state: 'done' })), pulpitUrl: '' }; s.plan = { ...PL.fresh('sklad'), ...plan }; return s; };
const show = (s, lang = 'en', render = R) => render.render({ ...s, lang }, cat[lang], cfg), waiting = (over = {}) => ({ at: 'waiting', number: 5, url: URL5, plan: { ...read(), does: ['Každý si zarezervuje <b>místnost</b>.'], areas: [{ name: '<i>Kdo', text: '<i>Šest lidí.' }, ...read().areas.slice(1)], rest: ['Jména jdou <i>jinam'], links: [{ from: '<i>Místnosti', to: 'Rezervace', why: '<i>Číslo.' }], questions: [{ text: '<i>Kdo smí rušit?', example: '<i>jen vedoucí' }, read().questions[1]], ...over } });
const STEPS = (at) => ({ at, why: '', change: '', list: [{ number: 6, title: 'Seznam', text: 'Seznam', url: '', state: at }] });
const count = (html, part) => html.split(part).length - 1;

describe('the last page', () => {
  test('nothing is ready yet: the page says as always what comes, with a quiet button to look', () => {
    for (const l of LANGS) { const out = show(page(), l); assert.ok(out.includes(R.esc(cat[l]['building.done.title'])) && out.includes(R.esc(cat[l]['building.plan.look']))); assert.equal(count(out, 'class="btn main'), 0); }
    assert.ok(!show(page({}, { handover: false })).includes('plan-look')); assert.ok(!show(page({}, { ai: { choice: 'copilot', window: 'always' } })).includes('plan-look')); assert.ok(show(page({ said: 'none' })).includes(cat.en['building.plan.none']));
  });
  test('T143: a private project of the web is opened from a link in the project, no link for the colleagues is promised; a public one and a tool keep their sentence', () => {
    for (const l of LANGS) { const kind = (k, isPrivate) => { const s = page({ at: 'off' }); s.build = { ...s.build, kind: k }; s.project.lookup = { exists: true, private: isPrivate }; const out = show(s, l); return ['text', 'private'].map((w) => out.includes(`<p>${R.esc(cat[l][`building.done.4.${w}`])}</p>`)); };
      assert.deepEqual([kind('web', true), kind('web', false), kind('tool', true)], [[false, true], [true, false], [true, false]], l);
      assert.deepEqual([kind('web', undefined), kind('tool', undefined)], [[false, false], [true, false]], `CH26: not known yet, ${l}`); }
  });
  test('a plan waits: it is what the page is about, whole, with one main button; every value is escaped', () => {
    for (const l of LANGS) {
      const out = show(page(waiting()), l); assert.ok(out.includes(R.esc(cat[l]['building.plan.title'])) && !out.includes(R.esc(cat[l]['building.done.title'])), l); assert.equal(count(out, 'class="btn main'), 1, l); assert.match(out, /class="btn main" data-action="plan-yes"/);
      for (const text of ['zarezervuje &lt;b&gt;místnost&lt;/b&gt;', '&lt;i&gt;Kdo', '&lt;i&gt;Šest lidí.', 'Jméno a čas.', 'Týden zpátky.', 'Test souběhu.', 'Seznam', 'Platby', '&lt;i&gt;Místnosti → Rezervace', '&lt;i&gt;Číslo.', '&lt;i&gt;Kdo smí rušit?', '&lt;i&gt;jen vedoucí', 'Jména jdou &lt;i&gt;jinam']) assert.ok(out.includes(text), `${l}: ${text}`);
      assert.ok(!out.includes('<i>'), l); assert.doesNotMatch(out, />building\.plan\.[a-z]+</);
    }
    const out = show(page({ ...waiting(), answers: ['re"cepce'], note: '</textarea><i>', noteOpen: true, folds: [false, true] })); assert.ok(out.includes('value="re&quot;cepce"') && out.includes('&lt;/textarea&gt;&lt;i&gt;') && out.includes('id="plan-no" open') && out.includes('id="plan-fold-1" open') && out.includes('id="plan-fold-0">'));
    assert.equal(show(page({ ...waiting(), busy: true })).match(/<button[^>]* class="btn[^>]* disabled/g).length, 2);
  });
  test('what we cannot answer here leads to GitHub: a question in words, an older project, a strange shape', () => {
    for (const s of [page({ at: 'question', url: URL5 }), page(waiting({ answers: false })), page({ at: 'waiting', url: URL5, plan: null })]) { const out = show(s); assert.ok(out.includes(`href="${URL5}"`) && out.includes(cat.en['building.plan.open'])); assert.ok(!out.includes('plan-yes') && !out.includes('data-plan-answer')); assert.equal(count(out, 'class="btn main'), 1); }
    const evil = show(page({ at: 'question', url: 'javascript:alert(1)' })); assert.ok(!evil.includes('javascript:') && evil.includes('https://github.com/jana/sklad/issues'));
    for (const bad of [null, {}, { ...read(), does: 'x' }, { ...read(), folds: [{ title: 'a' }] }, { ...read(), questions: [{ text: 1, example: '' }] }, { ...read(), print: 'x' }]) assert.equal(PL.valid(bad), false); assert.ok(PL.valid(read()));
  });
  test('answered, and being built: the page says so and asks nothing more; the plan of another project is not shown', () => {
    const sent = show(page({ at: 'answered' })), done = show(page({ at: 'done', steps: STEPS('running') })); assert.ok(sent.includes(cat.en['building.plan.sent']) && sent.includes('plan-look') && !sent.includes('plan-yes'), 'a corrected plan may come'); assert.ok(done.includes(cat.en['building.plan.done']) && count(done, `<b>${cat.en['building.state.done']}</b>`) === 2);
    const redo = show(page({ at: 'answered', redo: true })), first = (k) => cat.en[`building.done.1${k}`]; assert.ok(redo.includes(first('.redo')) && redo.includes(first('.redo.text')) && !redo.includes(first('')), 'CH9'); assert.ok(sent.includes(first('')) && !sent.includes(first('.redo')) && !done.includes(first('.redo')));
    const other = page(waiting()); other.plan.ref = 'jiny'; assert.ok(show(other).includes('plan-look') && !show(other).includes('plan-yes'));
  });
});

const running = [];
afterEach(() => { for (const p of running.splice(0)) p.stop(); });
/** The glue with a fake server; `answers` = what it says, one after another (the last one stays). */
function glue(answers, { signed = true, from = PL, everyMs = 1e6, learn } = {}) {
  const seen = { paints: 0, asked: 0, sent: [], logins: 0, on: {} }, state = page(), now = { signed, ref: 'sklad', send: async () => ({ url: '' }), visible: true };
  const next = async () => { seen.asked += 1; const a = answers.length > 1 ? answers.shift() : answers[0]; if (a instanceof Error) throw a; return typeof a === 'function' ? a() : a; };
  const p = from.create({ state, api: () => ({ plan: next, answerPlan: async (ref, body) => { seen.sent.push([ref, body]); return now.send(); } }), ref: () => now.ref, paint: () => { seen.paints += 1; }, signedIn: () => now.signed, signedOut: () => { now.signed = false; }, login: () => { seen.logins += 1; }, visible: () => now.visible, everyMs, learn });
  running.push(p); p.attach({ addEventListener: (type, fn) => { seen.on[type] = fn; } });
  const type = (id, value) => seen.on.input({ target: { id, value, getAttribute: (k) => (k === 'data-plan-answer' ? /^plan-answer-(\d)$/.exec(id)?.[1] ?? null : null) } });
  return { p, state, seen, now, type };
}
const err = (status, code = '') => Object.assign(new Error(code), { status, code });

describe('looking and answering', () => {
  test('the sign-in ended with the installation: the button leads to it, and nothing is asked without it', async () => {
    const g = glue([WAITS()], { signed: false }); await g.p.look(); assert.deepEqual([g.seen.asked, g.seen.logins], [0, 0]); await g.p.look(true); assert.deepEqual([g.seen.asked, g.seen.logins], [0, 1]);
    const late = glue([err(401)]); await late.p.look(true); assert.deepEqual([late.now.signed, late.seen.logins, late.state.plan.busy], [false, 1, false]);
    const back = glue([err(401)]); await back.p.look('auto'); assert.deepEqual([back.seen.logins, back.state.plan.said, back.state.plan.busy], [0, 'signin', false], 'refused right after the sign-in: the reason is said, not tried round and round'); await back.p.look('auto'); assert.deepEqual([back.seen.asked, back.seen.logins], [1, 0]);
    assert.ok(show(back.state).includes(cat.en['notoken.copilot.signin'])); const mid = glue([WAITS()]); await mid.p.look(); mid.now.send = async () => { throw err(401); }; await mid.p.send(true); assert.deepEqual([mid.state.plan.said, mid.now.signed], ['signin', false]);
  });
  test('"yes" sends what the person wrote, once, with the print of the plan they saw', async () => {
    const g = glue([{ state: 'none' }, WAITS()]); await g.p.look(true); assert.equal(g.state.plan.said, 'none'); await g.p.look(true); assert.equal(g.state.plan.at, 'waiting'); g.type('plan-answer-1', 'týden');
    const both = [g.p.send(true), g.p.send(true)]; await Promise.all(both);
    assert.deepEqual(g.seen.sent, [['sklad', { number: 5, print: read().print, agree: true, answers: ['', 'týden'], note: '' }]]); assert.equal(g.state.plan.at, 'answered');
  });
  test('T149: a "yes" is remembered as one, a correction is not, and the project says it again after the page is loaded anew', async () => {
    const check = async (from) => { for (const agree of [true, false]) { const g = glue([WAITS()], { from }); await g.p.look(); if (!agree) g.type('plan-note', 'Uvidí to i sklad.'); await g.p.send(agree); assert.deepEqual([g.state.plan.at, g.state.plan.agreed, g.state.plan.redo], ['answered', agree, !agree]); }
      for (const [r, want] of [[{ state: 'answered', agreed: true }, true], [{ state: 'answered' }, false], [{ state: 'none', agreed: true }, false]]) { const g = glue([r], { from }); await g.p.look(); assert.equal(g.state.plan.agreed, want); }
      const again = glue([{ state: 'answered', redo: true }], { from }); await again.p.look(); assert.equal(again.state.plan.redo, true); };
    await check(PL); for (const [a, b] of [["at: 'answered', agreed: agree", "at: 'answered'"], ["agreed: at === 'answered' && !!r && r.agreed === true, ", '']]) await assert.rejects(check(mutant('plan', a, b)), assert.AssertionError, a);
  });
  test('"something different" needs the sentence', async () => {
    globalThis.document = { getElementById: () => null }; const g = glue([WAITS()]); await g.p.look(); await g.p.send(false); assert.equal(g.seen.sent.length, 0); delete globalThis.document;
    g.type('plan-note', 'Uvidí to i sklad.'); await g.p.send(false); assert.deepEqual([g.seen.sent[0][1].agree, g.seen.sent[0][1].note], [false, 'Uvidí to i sklad.']);
  });
  test('T215: a yes never throws away what is written under "I want something different"', async () => {
    const check = async (from) => { const g = glue([WAITS()], { from }); await g.p.look(); g.type('plan-note', 'Uvidí to i sklad.'); await g.p.send(true); assert.deepEqual([g.seen.sent.length, g.state.plan.said, g.state.plan.noteOpen, g.state.plan.note], [0, 'unsent', true, 'Uvidí to i sklad.']); g.type('plan-note', ''); await g.p.send(true); assert.equal(g.seen.sent[0][1].agree, true); };
    await check(PL); await assert.rejects(check(mutant('plan', "if (agree && said) { set({ said: 'unsent', noteOpen: !!s.note.trim() }); return Promise.resolve(); }", '')), assert.AssertionError);
  });
  test('the same plan again repaints nothing and keeps what is written; another one starts empty', async () => {
    const other = read({ ...DRAFT, questions: [] }), g = glue([WAITS(), WAITS(), WAITS(other)]); await g.p.look(); g.type('plan-answer-0', 'recepce'); const { paints } = g.seen; await g.p.look(); assert.equal(g.seen.paints, paints); assert.equal(g.state.plan.answers[0], 'recepce');
    await g.p.look(); assert.deepEqual([g.state.plan.answers, g.state.plan.plan.print], [[], other.print]);
  });
  test('the plan changed meanwhile: nothing is agreed, the new one is shown and said', async () => {
    const other = read({ ...DRAFT, questions: [] }), g = glue([WAITS(), WAITS(other)]); await g.p.look(); g.now.send = async () => { throw err(409, 'plan-changed'); }; await g.p.send(true); assert.deepEqual([g.state.plan.at, g.state.plan.said, g.state.plan.plan.print, g.state.plan.busy], ['waiting', 'changed', other.print, false]);
  });
  test('after an answer the page goes on looking and shows the corrected plan; once the tasks are made it stops', async () => {
    const other = read({ ...DRAFT, questions: [] }), g = glue([WAITS(), { state: 'answered', number: 5 }, WAITS(other), { state: 'done', number: 5, steps: STEPS('done') }], { everyMs: 5 }), until = async (at) => { for (let i = 0; i < 200 && g.state.plan.at !== at; i += 1) await new Promise((r) => { setTimeout(r, 2); }); assert.equal(g.state.plan.at, at); };
    await g.p.look(); g.type('plan-note', 'Uvidí to i sklad.'); g.now.visible = false; await g.p.send(false); assert.equal(g.state.plan.at, 'answered'); g.now.visible = true; await until('waiting'); assert.equal(g.state.plan.plan.print, other.print); await until('done'); const { asked } = g.seen; await new Promise((r) => { setTimeout(r, 40); }); assert.equal(g.seen.asked, asked);
  });
  test('the plan changed and the next look fails: the buttons work again and it is said; somebody has answered it: no "here is the new one"', async () => {
    const g = glue([WAITS(), err(0)]); await g.p.look(); g.now.send = async () => { throw err(409, 'plan-changed'); }; const { paints } = g.seen; await g.p.send(true); assert.deepEqual([g.state.plan.busy, g.state.plan.said, g.seen.paints > paints + 1], [false, 'changed', true]);
    const a = glue([WAITS(), { state: 'answered', number: 5 }]); await a.p.look(); a.now.send = g.now.send; await a.p.send(true); assert.deepEqual([a.state.plan.at, a.state.plan.said], ['answered', '']);
    const c = glue([WAITS(), { state: 'unsure', number: 5 }]); await c.p.look(); c.now.send = g.now.send; await c.p.send(true); assert.deepEqual([c.state.plan.at, c.state.plan.said], ['unsure', 'unsure'], 'a colleague has agreed meanwhile: it does not vanish without a word');
  });
  test('a plan without the button cannot be agreed to; a look that was on its way when the answer went out changes nothing; the same plan under another idea is another one', async () => {
    const older = glue([{ ...WAITS(), plan: { ...read(), answers: false } }]); await older.p.look(); await older.p.send(true); assert.equal(older.seen.sent.length, 0);
    let late; const g = glue([WAITS(), () => new Promise((ok) => { late = ok; })]); await g.p.look(); const second = g.p.look(); await null; await g.p.send(true); late(WAITS()); await second; assert.equal(g.state.plan.at, 'answered');
    const n = glue([WAITS(), { ...WAITS(), number: 6 }]); await n.p.look(); n.type('plan-answer-0', 'recepce'); await n.p.look(); assert.deepEqual([n.state.plan.number, n.state.plan.answers], [6, []]);
  });
  test('a page nobody looks at stops asking after a while', async () => {
    const g = glue([WAITS()], { everyMs: 1 }); g.now.visible = false; await g.p.look(); await new Promise((r) => { setTimeout(r, 90 * 30); }); g.now.visible = true; await new Promise((r) => { setTimeout(r, 40); }); assert.equal(g.seen.asked, 1);
    const h = glue([WAITS()], { everyMs: 20 }); await h.p.look(); await new Promise((r) => { setTimeout(r, 90); }); assert.ok(h.seen.asked > 1, 'and before that it asks');
  });
  test('a failure is said and can be tried again with everything still there; an unknown address is not asked again', async () => {
    const g = glue([WAITS()]); await g.p.look(); g.type('plan-answer-0', 'recepce'); g.now.send = async () => { throw err(502); }; await g.p.send(true); assert.deepEqual([g.state.plan.at, g.state.plan.said, g.state.plan.busy, g.state.plan.answers[0]], ['waiting', 'failed', false, 'recepce']); g.now.send = async () => ({}); await g.p.send(true); assert.equal(g.state.plan.at, 'answered');
    const other = glue([WAITS()]); await other.p.look(); other.now.send = async () => { throw err(409, 'plan-on-github'); }; await other.p.send(true); assert.equal(other.state.plan.at, 'question', 'the project does not take it from here: the way leads to GitHub');
    const off = glue([err(404)]); await off.p.look(true); assert.deepEqual([off.state.plan.at, off.state.plan.busy], ['off', false]);
  });
  test('what cannot be told from here leads to GitHub once it is asked for, and by itself the page says nothing', async () => {
    const UNSURE = { state: 'unsure', url: 'https://github.com/jana/proj/issues' }, html = (g) => PL.card(page(g.state.plan), { esc: R.esc, tr: (k) => k, projectUrl: 'https://github.com/jana/proj', link: (url, cls, text) => `<a href="${url}">${text}</a>` });
    const g = glue([UNSURE]); await g.p.look(); assert.match(html(g), /data-action="plan-look"/); assert.ok(!html(g).includes('unsure'));
    await g.p.look(true); assert.match(html(g), /building\.plan\.unsure.*<a href="https:\/\/github\.com\/jana\/proj\/issues">building\.ai\.project<\/a>/); assert.ok(!html(g).includes('plan-look')); await g.p.look(); assert.match(html(g), /building\.plan\.unsure/, 'it stays there'); g.p.stop();
  });
  test('a late answer about another project is dropped; a page nobody sees asks nothing', async () => {
    let let1; const g = glue([() => new Promise((ok) => { let1 = ok; })]), first = g.p.look(true); await null; g.now.ref = 'jiny'; let1(WAITS()); await first; assert.equal(g.state.plan.at, '');
    const q = glue([{ state: 'none' }, { state: 'none' }, WAITS()], { everyMs: 5 }), sleep = () => new Promise((r) => { setTimeout(r, 40); }); q.now.visible = false; await q.p.look(); await sleep(); assert.equal(q.seen.asked, 1); q.now.visible = true; await sleep(); assert.equal(q.state.plan.at, 'waiting');
  });
  test('T140: the sign-in ends while the plan is open: it is said, the plan and the words in it stay, and the one main button signs in', async () => {
    const check = async (from) => {
      const g = glue([WAITS(), err(401)], { from }); await g.p.look(); g.type('plan-answer-0', 'recepce'); g.type('plan-note', 'Uvidí to i sklad.'); await g.p.look();
      assert.deepEqual([g.state.plan.at, g.state.plan.said, g.state.plan.answers[0], g.state.plan.note, g.seen.logins], ['waiting', 'signin', 'recepce', 'Uvidí to i sklad.', 0]);
      for (const l of LANGS) { const out = show({ ...g.state }, l, renderWith({ finish: mutant('finish', "'use strict';", "'use strict';", { plan: from }) })); assert.ok(out.includes(R.esc(cat[l]['notoken.copilot.signin'])) && out.includes('value="recepce"'), l); assert.equal(count(out, 'class="btn main'), 1, l); assert.match(out, new RegExp(`class="btn main" data-action="plan-look">${R.esc(cat[l]['project.expired.button'])}<`)); assert.ok(!out.includes('plan-yes')); assert.match(out, /data-action="plan-send" disabled/); }
      await g.p.look(true); assert.equal(g.seen.logins, 1, 'the button leads to the sign-in');
    };
    await check(PL); for (const [a, b] of [["at: no ? 'off' : state.plan.at", "at: no ? 'off' : over ? '' : state.plan.at"], ["pressed ? '' : 'signin'", "byHand === 'auto' ? 'signin' : ''"], ["var out = s.said === 'signin';", 'var out = false;']]) await assert.rejects(check(mutant('plan', a, b)), assert.AssertionError, a);
  });
  test('T140: a no that lasts is said and not asked again, whatever its number is; a trouble of the moment is', async () => {
    const check = async (from) => {
      for (const e of [err(404), err(409, 'app-not-installed'), err(409, 'repo-moved'), err(403, 'not-admin'), err(403, 'not-from-template')]) for (const how of [undefined, true, 'auto']) {
        const g = glue([e], { from, everyMs: 2 }); await g.p.look(how); assert.deepEqual([g.state.plan.at, g.state.plan.said, g.state.plan.busy, g.now.signed], ['off', 'gone', false, true], e.code); await new Promise((r) => { setTimeout(r, 10); }); assert.equal(g.seen.asked, 1);
        const out = show(g.state); assert.ok(out.includes(cat.en['add.gone']) && !out.includes(cat.en['building.plan.failed'])); assert.equal(count(out, 'data-action="plan-look"'), 1, 'the person may put our app back and look again');
        g.state.visit = true; assert.equal(count(show(g.state), cat.en['add.gone']), 1, 'once, also in a visit');
      }
      for (const e of [err(502), err(429, 'rate-limited'), err(0)]) { const g = glue([e, WAITS()], { from }); await g.p.look(true); assert.deepEqual([g.state.plan.at, g.state.plan.said], ['', 'failed']); await g.p.look(true); assert.equal(g.state.plan.at, 'waiting'); }
      const s = glue([WAITS()], { from }); await s.p.look(); s.type('plan-answer-0', 'recepce'); s.now.send = async () => { throw err(403, 'not-admin'); }; await s.p.send(true); assert.deepEqual([s.state.plan.at, s.state.plan.said, s.state.plan.answers[0]], ['waiting', 'gone', 'recepce']);
    };
    await check(PL); for (const [a, b] of [['|| REFUSED.indexOf(err.code) >= 0', ''], ["if (isRefused(err)) { set({ busy: false, said: 'gone' }); return null; }", '']]) await assert.rejects(check(mutant('plan', a, b)), assert.AssertionError, a);
  });
  test('T140: the sign-in ends beside a question in words, or a plan that cannot be read here: it is said and one button signs in, for the owner and in a visit', async () => {
    const check = async (from) => {
      for (const visit of [false, true]) for (const first of [{ state: 'question', number: 5, url: URL5 }, { state: 'waiting', number: 5, url: URL5, plan: null }]) {
        const g = glue([first, err(401)], { from }); g.state.visit = visit; await g.p.look(); const render = renderWith({ finish: mutant('finish', "'use strict';", "'use strict';", { plan: from }) }); assert.ok(!show(g.state, 'en', render).includes('plan-look'));
        await g.p.look(); assert.deepEqual([g.state.plan.at, g.state.plan.said, g.seen.logins], [first.state, 'signin', 0]);
        for (const l of LANGS) { const out = show(g.state, l, render); assert.ok(out.includes(R.esc(cat[l]['notoken.copilot.signin'])) && out.includes(`href="${URL5}"`), l); assert.equal(count(out, 'class="btn main'), 1, l); assert.ok(out.includes(`class="btn main" data-action="plan-look">${R.esc(cat[l]['project.expired.button'])}<`), l); }
        await g.p.look(true); assert.equal(g.seen.logins, 1);
      }
    };
    await check(PL); for (const [a, b] of [["return (out ? said : '')", "return ''"], ["(out ? again(o) : '')", "''"]]) await assert.rejects(check(mutant('plan', a, b)), assert.AssertionError, a);
  });
  test('T140: after a no the owner can look again, and what was written comes back with the same plan only', async () => {
    const other = read({ ...DRAFT, questions: [] }), check = async (from) => {
      for (const byHand of [undefined, true]) for (const [next, kept] of [[WAITS(), 'recepce'], [WAITS(other), undefined]]) {
        const g = glue([WAITS(), err(409, 'app-not-installed'), err(502), next], { from }); await g.p.look(); g.type('plan-answer-0', 'recepce'); await g.p.look(byHand); assert.equal(g.state.plan.at, 'off');
        const out = from.card(g.state, { esc: R.esc, tr: (k) => k, projectUrl: '', link: () => '' }); assert.ok(out.includes('data-action="plan-look"') && out.includes('add.gone') && !out.includes('plan-yes'));
        await g.p.look(true); assert.deepEqual([g.state.plan.at, g.state.plan.said, g.state.plan.busy], ['off', 'failed', false]); await g.p.look(true); assert.deepEqual([g.state.plan.at, g.state.plan.said, g.state.plan.answers[0]], ['waiting', '', kept]);
      }
    };
    await check(PL); for (const [a, b] of [["if (s.at !== 'waiting') return '<div", "if (s.at === 'off') return said; if (s.at !== 'waiting') return '<div"], ['same || lost ? { answers: was.answers,', 'same || lost ? { answers: [],']]) await assert.rejects(check(mutant('plan', a, b)), assert.AssertionError, a);
  });
  test('T140: before a new sign-in the page says that what is written will be gone, and only when something is', async () => {
    const check = async (from) => {
      const draw = (s, l = 'en') => from.card({ ...s, lang: l }, { esc: R.esc, tr: (k) => cat[l][k], projectUrl: '', link: () => '' }), hint = (s, l) => /<p [^>]*id="plan-copy"( hidden)?>([^<]*)</.exec(draw(s, l));
      const g = glue([WAITS(), err(401)], { from }); await g.p.look(); g.type('plan-answer-0', 'recepce'); assert.equal(hint(g.state), null, 'not while the sign-in holds'); g.type('plan-answer-0', ' '); await g.p.look(); assert.equal(hint(g.state)[1], ' hidden');
      const node = { hidden: true }, write = (id, value) => g.seen.on.input({ target: { id, value, ownerDocument: { getElementById: () => node }, getAttribute: () => (id === 'plan-answer-0' ? '0' : null) } });
      for (const id of ['plan-answer-0', 'plan-note']) { write(id, 'x'); assert.equal(node.hidden, false, id); for (const l of LANGS) assert.deepEqual(hint(g.state, l).slice(1), [undefined, R.esc(cat[l]['building.plan.copyFirst'])], l); write(id, ''); assert.equal(node.hidden, true, id); }
      // The no hid the plan and the sign-in is over too: the words are shown before they are lost.
      for (const end of [(x) => { x.now.signed = false; }, () => {}]) for (const word of ['recepce', '']) {
        const x = glue([WAITS(), err(409, 'app-not-installed'), err(401)], { from }); await x.p.look(); x.type('plan-answer-0', word); await x.p.look(); end(x); await x.p.look(true);
        assert.deepEqual([x.seen.logins, x.state.plan.at, x.state.plan.busy], word ? [0, 'waiting', false] : [1, 'off', false]); if (word) { assert.ok(draw(x.state).includes('value="recepce"') && hint(x.state)[1] === undefined); await x.p.look(true); assert.equal(x.seen.logins, 1); }
      }
    };
    await check(PL); for (const [a, b] of [["(written(s) ? '' : ' hidden')", "''"], ['if (hint) hint.hidden = !written(state.plan) && !state.plan.want.trim();', ''], ["byHand !== 'auto' && !rescue()", "byHand !== 'auto'"], ['if (pressed && over && rescue()) return;', '']]) await assert.rejects(check(mutant('plan', a, b)), assert.AssertionError, a);
  });
  test('T140: a visit says only what holds: no "sign in" to who is signed in, and that nobody knows who can read the project', async () => {
    const check = async (from) => {
      const draw = (s, l = 'en') => from.card({ ...s, lang: l }, { esc: R.esc, tr: (k) => cat[l][k], projectUrl: '', link: () => '' });
      for (const l of LANGS) { const has = (more) => draw(page({}, { visit: true, ...more }), l).includes(R.esc(cat[l]['building.plan.visit.text'])); assert.deepEqual([has({ sessionOver: true }), has({ login: null }), has({})], [true, true, false], l); }
      const visit = async (known) => { const g = glue([WAITS()], { from, learn: async () => known }); g.state.visit = true; g.state.project.lookup = null; await g.p.look(); await null; await null; return g; };
      const no = await visit(false), yes = await visit(true), said = (g, l = 'en') => draw(g.state, l).includes(R.esc(cat[l]['building.plan.whoReads'])); for (const l of LANGS) assert.ok(said(no, l), l); assert.equal(said(yes), false);
      no.type('plan-answer-0', 'recepce'); const { paints } = no.seen; await no.p.look(); await null; assert.deepEqual([no.seen.paints, said(no), no.state.plan.answers[0]], [paints, true, 'recepce'], 'nothing flickers'); no.state.project.lookup = { private: false }; assert.equal(said(no), false, 'known by now: the page has its own sentence');
    };
    await check(PL); for (const [a, b] of [["state.login && !state.sessionOver ? ''", "false ? ''"], ['if (known === false &&', 'if (false &&'], ['{ blind: was.blind }', '{}'], ['s.blind && !knows(state)', 's.blind']]) await assert.rejects(check(mutant('plan', a, b)), assert.AssertionError, a);
  });
  test('T140: a no beside a promised file is said with the way to look again, the file keeps the one main button, and the written answer comes back', async () => {
    const check = async (finish) => {
      const render = renderWith({ finish });
      for (const e of [err(409, 'app-not-installed'), err(404)]) for (const byHand of [undefined, true]) {
        const g = glue([WAITS(), e, err(502), WAITS()]); g.state.hasFile = true; await g.p.look(); g.type('plan-answer-0', 'recepce'); assert.ok(show(g.state, 'en', render).includes('plan-yes')); await g.p.look(byHand);
        for (const l of LANGS) { const out = show(g.state, l, render); assert.ok(out.includes(R.esc(cat[l]['add.gone'])), l); assert.equal(count(out, 'data-action="plan-look"'), 1, l); assert.equal(count(out, 'class="btn main'), 1, l); assert.match(out, /class="btn main" data-action="add-file"/); }
        await g.p.look(true); assert.ok(show(g.state, 'en', render).includes(cat.en['building.plan.failed'])); await g.p.look(true); const back = show(g.state, 'en', render); assert.ok(back.includes('value="recepce"') && back.includes('plan-yes') && !back.includes(cat.en['add.gone']));
      }
      const quiet = page({}, { hasFile: true }), other = page({ at: 'off', said: 'gone', ref: 'jiny' }, { hasFile: true }); for (const s of [quiet, other]) assert.ok(!show(s, 'en', render).includes('plan-look'), 'nothing was refused here: the page is about the file');
    };
    await check(wiz('finish')); for (const [a, b] of [["(told ? PL.card(state, o) : '')", "''"], ["(told ? PL.card(state, o) : '')", 'PL.card(state, o)'], [' && state.plan.ref === M.refOf(state, state.project.name)', '']]) await assert.rejects(check(mutant('finish', a, b)), assert.AssertionError, a);
  });
  test('T147: a visit whose press failed says so, under the sentence that the project was not found; that one is never there twice', async () => {
    const check = async (from) => { const render = renderWith({ finish: mutant('finish', "'use strict';", "'use strict';", { plan: from }) }), g = glue([err(404), err(502)], { from }); g.state.visit = true; await g.p.look('auto');
      for (const l of LANGS) { const out = show(g.state, l, render); assert.equal(count(out, R.esc(cat[l]['add.gone'])), 1, l); assert.ok(!out.includes(R.esc(cat[l]['building.plan.failed'])), l); }
      await g.p.look(true); for (const l of LANGS) { const out = show(g.state, l, render); assert.equal(count(out, R.esc(cat[l]['add.gone'])), 1, l); assert.ok(out.includes(R.esc(cat[l]['building.plan.failed'])), l); assert.equal(count(out, 'class="btn main'), 1, l); } };
    await check(PL); for (const b of ["(s.at === 'off' ? '' : said)", 'said']) await assert.rejects(check(mutant('plan', "(s.at === 'off' && s.said === 'gone' ? '' : said)", b)), assert.AssertionError, b);
  });
  test('T147: a promised file and a sign-in that ended by itself: said, with the way to sign in; the file keeps the main button', async () => {
    const check = async (finish) => { const render = renderWith({ finish }), g = glue([{ state: 'none' }, err(401)]); g.state.hasFile = true; await g.p.look(); assert.ok(!show(g.state, 'en', render).includes('plan-look')); await g.p.look(); assert.equal(g.state.plan.said, 'signin');
      for (const l of LANGS) { const out = show(g.state, l, render); assert.ok(out.includes(R.esc(cat[l]['notoken.copilot.signin'])), l); assert.equal(count(out, 'class="btn main'), 1, l); assert.match(out, /class="btn main" data-action="add-file"/); }
      await g.p.look(true); assert.equal(g.seen.logins, 1); };
    await check(wiz('finish')); await assert.rejects(check(mutant('finish', ' || !!state.plan.said', '')), assert.AssertionError);
  });
  test('T147: the project answers that the plan is not there: said, also beside a promised file, and what was written waits for the same plan', async () => {
    const check = async (from) => {
      const render = renderWith({ finish: mutant('finish', "'use strict';", "'use strict';", { plan: from }) });
      for (const at of ['none', 'unsure']) for (const hasFile of [true, false]) for (const byHand of [true, undefined]) {
        const g = glue([WAITS(), err(404), { state: at }, { state: at }, WAITS()], { from }); g.state.hasFile = hasFile; await g.p.look(); g.type('plan-answer-0', 'recepce'); await g.p.look(); assert.equal(g.state.plan.at, 'off');
        await g.p.look(byHand); await g.p.look(); assert.deepEqual([g.state.plan.at, g.state.plan.said], [at, at]); for (const l of LANGS) { const out = show(g.state, l, render); assert.ok(out.includes(R.esc(cat[l][`building.plan.${at}`])), `${l} ${at}`); assert.ok(!out.includes('plan-yes')); assert.equal(count(out, 'class="btn main'), hasFile ? 1 : 0, l); }
        await g.p.look(); assert.deepEqual([g.state.plan.at, g.state.plan.said, g.state.plan.answers[0]], ['waiting', '', 'recepce']);
      }
      const out = glue([WAITS(), { state: 'none' }], { from }); await out.p.look(); out.type('plan-answer-0', 'recepce'); await out.p.look(); out.now.signed = false; await out.p.look(true); assert.deepEqual([out.seen.logins, out.state.plan.at, out.state.plan.answers[0]], [0, 'waiting', 'recepce'], 'shown once more before the sign-in loads the page anew');
      const empty = glue([WAITS(), { state: 'none' }], { from }); await empty.p.look(); await empty.p.look(); assert.deepEqual([empty.state.plan.at, empty.state.plan.said, empty.state.plan.plan], ['none', '', null], 'nothing written, nothing kept');
    };
    await check(PL); for (const [a, b] of [['lost ? was.plan : p', 'p'], [' || (p && was.said === was.at) ?', ' ?'], ['lost ? was.number : number', 'number'], ['said: lost ? at :', 'said:'], ["['off', 'none', 'unsure'].indexOf(s.at) < 0", "s.at !== 'off'"], ['!!was.plan && written(was) &&', '!!was.plan &&']]) await assert.rejects(check(mutant('plan', a, b)), assert.AssertionError, a);
  });
  test('T148: a look in the background cannot tell while an answer is being written: the button stays, and a press brings the plan back with the words', async () => {
    const check = async (from) => {
      const render = renderWith({ finish: mutant('finish', "'use strict';", "'use strict';", { plan: from }) }), UNSURE = { state: 'unsure', url: 'https://github.com/jana/sklad/issues' };
      for (const hasFile of [true, false]) for (const [id, word] of [['plan-answer-0', 'recepce'], ['plan-note', 'jinak']]) {
        const g = glue([WAITS(), UNSURE, UNSURE, WAITS()], { from }), html = (l = 'en') => show(g.state, l, render); g.state.hasFile = hasFile; await g.p.look(); g.type(id, word); await g.p.look(); assert.equal(g.state.plan.at, 'unsure');
        for (const l of LANGS) { assert.match(html(l), /data-action="plan-look">/, l); assert.ok(html(l).includes(R.esc(cat[l]['building.plan.unsure'])) && html(l).includes(`href="${UNSURE.url}"`), l); }
        await g.p.look(true); assert.match(html(), /data-action="plan-look">/, 'and after a press that could not tell either'); await g.p.look(true); assert.ok(html().includes('plan-yes') && html().includes(word)); assert.deepEqual(g.seen.sent, [], 'nothing leaves without a "yes"');
      }
    };
    await check(PL); await assert.rejects(check(mutant('plan', "(written(s) ? button(o, 'btn', 'plan-look', 'look', s.busy) : '')", "''")), assert.AssertionError);
  });
  test('T148: beside a promised file the card stays on the page while the project is being asked', async () => {
    const check = async (finish) => {
      const render = renderWith({ finish });
      for (const first of [err(502), err(404), { state: 'none' }]) {
        let answer; const g = glue([{ state: 'none' }, first, () => new Promise((ok) => { answer = ok; })]); g.state.hasFile = true; await g.p.look(); await g.p.look(true); assert.match(show(g.state, 'en', render), /data-action="plan-look">/);
        const press = g.p.look(true); assert.equal(g.state.plan.busy, true); for (const l of LANGS) { const out = show(g.state, l, render); assert.match(out, /data-action="plan-look" disabled>/, l); assert.equal(count(out, 'class="btn main'), 1, l); }
        await null; answer({ state: 'none' }); await press; assert.match(show(g.state, 'en', render), /data-action="plan-look">/); assert.deepEqual(g.seen.sent, []);
      }
    };
    await check(wiz('finish')); await assert.rejects(check(mutant('finish', ' || state.plan.busy', '')), assert.AssertionError);
  });
  test('T140: a look that works ends the sentence about the trouble before it, and only that one', async () => {
    const check = async (from) => {
      for (const [e, said] of [[err(404), 'gone'], [err(502), 'failed']]) {
        const g = glue([WAITS()], { from }); await g.p.look(); g.type('plan-answer-0', 'recepce'); g.now.send = async () => { throw e; }; await g.p.send(true); assert.equal(g.state.plan.said, said);
        await g.p.look(); assert.deepEqual([g.state.plan.at, g.state.plan.said, g.state.plan.answers[0]], ['waiting', '', 'recepce']);
      }
      const other = read({ ...DRAFT, questions: [] }), c = glue([WAITS(), WAITS(other)], { from }); await c.p.look(); c.now.send = async () => { throw err(409, 'plan-changed'); }; await c.p.send(true); await c.p.look(); assert.equal(c.state.plan.said, 'changed', 'this one still holds');
    };
    await check(PL); for (const [a, b] of [["was.said === 'gone' || was.said", 'was.said'], [" || was.said === 'failed' ||", " ||"], ["kept = was.said === 'gone' || was.said === 'failed' || (p && was.said === was.at) ? '' : was.said", "kept = ''"]]) await assert.rejects(check(mutant('plan', a, b)), assert.AssertionError, a);
  });
  test('T140: a plan that is answered on GitHub keeps the link there beside the new sign-in', async () => {
    const check = async (from) => {
      const render = renderWith({ finish: mutant('finish', "'use strict';", "'use strict';", { plan: from }) });
      for (const visit of [false, true]) {
        const g = glue([{ ...WAITS(), plan: { ...read(), answers: false } }, err(401)], { from }); g.state.visit = visit; await g.p.look(); assert.equal(count(show(g.state, 'en', render), `href="${URL5}"`), 1); await g.p.look(); assert.equal(g.state.plan.said, 'signin');
        for (const l of LANGS) { const out = show(g.state, l, render); assert.equal(count(out, `href="${URL5}"`), 1, l); assert.ok(out.includes(R.esc(cat[l]['building.plan.open'])) && out.includes(`class="btn main" data-action="plan-look">${R.esc(cat[l]['project.expired.button'])}<`), l); assert.equal(count(out, 'class="btn main'), 1, l); }
      }
    };
    await check(PL); for (const [a, b] of [["(p.answers ? '' : o.link(url,", "(p.answers || out ? '' : o.link(url,"], ["o.link(url, out ? 'btn' : 'btn main', o.tr('building.plan.open'))) + '</div>'\n", "o.link(url, 'btn main', o.tr('building.plan.open'))) + '</div>'\n"]]) await assert.rejects(check(mutant('plan', a, b)), assert.AssertionError, a);
  });
  test('mutations: each of these safeguards is needed', async () => {
    const twice = mutant('plan', "if (s.ref !== ref || s.busy || s.at !== 'waiting'", "if (s.at !== 'waiting'"), g = glue([WAITS()], { from: twice }); await g.p.look(); await Promise.all([g.p.send(true), g.p.send(true)]); assert.equal(g.seen.sent.length, 2);
    const raw = mutant('plan', "function (x) { return '<li>' + o.esc(x) + '</li>'; }", "function (x) { return '<li>' + x + '</li>'; }"); assert.ok(raw.card(page(waiting({ answers: false })), { esc: R.esc, tr: (k) => k, link: () => '' }).includes('<b>místnost</b>'));
  });
});
