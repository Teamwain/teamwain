// T157 (#1357): the plan shows up on the last page by itself (wizard/js/plan.js, api.js): what the page says while it looks and after the hour, when it looks, and when it signs out.
import { afterEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { json, mutant, renderWith, wiz } from './helpers.mjs';

const M = wiz('model'), R = wiz('render'), PL = wiz('plan'), A = wiz('api'), LANGS = wiz('langs').LANGS;
const cat = Object.fromEntries(LANGS.map((l) => [l, json(`locales/${l}/wizard.json`)])), cfg = { ...json('wizard/config.json'), backendUrl: 'https://worker.example.test', loginUrl: '/api/login' };
const page = (plan = {}, more = {}) => { const s = { ...M.initialState('en'), screen: 'building', login: 'jana', handover: true, ai: { choice: 'claude', window: 'always' }, ...more }; Object.assign(s.project, { name: 'sklad', finished: 'sklad', lookup: { exists: true, private: true } }); s.progress = { steps: ['install', 'ai'].map((id) => ({ id, state: 'done' })), pulpitUrl: '' }; s.plan = { ...PL.fresh('sklad'), ...plan }; return s; };
const err = (status, code = '') => Object.assign(new Error(code), { status, code }), tick = (ms = 5) => new Promise((ok) => { setTimeout(ok, ms); });
const using = (from) => renderWith({ finish: mutant('finish', "'use strict';", "'use strict';", { plan: from }) });

describe('what the page says', () => {
  const says = (render) => {
    for (const l of LANGS) {
      const has = (key, plan, more) => render.render({ ...page(plan, more), lang: l }, cat[l], cfg).includes(R.esc(cat[l][`building.plan.${key}`])), both = (plan, more) => [has('soon', plan, more), has('tap', plan, more)];
      assert.deepEqual(both({}), [true, false], `${l}: it is about to look`); assert.deepEqual(both({ at: 'none' }), [true, false], `${l}: not there yet, it looks again by itself`);
      assert.deepEqual(both({ at: 'none', said: 'signin' }, { sessionOver: true, hourOver: true }), [false, true], `${l}: the hour is over`); assert.deepEqual(both({}, { sessionOver: true }), [false, true], `${l}: signed out`);
      for (const plan of [{ at: 'off' }, { at: 'none', said: 'none' }, { at: 'answered' }]) assert.deepEqual(both(plan), [false, false], `${l}: ${JSON.stringify(plan)}`);
      assert.deepEqual(both({}, { visit: true }), [false, false], `${l}: a visit has its own words`);
    }
  };
  test('sixteen languages: "by itself" only while the page really looks, "press" only after the hour', () => says(R));
  for (const [from, to] of [["&& !state.visit ? 'building.plan.soon'", "&& !state.visit ? ''"], ["s.said === 'signin' && state.hourOver", 'false'], ["(!s.at || s.at === 'none') && !state.visit", 'true'], ["(!state.login || state.sessionOver) ? 'building.plan.tap'", "false ? 'building.plan.tap'"]]) test(`mutation: ${from}`, () => assert.throws(() => says(using(mutant('plan', from, to))), assert.AssertionError));
});

const running = [];
afterEach(() => { for (const p of running.splice(0)) p.stop(); });
/** The glue with a fake project; `answers` = what it says, one after another (the last one stays). */
function glue(answers, { from = PL, everyMs = 1e6, wakeMs = 1 } = {}) {
  const seen = { asked: 0, over: 0, wake: null }, state = page(), now = { visible: true, signed: true };
  const p = from.create({ state, api: () => ({ plan: async () => { seen.asked += 1; const a = answers.length > 1 ? answers.shift() : answers[0]; if (a instanceof Error) throw a; return a; } }), ref: () => 'sklad', paint: () => {}, signedIn: () => now.signed, signedOut: () => { now.signed = false; }, over: () => { seen.over += 1; }, login: () => assert.fail('nobody is sent to the sign-in by itself'), visible: () => now.visible, everyMs, wakeMs });
  running.push(p); p.attach({ addEventListener: () => {}, ownerDocument: { addEventListener: (type, fn) => { if (type === 'visibilitychange') seen.wake = fn; } } });
  return { p, state, seen, now };
}
describe('when it looks and when it signs out', () => {
  const back = async (from) => {
    const g = glue([{ state: 'none' }], { from }); g.seen.wake(); assert.equal(g.seen.asked, 0, 'nothing before the first look'); await g.p.look(); await tick();
    g.now.visible = false; g.seen.wake(); await tick(); assert.equal(g.seen.asked, 1, 'nobody sees the page'); g.now.visible = true; g.seen.wake(); await tick(); assert.equal(g.seen.asked, 2, 'back at the page: at once');
    const soon = glue([{ state: 'none' }], { from, wakeMs: 1e6 }); await soon.p.look(); soon.seen.wake(); await tick(); assert.equal(soon.seen.asked, 1, 'a moment after the last look: no');
    const out = glue([{ state: 'none' }], { from }); await out.p.look(); out.now.signed = false; await tick(); out.seen.wake(); await tick(); assert.equal(out.seen.asked, 1);
  };
  test('back at the page it looks at once, unless it has just looked; hidden or signed out it asks nothing', () => back(PL));
  for (const [from, to] of [['if (o.visible() && o.signedIn()', 'if (o.signedIn()'], ["['', 'off'].indexOf", "['off'].indexOf"], ['Date.now() - last >= (o.wakeMs || Math.min(o.everyMs || EVERY_MS, WAKE_MS))', 'true'], ["addEventListener('visibilitychange', wake)", "addEventListener('visibilitychange', stop)"]]) test(`mutation: ${from}`, () => assert.rejects(back(mutant('plan', from, to)), assert.AssertionError));

  const ends = async (from) => {
    for (const state of ['none', 'waiting', 'question', 'answered', 'unsure']) { const g = glue([{ state }], { from }); await g.p.look(); assert.equal(g.seen.over, 0, `${state}: something may still come`); }
    const steps = (at) => ({ state: 'done', steps: { at, list: [], why: '', change: '', url: '' } });
    for (const at of ['waiting', 'ready', 'late', 'review', 'stuck', 'unsure']) { const g = glue([steps(at)], { from }); await g.p.look(); assert.deepEqual([g.state.plan.steps.at, g.seen.over], [at, 0], `${at}: the person may be needed, or nobody has taken a step yet`); }
    for (const at of ['running', 'done']) { const g = glue([{ state: 'answered' }, steps(at)], { from }); await g.p.look(); await g.p.look(); assert.equal(g.seen.over, 1, at); }
  };
  test('signed out once the steps are being built and nothing is wanted from the person, not before', () => ends(PL));
  test('mutations: never, or too early', async () => { for (const [from, to] of [['&& o.over) o.over();', '&& false) o.over();'], ["if (at === 'done' && !moving(state) && (state.plan.steps.at === 'running' || ST.over(state.plan.steps)) && o.over)", "if (at === 'done' && o.over)"], ["(state.plan.steps.at === 'running' ||", "(['running', 'ready'].indexOf(state.plan.steps.at) >= 0 ||"]]) await assert.rejects(ends(mutant('plan', from, to)), assert.AssertionError, from); });
  test('the looks have run out: the page does not go on promising', async () => { const g = glue([{ state: 'none' }], { from: mutant('plan', 'MAX_LOOKS = 180', 'MAX_LOOKS = 2'), everyMs: 3 }); await g.p.look(); await tick(60); assert.deepEqual([g.seen.asked, g.state.plan.said], [3, 'none']); });
});

describe('the sign-in in the tab', () => {
  const area = () => { const m = new Map(); return { m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); } }; };
  /** A made-up server; `s.closing` = it only waits for the plan. */
  const client = (from, storage, s) => from.createApi({ base: 'https://w.example.test', storage, fetch: async (url, init) => {
    const { pathname } = new URL(url), say = (status, d) => new Response(d && JSON.stringify(d), { status }); s.asked.push(`${init.method} ${pathname}`);
    if (pathname === '/api/session') { s.closing = false; return say(200, { token: 'key' }); } if (pathname === '/api/logout') return say(s.down ? 502 : 204);
    if (s.over) return say(401, { error: 'unauthorized' }); if (pathname.endsWith('/progress')) { s.closing = true; return say(200, { steps: [], expiresIn: 3600 }); }
    return s.closing ? say(401, { error: 'session-closing' }) : say(200, { login: s.login, uid: 7 });
  } });
  const walk = async (from) => {
    const st = area(), s = { login: 'jana', asked: [] }, api = client(from, st, s); await api.exchangeCode('c'); await api.me(); assert.equal(api.closing(), false); assert.equal(st.m.size, 1, 'only the key'); await api.progress('sklad'); assert.equal(api.closing(), true);
    const again = client(from, st, s); assert.deepEqual([await again.me(), again.closing(), again.hasSession()], [{ login: 'jana', uid: 7 }, true, true], 'loaded again: still signed in, without asking the server who');
    await assert.rejects(again.lookup('sklad'), { status: 401, code: 'session-closing' }); assert.equal(again.hasSession(), true, 'the plan is still waited for');
    s.login = 'petr'; await again.exchangeCode('d'); assert.equal(again.closing(), false); assert.deepEqual(await again.me(), { login: 'petr', uid: 7 }); assert.equal(st.m.size, 1, 'nothing of the first one is left');
    await again.progress('sklad'); s.over = true; const late = client(from, st, s); assert.deepEqual([await late.me(), late.hasSession(), st.m.size], [null, false, 0], 'after the hour');
    for (const down of [false, true]) { Object.assign(s, { over: false, down }); const last = client(from, st, s); await last.exchangeCode('e'); await last.me(); await last.progress('sklad'); await last.signOut(); assert.equal(s.asked.at(-1), 'POST /api/logout'); assert.deepEqual([last.hasSession(), last.closing(), st.m.size], [false, false, 0]); }
  };
  test('a page loaded again knows who is signed in; a new sign-in, the end of the hour and the sign-out leave nothing', () => walk(A));
  for (const [from, to] of [["e.code === 'session-closing' && known()", 'false'], ['if (r && r.expiresIn > 0) {', 'if (false) {'], ['put(SESSION_KEY, null); put(WHO_KEY, null);', 'put(SESSION_KEY, null);']]) test(`mutation: ${from}`, () => assert.rejects(walk(mutant('api', from, to)), assert.AssertionError));
});
