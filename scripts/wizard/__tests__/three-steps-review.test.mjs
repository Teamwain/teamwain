// T100b (#1118), review round 1: nobody gets stuck on the last step, and nothing starts twice. wizard/js/app.js runs in fake tabs that share one storage of a browser, so CI (no browser there) guards it; in a real one: three-steps-review-browser.test.mjs.
// Every protection is also run on a MUTANT without it, where the check must fail.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { json, mutant, source, wiz } from './helpers.mjs';

const M = wiz('model'), D = wiz('draft'), R = wiz('render');
const { LANGS } = wiz('langs');
const cat = Object.fromEntries(LANGS.map((l) => [l, json(`locales/${l}/wizard.json`)])), en = cat.en;
const IDEA = 'Watch the stock', NAME = 'watch-the-stock';
const READY = { exists: true, fromTemplate: true, appInstalled: true, scope: 'selected', private: true };
const steps = (install, ai = 'pending') => ({ steps: [['repo', 'done'], ['issue', 'done'], ['install', install], ['ai', ai]].map(([id, state]) => ({ id, state })), pulpitUrl: '' });
const http = (status, code = '') => Object.assign(new Error(String(status)), { status, code });
const settle = (ms = 20) => new Promise((ok) => { setTimeout(ok, ms); });
const draft = (o = {}) => ({ solo: true, screen: 'building', projectName: NAME, suggested: NAME, build: { v: 2, kind: 'web', description: IDEA, devices: 'both' }, aiChoice: 'claude', aiWindow: 'always', ...o });
const STARTED = { started: NAME, startedAi: 'claude', startedBy: 'jana' };

