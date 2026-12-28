// T102b: the plan of the app on the last page of the wizard (wizard/js/plan.js, finish.js): what the person sees, what is sent, and what a repaint or a late answer may not do.
import { afterEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { renderQuestion } from '#core/connections/format.mjs';
import { json, mutant, wiz } from './helpers.mjs';

const M = wiz('model'), R = wiz('render'), PL = wiz('plan'), { readQuestion } = wiz('plan-text'), LANGS = wiz('langs').LANGS;
const cat = Object.fromEntries(LANGS.map((l) => [l, json(`locales/${l}/wizard.json`)])), cfg = { ...json('wizard/config.json'), backendUrl: 'https://worker.example.test', loginUrl: '/api/login' };
const DRAFT = { plan: { does: ['Každý si zarezervuje místnost.'], who: 'Šest lidí.', data: 'Jméno a čas.', undo: 'Týden zpátky.', check: 'Test souběhu.', steps: ['Seznam'], not: ['Platby'] }, links: [{ from: 'Místnosti', to: 'Rezervace', why: 'Číslo.' }], questions: [{ text: 'Kdo smí rušit?', example: 'jen vedoucí' }, { text: 'Jak dlouho dopředu?', example: 'měsíc' }] };
const URL5 = 'https://github.com/jana/sklad/issues/5#issuecomment-1', read = (draft = DRAFT) => readQuestion(renderQuestion(draft, { files: 2, lang: 'cs' })), WAITS = (plan = read()) => ({ state: 'waiting', number: 5, url: URL5, plan });
const page = (plan = {}, more = {}) => { const s = { ...M.initialState('en'), screen: 'building', login: 'jana', handover: true, ai: { choice: 'claude', window: 'always' }, ...more }; Object.assign(s.project, { name: 'sklad', finished: 'sklad', lookup: { exists: true, private: true } }); s.progress = { steps: ['install', 'ai'].map((id) => ({ id, state: 'done' })), pulpitUrl: '' }; s.plan = { ...PL.fresh('sklad'), ...plan }; return s; };
const show = (s, lang = 'en', render = R) => render.render({ ...s, lang }, cat[lang], cfg), waiting = (over = {}) => ({ at: 'waiting', number: 5, url: URL5, plan: { ...read(), does: ['Každý si zarezervuje <b>místnost</b>.'], areas: [{ name: '<i>Kdo', text: '<i>Šest lidí.' }, ...read().areas.slice(1)], rest: ['Jména jdou <i>jinam'], links: [{ from: '<i>Místnosti', to: 'Rezervace', why: '<i>Číslo.' }], questions: [{ text: '<i>Kdo smí rušit?', example: '<i>jen vedoucí' }, read().questions[1]], ...over } });
const count = (html, part) => html.split(part).length - 1;

describe('the last page', () => {
  test('nothing is ready yet: the page says as always what comes, with a quiet button to look', () => {
    for (const l of LANGS) { const out = show(page(), l); assert.ok(out.includes(R.esc(cat[l]['building.done.title'])) && out.includes(R.esc(cat[l]['building.plan.look']))); assert.equal(count(out, 'class="primary'), 0); }
    for (const s of [page({ at: 'off' }), page({}, { handover: false })]) assert.ok(!show(s).includes('plan-look')); assert.ok(!show(page({}, { ai: { choice: 'copilot', window: 'always' } })).includes('plan-look')); assert.ok(show(page({ said: 'none' })).includes(cat.en['building.plan.none']));
  });
  test('T125: no link for the colleagues is promised for a private project of the web: free GitHub gives it no address; a public one and a tool keep their sentence', () => {
    const kind = (k, isPrivate) => { const s = page({ at: 'off' }); s.build = { ...s.build, kind: k }; s.project.lookup = { exists: true, private: isPrivate }; const out = show(s); return [out.includes(R.esc(cat.en['building.done.4.text'])), out.includes(`<p>${R.esc(cat.en['building.pages.private'])}</p>`)]; };
    assert.deepEqual([kind('web', true)[0], kind('web', false)[0], kind('tool', true)[0]], [false, true, true]); assert.equal(kind('web', true)[1], true);
  });
  test('a plan waits: it is what the page is about, whole, with one main button; every value is escaped', () => {
    for (const l of LANGS) {
      const out = show(page(waiting()), l); assert.ok(out.includes(R.esc(cat[l]['building.plan.title'])) && !out.includes(R.esc(cat[l]['building.done.title'])), l); assert.equal(count(out, 'class="primary'), 1, l); assert.match(out, /class="primary" data-action="plan-yes"/);
      for (const text of ['zarezervuje &lt;b&gt;místnost&lt;/b&gt;', '&lt;i&gt;Kdo', '&lt;i&gt;Šest lidí.', 'Jméno a čas.', 'Týden zpátky.', 'Test souběhu.', 'Seznam', 'Platby', '&lt;i&gt;Místnosti → Rezervace', '&lt;i&gt;Číslo.', '&lt;i&gt;Kdo smí rušit?', '&lt;i&gt;jen vedoucí', 'Jména jdou &lt;i&gt;jinam']) assert.ok(out.includes(text), `${l}: ${text}`);
      assert.ok(!out.includes('<i>'), l); assert.doesNotMatch(out, />building\.plan\.[a-z]+</);
    }
    const out = show(page({ ...waiting(), answers: ['re"cepce'], note: '</textarea><i>', noteOpen: true, folds: [false, true] })); assert.ok(out.includes('value="re&quot;cepce"') && out.includes('&lt;/textarea&gt;&lt;i&gt;') && out.includes('id="plan-no" open') && out.includes('id="plan-fold-1" open') && out.includes('id="plan-fold-0">'));
    assert.equal(count(show(page({ ...waiting(), busy: true })), ' disabled'), 2);
  });
  test('what we cannot answer here leads to GitHub: a question in words, an older project, a strange shape', () => {
    for (const s of [page({ at: 'question', url: URL5 }), page(waiting({ answers: false })), page({ at: 'waiting', url: URL5, plan: null })]) { const out = show(s); assert.ok(out.includes(`href="${URL5}"`) && out.includes(cat.en['building.plan.open'])); assert.ok(!out.includes('plan-yes') && !out.includes('data-plan-answer')); assert.equal(count(out, 'class="primary'), 1); }
    const evil = show(page({ at: 'question', url: 'javascript:alert(1)' })); assert.ok(!evil.includes('javascript:') && evil.includes('https://github.com/jana/sklad/issues'));
    for (const bad of [null, {}, { ...read(), does: 'x' }, { ...read(), folds: [{ title: 'a' }] }, { ...read(), questions: [{ text: 1, example: '' }] }, { ...read(), print: 'x' }]) assert.equal(PL.valid(bad), false); assert.ok(PL.valid(read()));
  });
  test('answered, and being built: the page says so and asks nothing more; the plan of another project is not shown', () => {
    const sent = show(page({ at: 'answered' })), done = show(page({ at: 'done' })); assert.ok(sent.includes(cat.en['building.plan.sent']) && sent.includes('plan-look') && !sent.includes('plan-yes'), 'a corrected plan may come'); assert.ok(done.includes(cat.en['building.plan.done']) && count(done, `<b>${cat.en['building.state.done']}</b>`) === 2);
    const other = page(waiting()); other.plan.ref = 'jiny'; assert.ok(show(other).includes('plan-look') && !show(other).includes('plan-yes'));
  });
});

const running = [];
afterEach(() => { for (const p of running.splice(0)) p.stop(); });
/** The glue with a fake server; `answers` = what it says, one after another (the last one stays). */
function glue(answers, { signed = true, from = PL, everyMs = 1e6 } = {}) {
  const seen = { paints: 0, asked: 0, sent: [], logins: 0, on: {} }, state = page(), now = { signed, ref: 'sklad', send: async () => ({ url: '' }), visible: true };
  const next = async () => { seen.asked += 1; const a = answers.length > 1 ? answers.shift() : answers[0]; if (a instanceof Error) throw a; return typeof a === 'function' ? a() : a; };
  const p = from.create({ state, api: () => ({ plan: next, answerPlan: async (ref, body) => { seen.sent.push([ref, body]); return now.send(); } }), ref: () => now.ref, paint: () => { seen.paints += 1; }, signedIn: () => now.signed, signedOut: () => { now.signed = false; }, login: () => { seen.logins += 1; }, visible: () => now.visible, everyMs });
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
  test('"something different" needs the sentence', async () => {
    globalThis.document = { getElementById: () => null }; const g = glue([WAITS()]); await g.p.look(); await g.p.send(false); assert.equal(g.seen.sent.length, 0); delete globalThis.document;
    g.type('plan-note', 'Uvidí to i sklad.'); await g.p.send(false); assert.deepEqual([g.seen.sent[0][1].agree, g.seen.sent[0][1].note], [false, 'Uvidí to i sklad.']);
  });
  test('the same plan again repaints nothing and keeps what is written; another one starts empty', async () => {
    const other = read({ ...DRAFT, questions: [] }), g = glue([WAITS(), WAITS(), WAITS(other)]); await g.p.look(); g.type('plan-answer-0', 'recepce'); const { paints } = g.seen; await g.p.look(); assert.equal(g.seen.paints, paints); assert.equal(g.state.plan.answers[0], 'recepce');
    await g.p.look(); assert.deepEqual([g.state.plan.answers, g.state.plan.plan.print], [[], other.print]);
  });
  test('the plan changed meanwhile: nothing is agreed, the new one is shown and said', async () => {
    const other = read({ ...DRAFT, questions: [] }), g = glue([WAITS(), WAITS(other)]); await g.p.look(); g.now.send = async () => { throw err(409, 'plan-changed'); }; await g.p.send(true); assert.deepEqual([g.state.plan.at, g.state.plan.said, g.state.plan.plan.print, g.state.plan.busy], ['waiting', 'changed', other.print, false]);
  });
  test('after an answer the page goes on looking and shows the corrected plan; once the tasks are made it stops', async () => {
    const other = read({ ...DRAFT, questions: [] }), g = glue([WAITS(), { state: 'answered', number: 5 }, WAITS(other), { state: 'done', number: 5 }], { everyMs: 5 }), until = async (at) => { for (let i = 0; i < 200 && g.state.plan.at !== at; i += 1) await new Promise((r) => { setTimeout(r, 2); }); assert.equal(g.state.plan.at, at); };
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
    const g = glue([WAITS()], { everyMs: 1 }); g.now.visible = false; await g.p.look(); await new Promise((r) => { setTimeout(r, 90 * 6); }); g.now.visible = true; await new Promise((r) => { setTimeout(r, 40); }); assert.equal(g.seen.asked, 1);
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
  test('mutations: each of these safeguards is needed', async () => {
    const twice = mutant('plan', "if (s.ref !== ref || s.busy || s.at !== 'waiting'", "if (s.at !== 'waiting'"), g = glue([WAITS()], { from: twice }); await g.p.look(); await Promise.all([g.p.send(true), g.p.send(true)]); assert.equal(g.seen.sent.length, 2);
    const raw = mutant('plan', "function (x) { return '<li>' + o.esc(x) + '</li>'; }", "function (x) { return '<li>' + x + '</li>'; }"); assert.ok(raw.card(page(waiting()), { esc: R.esc, tr: (k) => k, link: () => '' }).includes('<b>místnost</b>'));
  });
});
