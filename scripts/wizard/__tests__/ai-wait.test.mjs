// T80f (#751): the waiting for the AI in the glue (wizard/js/app.js run in a fake browser): the calm help after SLOW_POLLS checks, the resume on return to the tab and the end of an expired sign-in.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { wiz, json, source, CLOSED_LINKS, stepsCfg, CLOSED_SIDE } from './helpers.mjs';

const M = wiz('model');
const en = json('locales/en/wizard.json');
const settle = () => new Promise((r) => setTimeout(r, 30));
const steps = ['repo', 'issue', 'install'].map((id) => ({ id, state: 'done' })).concat({ id: 'ai', state: 'pending' });

/** A draft of an older wizard behind the project step: the project is ready, so the last step opens and the installation starts by itself. `opened` = Claude was opened. The interval and the events are driven by the test. */
async function boot({ aiWindow = '8-18', hours = true, opened = true, app = source('js/app.js'), install = 'done', render = wiz('render'), create } = {}) {
  const handlers = {};
  const timers = new Map();
  let ids = 0;
  const calls = { progress: 0, open: 0, most: 0, created: [] };
  const answer = { fail: 0, install, silent: false };
  let paints = 0, html = '';
  const api = {
    hasSession: () => true, me: async () => ({ login: 'jana' }), loginUrl: () => '/api/login', startUrl: () => '/start',
    lookup: async () => ({ exists: true, fromTemplate: true, appInstalled: true, scope: 'selected' }),
    createProject: async (name, answers) => { calls.created.push(answers); if (create) await create(calls.created.length); return { url: 'https://github.com/jana/muj-obchod/issues/1' }; },
    progress: async () => { calls.progress += 1; if (answer.silent) { calls.open += 1; calls.most = Math.max(calls.most, calls.open); await new Promise((ok) => { setTimeout(ok, 5); }); calls.open -= 1; throw new Error('the limit of api.js'); } if (answer.fail) throw Object.assign(new Error('http'), { status: answer.fail }); return { steps: steps.map((s) => (s.id === 'install' ? { ...s, state: answer.install } : s)), pulpitUrl: '' }; },
  };
  const el = () => ({ textContent: '', innerHTML: '', setAttribute() {}, getAttribute() { return null; }, addEventListener() {}, querySelector() { return null; }, contains() { return false; } });
  const root = Object.assign(el(), { addEventListener: (type, fn) => { handlers[type] = fn; } });
  Object.defineProperty(root, 'innerHTML', { get: () => html, set: (v) => { html = v; paints += 1; } });
  const draft = JSON.stringify({ solo: true, screen: 'ai', projectName: 'muj-obchod', build: { name: 'Shop', kind: 'web', description: 'A small shop with a cart.', firstWin: 'See the goods.' }, aiChoice: 'claude', aiWindow });
  const store = { getItem: (k) => (k === 'teamwain.wizard.draft' ? draft : null), setItem() {}, removeItem() {} };
  const doc = { getElementById: (id) => (id === 'app' ? root : el()), querySelectorAll: () => [], addEventListener: (type, fn) => { handlers[type] = fn; }, documentElement: {}, activeElement: null, visibilityState: 'visible' };
  // the advisor is a stub: its real parser is copied next to the page only when the site is staged
  const win = {
    WizardModel: M, WizardLangs: wiz('langs'), WizardPages: wiz('pages'), WizardConnections: CLOSED_LINKS, WizardSide: CLOSED_SIDE, WizardDefaults: wiz('defaults'), WizardPlan: wiz('plan'), WizardOffice: wiz('office'), WizardSky: wiz('sky'), WizardDraft: wiz('draft'), WizardProject: wiz('project'), WizardOwner: wiz('owner'), WizardMake: wiz('make'), WizardRender: render, WizardApi: { createApi: () => api }, WizardAdvisor: { createAdvisor: () => ({ parse: async () => ({ ok: true }) }) }, WizardNoToken: wiz('notoken'), WizardServer: wiz('server'), WizardIdeas: wiz('ideas'), WizardBuild: wiz('build'), WizardInvite: wiz('invite'),
    location: { hash: '', pathname: '/', search: '' }, history: { replaceState() {} }, addEventListener() {}, scrollTo() {}, sessionStorage: store, localStorage: store, document: doc,
  };
  const fetchStub = async (url) => ({ ok: true, json: async () => (url === 'config.json' ? { ...stepsCfg(), hours } : json(url)) });
  runInNewContext(app, {
    window: win, document: doc, fetch: fetchStub, navigator: { language: 'en' }, Intl, setTimeout, Date, String, Array, Object, JSON, Math,
    setInterval: (fn) => { timers.set(++ids, fn); return ids; }, clearInterval: (id) => timers.delete(id),
  });
  await settle();
  await settle();
  const tick = async (n = 1) => { for (let i = 0; i < n; i += 1) for (const fn of [...timers.values()]) fn(); await settle(); };
  const press = async (action) => { handlers.click({ target: { closest: () => ({ getAttribute: () => action }) } }); await settle(); };
  const back = async () => { handlers.visibilitychange(); await settle(); };
  const pick = async (value) => { handlers.change({ type: 'change', target: { type: 'radio', value, getAttribute: () => 'aiWindow' } }); await settle(); };
  if (opened && install === 'done' && !create) await press('open-claude');
  return { calls, answer, timers, tick, back, press, pick, paints: () => paints, html: () => root.innerHTML };
}

