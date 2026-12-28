// T125 (#1276): the page side of the project made after one click (wizard/js/make.js) without a browser; the walk is in three-steps-browser.test.mjs, the server in worker-make.test.mjs.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { json, wiz } from './helpers.mjs';

const M = wiz('model'), MK = wiz('make'), R = wiz('render'), D = wiz('draft');
const NONE = { exists: false, installUrl: 'https://x.example/api/install?target=1' };
const at = (project = {}, o = {}) => { const s = { ...M.initialState('en'), screen: 'project', solo: true, login: 'jana', ...o }; s.build = { ...s.build, description: 'Shop' }; s.project = { ...s.project, name: 'shop', ...project }; return s; };
const html = (s, lang = 'en') => R.render(s, json(`locales/${lang}/wizard.json`), { ...json('wizard/config.json'), loginUrl: '/api/login', startUrl: '/api/install' });

describe('what the second step shows', () => {
  test('one state after another; the old way stays for a company, for who came back, and after GitHub said no', () => {
    const now = { ...NONE, make: 'now' }, cases = {
      sign: [at({}, { login: null })], wait: [at()], now: [at({ lookup: now })], first: [at({ lookup: { ...NONE, make: 'install' } })], allow: [at({ lookup: { ...NONE, make: 'allow', installationId: 7 } })],
      busy: [at({ making: true }), at({ lookup: now, ask: Date.now() }), at({ ask: Date.now(), waiting: true }), at({ lookup: now, born: 'shop' }), at({ lookup: { exists: true, appInstalled: false }, born: 'shop' })], stopped: [at({ expired: true }), at({ failures: 3 })],
      '': [at({ lookup: now }, { solo: false }), at({ lookup: now }, { returning: true }), at({ lookup: now, byHand: true }), at({ lookup: NONE }), at({ lookup: { ...NONE, make: 'allow' } }), at({ lookup: { exists: true, appInstalled: true, scope: 'all' }, born: 'shop' }),
        at({ started: 'shop' }, { login: null }), at({ lookup: now, born: 'shop' }, { unseen: MK.UNSEEN_LIMIT + 1 })],
    };
    for (const [view, states] of Object.entries(cases)) states.forEach((s, i) => assert.equal(MK.view(s), view, `${view} ${i}`));
  });
  test('it is made only after a click, once, and only when the answer says so', () => {
    const now = { ...NONE, make: 'now' };
    assert.equal(MK.due(at({ ask: Date.now(), lookup: now })), true);
    for (const [p, o] of [[{ lookup: now }], [{ ask: Date.now(), waiting: true }], [{ ask: Date.now(), lookup: { ...NONE, make: 'install' } }], [{ ask: Date.now(), lookup: { exists: true } }], [{ ask: Date.now(), lookup: now, making: true }], [{ ask: Date.now(), lookup: now, born: 'shop' }], [{ ask: Date.now(), lookup: now, byHand: true }], [{ ask: Date.now(), lookup: now, name: '' }], [{ ask: Date.now(), lookup: now }, { solo: false }], [{ ask: Date.now(), lookup: now }, { returning: true }], [{ waiting: true, lookup: now }]]) assert.equal(MK.due(at(p, o)), false, JSON.stringify([p, o]));
  });
  test('made by our server but our app does not see it for long: the way in by hand comes first', () => {
    const out = html(at({ born: 'shop', waiting: true, lookup: { ...NONE, make: 'now' } }, { unseen: MK.UNSEEN_LIMIT + 1 }));
    assert.match(out, /primary btn[^>]*data-action="open-install"/); assert.doesNotMatch(out, /open-create|make-project/);
  });
  test('the made project was deleted: after a while the page offers to make it again, and that is a new click', () => {
    const s = at({ born: 'shop', made: 'shop', waiting: true, lookup: { ...NONE, make: 'now' } }, { unseen: MK.UNSEEN_LIMIT }); assert.doesNotMatch(html(s), /make-again/);
    s.unseen += 1; assert.match(html(s), /data-action="make-again"/); assert.equal(MK.lost({ ...s, project: { ...s.project, lookup: { exists: true, appInstalled: false } } }), false, 'GitHub shows it: only our app is missing');
    MK.again(s); assert.deepEqual([s.project.born, s.project.made, s.unseen, MK.due(s), MK.lost(s)], ['', '', 0, true, false]);
  });
  test('whoever does not want to give the new right creates the project by hand', () => {
    const s = at({ lookup: { ...NONE, make: 'allow', installationId: 7 } }); assert.match(html(s), /data-action="make-by-hand"/);
    MK.ask(s); MK.byHand(s); assert.deepEqual([MK.view(s), s.project.ask, s.project.byHand], ['', 0, true]); assert.match(html(s), /open-create/);
  });
  test('the sentences are there in every language, each its own; the button for the first visit stays on our server', () => {
    const seen = new Set();
    for (const lang of M.LANGS) {
      const d = json(`locales/${lang}/wizard.json`), has = (s, ...keys) => keys.forEach((k) => assert.ok(html({ ...s, lang }, lang).includes(R.esc(d[k])), `${lang}: ${k}`));
      has(at({}, { login: null }), 'project.make.button', 'project.make.once', 'project.make.have', 'project.account');
      has(at({ lookup: { ...NONE, make: 'install' } }), 'project.make.button', 'project.make.once'); has(at({ lookup: { ...NONE, make: 'allow', installationId: 7 } }), 'project.make.confirm', 'project.make.allow', 'project.make.self'); has(at({ making: true }), 'project.make.busy');
      has(at({ byHand: true }, { problem: 'project.make.refused' }), 'project.make.refused', 'project.step1.button'); seen.add(d['project.make.once']);
    }
    assert.equal(seen.size, M.LANGS.length);
    assert.match(html(at({}, { login: null })), /class="primary btn" href="\/api\/install" data-action="make-project"/); assert.match(html(at({}, { login: null, known: true })), /class="primary btn" href="\/api\/login" data-action="make-project"/);
  });
});