/** One browser: its shared storage, its locks and one server. */
function browser({ local = {}, locks = true, ...answers } = {}) {
  const kept = new Map(Object.entries(local).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
  let queue = Promise.resolve();
  const b = { kept, starts: 0, looked: [], server: { login: 'jana', look: READY, progress: steps('running'), start: async () => ({ url: 'https://github.com/jana/x/issues/1' }), ...answers } };
  b.navigator = { language: 'en', ...(locks && { locks: { request: (name, run) => { const mine = queue.then(run); queue = mine.catch(() => {}); return mine; } } }) };
  return b;
}
/** A tab. `session` = what it remembers, `cut` = [from, to] in app.js, `hash` = the end of its address, `visible`. */
async function tab(b, { session = null, cut, hash = '', visible = true, demo = false, draftModule = D, wait = 40 } = {}) {
  const mine = new Map(session ? [[D.KEY, JSON.stringify(session)]] : []), on = {}, timers = new Map();
  const area = (m) => ({ getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) });
  const node = () => ({ textContent: '', innerHTML: '', setAttribute() {}, getAttribute: () => null, addEventListener() {}, querySelector: () => null, contains: () => false });
  const root = Object.assign(node(), { addEventListener: (type, fn) => { on[type] = fn; } });
  const ask = (v) => { if (v instanceof Error) throw v; return v; };
  const api = {
    demo, hasSession: () => true, loginUrl: () => '/api/login', resume() {}, byHand: () => false, me: async () => { ask(b.server.me); return { login: b.server.login }; },
    lookup: async (name) => { b.looked.push(name); return ask(typeof b.server.look === 'function' ? b.server.look(name) : b.server.look); }, progress: async () => ask(b.server.progress), createProject: async (name) => { b.starts += 1; return b.server.start(name); },
  };
  const doc = { getElementById: (id) => (id === 'app' ? root : node()), querySelectorAll: () => [], addEventListener: (type, fn) => { on[type] = fn; }, documentElement: {}, activeElement: null, visibilityState: visible ? 'visible' : 'hidden' };
  const win = {
    WizardModel: M, WizardLangs: wiz('langs'), WizardPages: wiz('pages'), WizardPlan: wiz('plan'), WizardSky: wiz('sky'), WizardDraft: draftModule, WizardProject: wiz('project'), WizardOwner: wiz('owner'), WizardRender: R, WizardApi: { createApi: () => api, createDemoApi: () => api }, WizardAdvisor: { createAdvisor: () => ({ parse: async () => ({ ok: true }) }) }, WizardNoToken: wiz('notoken'), WizardServer: wiz('server'), WizardBuild: wiz('build'), WizardInvite: wiz('invite'),
    location: { hash, pathname: '/', search: demo ? '?demo=1' : '', reload() { t.reloads += 1; } }, history: { replaceState() {} }, addEventListener() {}, scrollTo() {}, sessionStorage: area(mine), localStorage: area(b.kept), document: doc,
  };
  const t = { reloads: 0, html: () => root.innerHTML, draft: () => JSON.parse(mine.get(D.KEY) ?? 'null'), session: mine };
  if (hash) wiz('invite').take(win);
  const src = source('js/app.js');
  if (cut) assert.equal(src.split(cut[0]).length, 2, `mutation anchor must occur once: ${cut[0]}`);
  runInNewContext(cut ? src.replace(...cut) : src, {
    window: win, document: doc, navigator: b.navigator, Intl, Date, String, Array, Object, JSON, Math, setTimeout, clearTimeout, setInterval: (fn) => { timers.set(timers.size + 1, fn); return timers.size; }, clearInterval: (id) => timers.delete(id),
    fetch: async (url) => ({ ok: true, json: async () => (url === 'config.json' ? json('wizard/config.json') : json(url)) }),
  });
  await settle(wait);
  t.press = async (action) => { on.click({ target: { closest: () => ({ getAttribute: () => action }) }, preventDefault() {} }); await settle(); };
  t.type = async (value) => { on.input({ type: 'input', target: { type: 'textarea', value, getAttribute: () => 'description' } }); await settle(); };
  t.tick = async (n = 1) => { for (let i = 0; i < n; i += 1) { [...timers.values()].forEach((fn) => fn()); await settle(1); } await settle(); };
  t.see = async () => { doc.visibilityState = 'visible'; on.visibilitychange(); await settle(60); };
  return t;
}
const at = (t, screen) => assert.ok(t.html().includes(`id="screen-${screen}"`), `${screen}: ${t.html().slice(0, 200)}`);
const guarded = async (check, ...cuts) => { await check(); for (const cut of cuts) await assert.rejects(check(cut), assert.AssertionError, cut[0]); };
const shared = (o) => ({ [D.KEY]: { at: Date.now() - 1000, ...draft(o) } });