describe('the wait for the AI (T80f)', () => {
  test('M5: the address outlives a reload of the last page and goes with a visit, only for the project it was said about', () => {
    const D = wiz('draft'), kept = {}, area = { getItem: (k) => kept[k] ?? null, setItem: (k, v) => { kept[k] = v; }, removeItem: (k) => { delete kept[k]; } }, url = 'https://github.com/jana/muj-obchod/pull/7';
    const win = (hash = '') => ({ sessionStorage: area, localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, location: { hash, pathname: '/', search: '' }, history: { replaceState() {} } });
    const seen = (w) => { const s = M.initialState('en'); D.apply(s, D.read(w, Date.now(), false)); return s.progress && s.progress.filesUrl; };
    const st = M.initialState('en'); Object.assign(st.project, { name: 'muj-obchod', finished: 'muj-obchod' }); Object.assign(st, { login: 'jana', screen: 'building', progress: { steps: [], filesUrl: url } }); D.save(win(), st, Date.now(), false);
    assert.equal(seen(win()), url);
    D.keepFiles(win(), url); assert.equal(seen(win('#project=jana/muj-obchod')), url); assert.equal(seen(win('#project=jana/jiny')), '');
    D.keepFiles(win(), undefined); assert.equal(seen(win('#project=jana/muj-obchod')), '');
  });
  test('CH17: files that wait on GitHub are said before the way to Claude, in every language; without them, or before the installation is done, nothing is', () => {
    const page = (progress, over = {}, lang = 'en') => wiz('render').render({ ...M.initialState(lang), screen: 'building', login: 'jana', project: { ...M.initialState(lang).project, name: 'muj-obchod' }, progress, ...over }, json(`locales/${lang}/wizard.json`), { loginUrl: '/api/login', claudeUrl: 'https://claude.ai/new' });
    const url = 'https://github.com/jana/muj-obchod/pull/7';
    for (const lang of readdirSync(new URL('../../../locales/', import.meta.url))) {
      const html = page({ steps, filesUrl: url }, {}, lang), words = json(`locales/${lang}/wizard.json`);
      assert.ok(html.includes(`href="${url}"`) && html.includes(words['building.files.title']) && html.indexOf('id="files-wait"') < html.indexOf('data-action="open-claude"'), lang);
    }
    const linked = steps.map((s) => ({ ...s, state: 'done' })), plan = (at, more) => ({ plan: { at, ref: 'muj-obchod', ...more } });
    for (const [name, over] of [['connected', {}], ['Claude was opened here', { claudeOpened: 'muj-obchod' }], ['a question before the plan', plan('question')], ['its answer', plan('answered')], ['the plan of another project', { plan: { at: 'done', ref: 'jiny' } }], ['a visit', { visit: true }]]) assert.match(page({ steps: linked, filesUrl: url }, over), /id="files-wait"/, `M5: ${name}`);
    for (const [name, over] of [['a plan waits', plan('waiting')], ['a change of it is asked for', plan('answered', { redo: true, plan: { does: [] } })], ['the plan is agreed', plan('answered', { agreed: true })], ['the steps are made', plan('done')]]) assert.doesNotMatch(page({ steps: linked, filesUrl: url }, over), /files-wait/, `a plan exists: ${name}`);
    assert.doesNotMatch(page({ steps: linked }), /files-wait/);
    for (const lang of readdirSync(new URL('../../../locales/', import.meta.url))) { // M3: there is no change to merge
      const html = page({ steps, filesUrl: 'https://github.com/jana/muj-obchod/issues/1' }, {}, lang), words = json(`locales/${lang}/wizard.json`), card = /<section class="card soft" id="files-wait"[\s\S]*?<\/section>/.exec(html)[0];
      assert.ok(card.includes(words['building.files.none.button']) && !/Ready for review|Merge/.test(card), lang);
    }
    assert.doesNotMatch(page({ steps, filesUrl: 'javascript:alert(1)' }), /files-wait/);
    assert.match(page({ steps, filesUrl: url }, { claudeOpened: 'muj-obchod' }), /id="files-wait"/, 'also while the page waits for Claude');
    assert.doesNotMatch(page({ steps }), /files-wait/);
    assert.doesNotMatch(page({ steps: steps.map((s) => (s.id === 'install' ? { ...s, state: 'running' } : s)), filesUrl: url }), /files-wait/);
  });
  test('CH5: after about a minute without the mark the page says to look in Claude; while the project is still being prepared it stays calm for SLOW_POLLS', async () => {
    assert.equal(json('wizard/config.json').pollMs * 20, 60_000);
    const early = await boot({ install: 'running' }); await early.tick(99); assert.ok(!early.html().includes(en['building.trouble.slow'])); await early.tick(1); assert.ok(early.html().includes(en['building.trouble.slow']));
    const w = await boot();
    assert.ok(w.html().includes(en['building.ai.waiting']));
    await w.tick(19);
    assert.ok(!w.html().includes(en['building.ai.slow']));
    await w.tick(1);
    assert.ok(w.html().includes(en['building.ai.slow']));
  });
  test('after the polling gave up, the return to the tab starts it again', async () => {
    const w = await boot();
    await w.tick(401);
    assert.equal(w.timers.size, 0, 'MAX_POLLS reached');
    const before = w.calls.progress;
    await w.back();
    assert.equal(w.timers.size, 1);
    assert.equal(w.calls.progress, before + 1);
  });
  test('an expired sign-in (401) stops the polling and its resume; another failure is retried', async () => {
    const w = await boot();
    w.answer.fail = 502;
    await w.tick();
    assert.equal(w.timers.size, 1);
    w.answer.fail = 401;
    await w.tick();
    assert.equal(w.timers.size, 0);
    assert.ok(w.html().includes(en['building.ai.expired']) && !w.html().includes(en['building.ai.waiting']));
    const before = w.calls.progress;
    await w.back();
    assert.equal(w.calls.progress, before);
  });
});