describe('the click', () => {
  const run = async (answer, project = {}) => {
    const s = at({ lookup: { ...NONE, make: 'now' }, ...project }), log = []; MK.ask(s);
    const o = { api: { makeProject: (n) => { log.push(`make ${n}`); return answer(); } }, save: () => log.push('save'), paint: () => log.push('paint'), look: () => log.push('look'), unstart: D.unstart };
    const first = MK.make(s, o); assert.equal(s.project.making, true); await MK.make(s, o); await first; return { s, p: s.project, log };
  };
  const no = (status, code) => () => Promise.reject(Object.assign(new Error('x'), { status, code }));
  test('made: the name of the server holds, the page asks about it and goes on by itself; a double click asks once', async () => {
    const { p, log } = await run(async () => ({ repo: 'shop-2' }));
    assert.deepEqual([p.name, p.born, p.made, p.ask, p.waiting, p.making], ['shop-2', 'shop-2', 'shop-2', 0, true, false]);
    assert.deepEqual(log, ['save', 'paint', 'make shop', 'save', 'look']);
  });
  test('GitHub says no: the old way; too many tries or an outage: the button again; no answer at all stays in the draft, so the page loaded again goes on', async () => {
    const refused = await run(no(409, 'make-refused')); assert.deepEqual([refused.p.byHand, refused.p.ask, refused.s.problem, refused.log.at(-1)], [true, 0, 'project.make.refused', 'look']);
    const names = await run(no(409, 'make-names')); assert.deepEqual([names.p.byHand, names.s.problem, names.log.at(-1)], [true, 'project.name.taken', 'look'], 'every number of the name is used: said, GitHub has not refused anything');
    const changed = await run(no(409, 'make-changed')); assert.deepEqual([changed.p.byHand, changed.p.ask, changed.p.lookup, changed.s.problem, changed.log.at(-1)], [false, 0, null, null, 'look'], 'the right was taken back: asked again');
    for (const [status, problem] of [[429, 'err.busy'], [502, 'err.network']]) { const r = await run(no(status, 'x')); assert.deepEqual([r.p.byHand, r.p.ask, r.s.problem, r.log.slice(-2)], [false, 0, problem, ['save', 'paint']]); }
    const lost = await run(no()); assert.deepEqual([lost.p.ask, lost.s.problem, lost.log.slice(-2)], [0, 'err.network', ['make shop', 'paint']]);
    const over = await run(no(401, 'unauthorized')); assert.deepEqual([over.p.expired, over.p.ask, over.p.askBy, over.p.waiting, over.log.at(-2)], [true, 0, '', false, 'save'], 'somebody else may sign in now: a new click');
  });
  test('a started project that is gone is made anew, without anything of the old one', async () => {
    const { p } = await run(async () => ({ repo: 'shop' }), { started: 'shop', startedAi: 'claude', startSent: 'shop' }); assert.deepEqual([p.started, p.startedAi, p.startSent, p.born], ['', '', '', 'shop']);
  });
  test('the first request of the click is still at work: asked again, not given up', async () => {
    let n = 0; const s = at({ lookup: { ...NONE, make: 'now' } }); MK.ask(s);
    await MK.make(s, { ms: 1, api: { makeProject: async () => { n += 1; if (n < 3) throw Object.assign(new Error('x'), { status: 409, code: 'make-busy' }); return { repo: 'shop' }; } }, save() {}, paint() {}, look() {}, unstart: D.unstart });
    assert.deepEqual([n, s.project.born], [3, 'shop']);
  });
  const box = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) }; };
  test('a click holds for a while, for the account it was made with, and not after a no, a plain sign-in or a step away', () => {
    const now = { ...NONE, make: 'now' }, due = (p, o) => MK.due(at({ lookup: now, waiting: true, ...p }, o));
    assert.deepEqual([due({ ask: Date.now() - MK.ASK_MS + 5000 }), due({ ask: Date.now() - MK.ASK_MS }), due({ ask: Date.now() + 60_000 }), due({ ask: true })], [true, false, false, false]);
    assert.deepEqual([due({ ask: Date.now(), askBy: 'Jana' }), due({ ask: Date.now(), askBy: 'petr' }), due({ ask: Date.now(), askBy: '' })], [true, false, true]);
    const s = at({ lookup: now }); MK.ask(s); assert.deepEqual([MK.due(s), s.project.askBy, s.project.waiting], [true, 'jana', true]);
    MK.forget(s); assert.deepEqual([MK.due(s), MK.view(s), s.project.waiting], [false, 'now', false], 'the button is there again');
    const over = at({ lookup: now }); MK.ask(over); over.project.expired = true; MK.forget(over); assert.equal(over.project.ask, 0, 'also after a sign-in that ended in the middle');
    const first = at({ lookup: now }, { login: null }); MK.ask(first); first.login = 'jana'; MK.bind(first); assert.deepEqual([first.project.askBy, MK.due(first)], ['jana', true]);
    first.login = 'petr'; MK.bind(first); assert.deepEqual([first.project.askBy, MK.due(first)], ['jana', false], 'the click belongs to the first account that signed in after it');
  });
  test('the shared storage of the browser never holds a click: a new tab days later, or somebody else, makes nothing', () => {
    const shared = box(), tab = { sessionStorage: box(), localStorage: shared, location: { hash: '' } }, s = at({ lookup: { ...NONE, make: 'now' } }, { login: null }); MK.ask(s); D.save(tab, s, Date.now());
    const open = (win, login) => { const t = M.initialState('en'); D.apply(t, D.read(win, Date.now())); t.login = login; t.project.lookup = { ...NONE, make: 'now' }; return t; };
    assert.equal(MK.due(open(tab, 'jana')), true, 'this tab, back from GitHub');
    const later = open({ sessionStorage: box(), localStorage: shared, location: { hash: '' } }, 'petr');
    assert.deepEqual([later.project.name, later.project.ask, later.project.waiting, MK.due(later), MK.view(later)], ['shop', 0, false, false, 'now'], 'the idea is there, the click is not');
  });
  test('the click, the made project and the no of GitHub survive a reload; a draft of an older wizard has no click in it and goes the old way', () => {
    const win = { sessionStorage: box(), localStorage: box(), location: { hash: '' } }, click = Date.now(), s = at({ ask: click, waiting: true, born: 'shop', byHand: true }); D.save(win, s, 1000);
    const back = M.initialState('en'); D.apply(back, D.read(win, 1001)); assert.deepEqual([back.project.ask, back.project.born, back.project.byHand], [click, 'shop', true]);
    D.unstart(back); assert.deepEqual([back.project.ask, back.project.born, back.project.byHand], [0, '', false]);
    const old = M.initialState('en'); D.apply(old, { screen: 'project', projectName: 'shop', waiting: true, solo: true, build: { description: 'Shop' } }); assert.deepEqual([old.project.ask, old.project.waiting, old.project.byHand], [0, true, true], 'that person has made the project on GitHub already');
  });
});

test('the copy of the template takes GitHub a while: the same start is asked for again, any other error is said at once', async () => {
  const early = Object.assign(new Error('x'), { code: 'template-not-ready' }); let n = 0;
  assert.equal(await MK.whenReady(async () => { n += 1; if (n < 3) throw early; return 'started'; }, 1), 'started'); assert.equal(n, 3);
  n = 0; await assert.rejects(MK.whenReady(async () => { n += 1; throw early; }, 1), early); assert.equal(n, MK.READY_TRIES);
  n = 0; await assert.rejects(MK.whenReady(async () => { n += 1; throw new Error('other'); }, 1), /other/); assert.equal(n, 1);
});