describe('1: the last step can be left', () => {
  test('another account in a new tab: the project of the first one is not shown, the idea stays, nothing starts', () => guarded(async (cut) => {
    const b = browser({ local: shared(STARTED), login: 'petr', look: { exists: false }, progress: http(404, 'repo') });
    const t = await tab(b, { cut });
    at(t, 'project');
    assert.ok(!t.html().includes(en['add.gone']), 'nothing is wrong with their project');
    assert.deepEqual([t.draft().build.description, t.draft().projectName, t.draft().started, b.starts], [IDEA, NAME, '', 0]);
  }, ['if (me && !D.isMine(state)) {', 'if (false) {']));
  test('the same account goes on where it was', async () => {
    const b = browser({ local: shared(STARTED) }), t = await tab(b);
    at(t, 'building'); assert.equal(b.starts, 0);
  });
  test('the project is gone, or our app was taken out of it: said, back on the project step, and the start is forgotten also in the browser', () => guarded(async (cut) => {
    for (const progress of [http(404, 'repo'), http(409, 'app-not-installed')]) {
      const b = browser({ local: shared(STARTED), look: { exists: false }, progress }), t = await tab(b, { cut });
      at(t, 'building'); await t.tick(); // said twice in a row
      at(t, 'project');
      assert.ok(t.html().includes(R.esc(en['add.gone'])));
      assert.match(t.html(), /data-action="open-create"/);
      assert.deepEqual([t.draft().started, JSON.parse(b.kept.get(D.KEY)).started, t.draft().build.description, b.starts], ['', '', IDEA, 0]);
      const next = await tab(b); await next.tick(); at(next, 'project');
    }
  }, ["if (missing) gone(); else missing = true;", '']));
  test('a failed installation and one nobody can find out about offer a new project; the idea stays and the name is a new one', async () => {
    const failed = browser({ local: shared(STARTED), progress: steps('failed'), look: (name) => (name === NAME ? READY : { exists: false }) });
    const silent = browser({ local: shared(STARTED), progress: http(502), look: failed.server.look });
    for (const [b, key, ticks] of [[failed, 'building.failed.title', 0], [silent, 'building.trouble.stopped', 402]]) {
      const t = await tab(b);
      await t.tick(ticks);
      assert.ok(t.html().includes(R.esc(en[key])), key);
      assert.match(t.html(), /class="ghost" data-action="new-project"/);
      await t.press('new-project');
      at(t, 'project');
      assert.deepEqual([t.draft().projectName, t.draft().started, t.draft().build.description, b.starts], [`${NAME}-2`, '', IDEA, 0]);
      assert.equal((await tab(b)).draft()?.started ?? '', '', 'a new tab does not go back to the old one');
    }
  });
  test('a project that only takes long, or is ready, is not thrown away by a button', () => {
    const state = (o) => ({ ...M.initialState('en'), screen: 'building', login: 'jana', project: { ...M.initialState('en').project, name: NAME, started: NAME }, ...o });
    for (const s of [state({ progress: steps('running'), aiSlow: true }), state({ progress: steps('done'), checkHelp: 'check' }), state({ progress: steps('running') })]) assert.doesNotMatch(R.render(s, en, {}), /new-project/);
  });
  test('the walk `?demo=1` has a draft of its own: it neither writes the shared one nor reads or deletes it', async () => {
    const check = async (draftModule) => {
      const b = browser({ local: shared(STARTED), login: 'demo-user' }), before = b.kept.get(D.KEY);
      const t = await tab(b, { demo: true, draftModule });
      at(t, 'build');
      await t.type('Another idea'); await t.press('next');
      assert.equal(b.kept.get(D.KEY), before);
      assert.deepEqual([...t.session.keys()], [`${D.KEY}.demo`], 'the real wizard in the same tab does not find it');
    };
    await check(D);
    for (const [from, to] of [['if (demo) return;', ''], ['demo ? null : keptOf(win, now)', 'keptOf(win, now)'], ["demo ? KEY + '.demo' : KEY", 'KEY']]) await assert.rejects(check(mutant('draft', from, to)), assert.AssertionError, from);
  });
  test('the project made once more on GitHub under the same name starts again', async () => {
    const b = browser({ local: shared({ ...STARTED, screen: 'project' }), look: { exists: false } }), t = await tab(b);
    await t.press('open-create');
    assert.equal(t.draft().started, '');
    b.server.look = READY;
    await t.press('open-install');
    assert.equal(b.starts, 1);
  });
});