describe('never a silent wait, never Claude before the project is ready (live test 24. 12. 2026)', () => {
  const app = source('js/app.js');
  const CLAUDE = /href="https:\/\/claude\.ai\/new/;
  const caught = async (check, from, to) => {
    await check();
    assert.equal(app.split(from).length, 2, from);
    await assert.rejects(check(app.replace(from, to)), assert.AssertionError);
  };
  test('the sign-in ends during the installation: no way to Claude, only a new sign-in; the same card without any answer before', async () => {
    const w = await boot({ install: 'running' });
    assert.doesNotMatch(w.html(), CLAUDE);
    w.answer.fail = 401;
    await w.tick();
    assert.doesNotMatch(w.html(), CLAUDE);
    assert.ok(w.html().includes(en['add.signin']) && !w.html().includes(en['building.ai.again']));
    assert.match(w.html(), /data-action="login" href="\/api\/login"/);
    const html = wiz('render').render({ ...M.initialState('en'), screen: 'building', login: 'jana', aiExpired: true, project: { ...M.initialState('en').project, name: 'muj-obchod' } }, en, { loginUrl: '/api/login' });
    assert.ok(html.includes(en['add.signin']) && !CLAUDE.test(html));
  });
  test('our server answers with errors or with nothing: said on the page, asked again, and gone once it answers', () => caught(async (code) => {
    for (const bad of [{ fail: 502 }, { silent: true }]) {
      const w = await boot({ install: 'running', app: code });
      Object.assign(w.answer, bad);
      await w.tick(4);
      assert.ok(!w.html().includes(en['building.trouble.check']), 'a short outage is not a problem');
      await w.tick(3);
      assert.ok(w.html().includes(en['building.trouble.check']), JSON.stringify(bad));
      assert.equal(w.timers.size, 1);
      Object.assign(w.answer, { fail: 0, silent: false, install: 'done' });
      await w.tick();
      assert.ok(!w.html().includes(en['building.trouble.check']));
      assert.match(w.html(), CLAUDE);
    }
  }, "misses > MISS_LIMIT", 'false'));
  test('an installation that never ends: help after a while; after the last question the page says it stopped, promises nothing and goes on after one tap', () => caught(async (code) => {
    const w = await boot({ install: 'running', app: code });
    await w.tick(101);
    assert.ok(w.html().includes(en['building.trouble.slow']));
    await w.tick(301);
    assert.equal(w.timers.size, 0);
    assert.ok(w.html().includes(en['building.trouble.stopped']) && !w.html().includes(en['building.claude.wait']));
    await w.press('retry-progress');
    assert.equal(w.timers.size, 1);
    assert.ok(!w.html().includes(en['building.trouble.stopped']) && w.html().includes(en['building.claude.wait']));
  }, "if (fn === pollProgress) { state.checkHelp = 'stopped'; paint(); }", ''));
  test('stopped without a single answer: the return to the tab asks again', () => caught(async (code) => {
    const w = await boot({ install: 'running', app: code });
    w.answer.fail = 502;
    await w.tick(402);
    assert.equal(w.timers.size, 0);
    await w.back();
    assert.equal(w.timers.size, 1);
  }, "state.checkHelp || (state.progress", "false && (state.progress"));
  test('one question is out at a time, however long our server is silent', () => caught(async (code) => {
    const w = await boot({ install: 'running', app: code });
    w.answer.silent = true;
    await w.tick(50);
    assert.equal(w.calls.most, 1);
    w.answer.silent = false; w.answer.install = 'done';
    await w.tick();
    assert.match(w.html(), CLAUDE);
  }, 'if (asking) return; asking = true;', ''));
  test('the start: Claude is locked meanwhile; a silent server ends as an error with a way to try again; already started = on to the progress', () => caught(async (code) => {
    let answer;
    const w = await boot({ install: 'running', app: code, create: () => new Promise((ok, no) => { answer = { ok, no }; }) });
    assert.match(w.html(), /class="btn main" disabled aria-describedby="claude-wait"/);
    await w.press('retry-finish');
    assert.equal(w.calls.created.length, 1, 'a second start changes nothing');
    answer.no(new Error('the limit of api.js'));
    await settle();
    assert.ok(w.html().includes(en['err.network']) && w.html().includes('data-action="retry-finish"') && !w.html().includes(en['building.claude.wait']));
    const asked = w.calls.progress;
    await w.press('retry-finish');
    assert.ok(w.html().includes(en['building.claude.wait']) && !w.html().includes(en['err.network']));
    assert.deepEqual([w.calls.created.length, w.calls.progress > asked], [1, true], 'no answer proves nothing: the progress is asked, and it says that the installation runs');
    w.answer.install = 'done'; await w.tick();
    assert.match(w.html(), /id="screen-building"/);
    assert.match(w.html(), CLAUDE);
  }, "state.problem = null; paint(); }", '}'));
  test('the installation runs already: on to its progress, no error', () => caught(async (code) => {
    const w = await boot({ app: code, create: () => { throw Object.assign(new Error('409'), { status: 409, code: 'already-started' }); } });
    assert.match(w.html(), CLAUDE, 'the same AI goes on');
    assert.ok(!w.html().includes('retry-finish'));
  }, "if (!(err && err.code === 'already-started')) throw err;", 'throw err;'));
  test('the sign-in ended before the start: a button to sign in, no useless "try again"', async () => {
    const w = await boot({ create: () => { throw Object.assign(new Error('401'), { status: 401 }); } });
    assert.ok(w.html().includes(en['err.expired']) && w.html().includes('data-action="login"') && !w.html().includes('retry-finish'));
  });
  test('nothing new = no repaint: the picture plays on', () => caught(async (code) => {
    const w = await boot({ install: 'running', app: code });
    const before = w.paints();
    await w.tick(5);
    assert.equal(w.paints(), before);
  }, "if (JSON.stringify([state.progress, state.aiSlow, state.checkHelp]) !== before) paint();", 'paint();'));
  test('the page loads every script the others ask for, before them; the picture is only for the eyes and moves only for who wants it', () => {
    const loaded = [...source('index.html').matchAll(/<script src="js\/([\w-]+)\.js"><\/script>/g)].map((m) => m[1]);
    const globals = Object.fromEntries(loaded.map((n) => [/root\.(Wizard\w+) = factory/.exec(source(`js/${n}.js`))?.[1], n]));
    const needs = (n) => [...source(`js/${n}.js`).matchAll(/root\.(Wizard\w+)(?! =)\b/g)].map((m) => m[1]);
    assert.ok(needs('finish').includes('WizardClaudeSteps'));
    for (const n of loaded) for (const g of needs(n)) assert.ok(loaded.indexOf(globals[g]) >= 0 && loaded.indexOf(globals[g]) <= loaded.indexOf(n), `${n}.js needs ${g}`);
    const css = source('app.css');
    assert.ok([...css.matchAll(/@media \(prefers-reduced-motion: no-preference\) \{[\s\S]*?\n\}/g)].some((m) => m[0].includes('animation: cd-show 8s ease 3 both')));
    assert.equal(css.match(/animation: cd-show/g).length, 1);
    assert.match(wiz('claude-steps').picture({ esc: String, tr: String }), /<div class="chat-demo" aria-hidden="true">/);
  });
});