describe('2: two tabs, one installation', () => {
  /** The server is slow and does not notice the first start (as GitHub does for a moment). */
  const slow = (o) => browser({ start: async () => { await settle(80); return { url: 'https://github.com/jana/x/issues/1' }; }, ...o });
  const waiting = draft({ screen: 'project', waiting: true });
  const both = async (b, o = {}) => { const tabs = await Promise.all([1, 2].map(() => tab(b, { session: waiting, wait: 700, ...o }))); return tabs; };
  test('both wait for the same project: one start, and both watch it; with Web Locks and without', () => guarded(async (cut) => {
    for (const locks of [true, false]) {
      const b = slow({ locks });
      for (const t of await both(b, { cut })) { at(t, 'building'); assert.equal(t.draft().started, NAME); }
      assert.equal(b.starts, 1, `locks: ${locks}`);
      assert.equal(b.kept.has('teamwain.wizard.start'), false, 'the note is taken away');
    }
  }, ['D.alone(window, navigator, function () { return', '((f) => f())(function () { return'], ['if (D.startedElsewhere(window, state, ai, Date.now())) return started();', '']));
  test('a browser that refuses its locks falls back to the note; an error of the start itself is not started again', async () => {
    const b = slow(); b.navigator.locks.request = async () => { throw new Error('SecurityError'); };
    await both(b); assert.equal(b.starts, 1);
    const bad = browser({ start: async () => { throw http(503, 'template-not-ready'); } }), t = await tab(bad, { session: waiting });
    assert.equal(bad.starts, 1); assert.ok(t.html().includes(R.esc(en['err.notReady'])));
  });
  test('the note of a tab that was closed in the middle holds nobody for ever, a broken one nobody at all', async () => {
    for (const until of [Date.now() - 1, Date.now() + 10 * 60000]) { const b = browser({ locks: false, local: { 'teamwain.wizard.start': { id: 'x', until } } }); await tab(b, { session: waiting, wait: 200 }); assert.equal(b.starts, 1); }
    const b = browser({ locks: false, local: { 'teamwain.wizard.start': { id: 'x', until: Date.now() + 30000 } } }); await tab(b, { session: waiting, wait: 200 }); assert.equal(b.starts, 0, 'a live one is respected');
    b.kept.delete('teamwain.wizard.start'); await settle(500); assert.equal(b.starts, 1, 'and followed at once');
  });
  test('a tab nobody sees starts nothing until the person comes back to it', () => guarded(async (cut) => {
    const b = browser(), t = await tab(b, { cut, session: waiting, visible: false });
    assert.equal(b.starts, 0);
    await t.see();
    assert.equal(b.starts, 1); assert.equal(t.draft().started, NAME);
  }, ["if (document.visibilityState === 'hidden') { held = true; return; }", '']));
  test('a tab that does not know about the start does not wipe it out of the browser', () => {
    const check = (d) => {
      const kept = new Map([[D.KEY, JSON.stringify({ at: 5, ...draft(STARTED) })]]), area = (m) => ({ getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) });
      const s = M.initialState('en'); D.apply(s, waiting); d.save({ sessionStorage: area(new Map()), localStorage: area(kept) }, s, 6);
      assert.deepEqual(['started', 'startedAi', 'startedBy'].map((k) => JSON.parse(kept.get(D.KEY))[k]), [NAME, 'claude', 'jana']);
    };
    check(D); assert.throws(() => check(mutant('draft', 'if (kept && kept.started && ', 'if (false && ')), assert.AssertionError);
  });
});

test('3: a page of the progress without a known start goes on by itself, also when everything is done', async () => {
  const check = async (draftModule) => {
    for (const progress of [steps('running'), steps('done', 'done')]) {
      const b = browser({ progress, start: async () => { throw http(409, 'already-started'); } });
      const t = await tab(b, { session: draft(), draftModule });
      at(t, 'building');
      assert.equal(t.html().includes(R.esc(en['building.done.title'])), progress.steps[3].state === 'done');
    }
  };
  await check(D); await assert.rejects(check(mutant('draft', " || (d.screen === 'building' && !p.started)", '')), assert.AssertionError);
});

test('4: "I use another AI" while the installation with Claude is being started: the choice stays', () => guarded(async (cut) => {
  let go; const b = browser({ start: () => new Promise((ok) => { go = ok; }) }), t = await tab(b, { cut, session: draft({ screen: 'project', waiting: true }) });
  await t.press('other-ai'); at(t, 'ai');
  go({}); await settle();
  at(t, 'ai'); assert.equal(t.draft().started, NAME);
  await t.press('use-claude'); at(t, 'building'); assert.equal(b.starts, 1);
}, [" && ai !== 'claude') go('building')", ") go('building')"]));

test('5: our server does not say who is signed in: nothing is claimed about the project, and the one button asks for everything again', () => guarded(async (cut) => {
  for (const session of [draft(STARTED), draft({ screen: 'ai', ...STARTED })]) {
    const b = browser({ me: http(502, 'github') }), t = await tab(b, { cut, session });
    assert.ok(t.html().includes(R.esc(en['err.network'])));
    for (const key of ['ai.finish.failed', 'ai.window.need', 'ai.finish.copilot.failed']) assert.ok(!t.html().includes(R.esc(en[key])), key);
    assert.doesNotMatch(t.html(), /retry-finish/); assert.equal(t.html().match(/class="primary/g).length, 1);
    await t.press('retry-gate'); assert.equal(t.reloads, 1); assert.equal(t.draft().started, NAME);
  }
}, ['state.offline = true;', '']));

test('6: the idea is edited after a start that failed: the project that exists on GitHub keeps its name', () => guarded(async (cut) => {
  const b = browser({ start: async () => { throw http(503, 'template-not-ready'); } }), t = await tab(b, { cut, session: draft({ screen: 'project', waiting: true }) });
  await t.press('back'); await t.press('back'); at(t, 'build');
  await t.type('Something quite different now'); await t.press('next');
  at(t, 'project'); assert.equal(t.draft().projectName, NAME);
  assert.deepEqual([...new Set(b.looked)], [NAME]);
}, ['p.made === p.name || ', '']));
test('6: a project that does not exist yet still follows the idea', async () => {
  const t = await tab(browser({ look: { exists: false } }), { session: draft({ screen: 'build' }) });
  await t.type('Something quite different now'); await t.press('next');
  assert.equal(t.draft().projectName, 'something-quite-different');
});

test('7: a new idea from the web in a tab with a finished project starts from the first step; without one the last page stays', async () => {
  const session = draft({ ...STARTED, done: { login: 'jana', pulpitUrl: '', isPrivate: true } });
  const check = async (draftModule) => {
    const t = await tab(browser(), { session, hash: `#idea=${encodeURIComponent('A quiz for the family')}`, draftModule });
    at(t, 'build'); assert.ok(t.html().includes('A quiz for the family'));
    assert.deepEqual([t.draft().done, t.draft().projectName], [undefined, '']);
  };
  await check(D); await assert.rejects(check(mutant('draft', 'if (fresh && mine && mine.done) mine = null;', '')), assert.AssertionError);
  const b = browser(); b.server.me = undefined;
  assert.ok((await tab(b, { session })).html().includes(R.esc(en['building.done.title'])));
});

describe('8: small things', () => {
  const state = (o) => ({ ...M.initialState('cs'), solo: true, login: 'jana', build: { ...M.initialState('cs').build, description: IDEA }, ...o, project: { ...M.initialState('cs').project, name: NAME, ...o.project } });
  test('somebody else\'s project of the same name is not a tick at "Create the project"', () => {
    const page = (fromTemplate) => R.render(state({ screen: 'project', project: { lookup: { exists: true, fromTemplate, appInstalled: false, private: false, installUrl: 'https://w.example.test/i' } } }), cat.cs, {});
    assert.doesNotMatch(page(false), /<li class="done"/); assert.match(page(true), /<li class="done"><span class="mark" aria-hidden="true">✓/);
  });
  test('connected applications: one plain sentence in sight, the way to do it folded, on the way and on the last page', () => {
    for (const l of LANGS) for (const ai of ['pending', 'done']) {
      const page = (o) => R.render(state({ screen: 'building', lang: l, progress: steps('done', ai), ...o }), cat[l], json('wizard/config.json'));
      const box = /<details class="help" id="claude-apps"><summary class="link">([^<]+)<\/summary><p>([^<]+)<\/p><\/details>/.exec(page());
      assert.deepEqual(box?.slice(1), [R.esc(cat[l]['building.claude.apps.short']), R.esc(cat[l]['building.claude.apps'])], `${l} ${ai}`);
      assert.doesNotMatch(box[1], /https?:|→|Set up/, l); assert.equal(box[1].match(/[.。]/g).length, 1, `${l}: one sentence`);
      assert.match(page({ appsOpen: true }), /id="claude-apps" open/);
    }
    assert.match(source('js/app.js'), /\['#claude-apps', 'appsOpen'\]/, 'what the person opened stays open');
  });
});