describe('the hours nobody is asked about (T100b, #1118)', () => {
  test('any time by default; what an older draft had chosen is sent; hours that are not whole count as not chosen', async () => {
    for (const [aiWindow, sent] of [[undefined, 'always'], ['', 'always'], ['8-', 'always'], ['8-8', 'always'], ['20-6', '20-6'], ['always', 'always'], ['day', 'day']]) assert.deepEqual((await boot({ aiWindow: aiWindow ?? null })).calls.created.map((a) => a.aiWindow), [sent], `"${aiWindow}"`);
  });
  test('the switch `hours`: anything but exactly `true` never sends own hours of an older draft; a later choice is for the next app: the message for Claude stays and nothing starts again', async () => {
    const released = async (app) => {
      for (const hours of [false, null, 'true', 1]) {
        const w = await boot({ hours, app });
        assert.deepEqual(w.calls.created.map((a) => a.aiWindow), ['always'], `${hours}`);
        await w.pick('day');
        assert.equal(w.calls.created.length, 1);
        assert.doesNotMatch(decodeURIComponent(/href="(https:\/\/claude\.ai\/new[^"]+)"/.exec(w.html())[1]), /from 7 to 22/, 'the message says the hours the project was installed with (0.14.0)');
      }
    };
    await released();
    assert.deepEqual((await boot({ hours: true })).calls.created.map((a) => a.aiWindow), ['8-18']);
    const src = source('js/app.js'), from = 'state.hours = c.hours === true;';
    assert.equal(src.split(from).length, 2);
    await assert.rejects(released(src.replace(from, 'state.hours = !!c.hours;')), assert.AssertionError);
  });
});
