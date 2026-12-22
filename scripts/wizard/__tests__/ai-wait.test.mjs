// T80f (#751): the waiting for the AI in the glue (wizard/js/app.js run in a fake browser): the calm help after SLOW_POLLS checks, the resume on return to the tab and the end of an expired sign-in.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { wiz, json, source } from './helpers.mjs';

const M = wiz('model');
const en = json('locales/en/wizard.json');
const settle = () => new Promise((r) => setTimeout(r, 30));
const steps = ['repo', 'issue', 'install'].map((id) => ({ id, state: 'done' })).concat({ id: 'ai', state: 'pending' });

/** Starts on the Claude step and presses "Finish": the page is then on `building`; the interval and the events are driven by the test. */
async function boot() {
  const handlers = {};
  const timers = new Map();
  let ids = 0;
  const calls = { progress: 0 };
  const answer = { fail: 0 };
  const api = {
    hasSession: () => true, me: async () => ({ login: 'jana' }), loginUrl: () => '/api/login',
    lookup: async () => ({ exists: true, fromTemplate: true, appInstalled: true, scope: 'selected' }),
    createProject: async () => ({ url: 'https://github.com/jana/muj-obchod/issues/1' }),
    progress: async () => { calls.progress += 1; if (answer.fail) throw Object.assign(new Error('http'), { status: answer.fail }); return { steps, pulpitUrl: '' }; },
  };
  const el = () => ({ textContent: '', innerHTML: '', setAttribute() {}, getAttribute() { return null; }, addEventListener() {}, querySelector() { return null; }, contains() { return false; } });
  const root = Object.assign(el(), { addEventListener: (type, fn) => { handlers[type] = fn; } });
  const draft = JSON.stringify({ screen: 'ai', projectName: 'muj-obchod', build: { name: 'Shop', kind: 'web', description: 'A small shop with a cart.', firstWin: 'See the goods.' }, aiChoice: 'claude' });
  const store = { getItem: (k) => (k === 'teamwain.wizard.draft' ? draft : null), setItem() {}, removeItem() {} };
  const doc = { getElementById: (id) => (id === 'app' ? root : el()), querySelectorAll: () => [], addEventListener: (type, fn) => { handlers[type] = fn; }, documentElement: {}, activeElement: null, visibilityState: 'visible' };
  // the advisor is a stub: its real parser is copied next to the page only when the site is staged
  const win = {
    WizardModel: M, WizardRender: wiz('render'), WizardApi: { createApi: () => api }, WizardAdvisor: { createAdvisor: () => ({ parse: async () => ({ ok: true }) }) }, WizardNoToken: wiz('notoken'), WizardServer: wiz('server'), WizardBuild: wiz('build'),
    location: { hash: '', pathname: '/', search: '' }, history: { replaceState() {} }, addEventListener() {}, scrollTo() {}, sessionStorage: store, localStorage: store, document: doc,
  };
  const fetchStub = async (url) => ({ ok: true, json: async () => (url === 'config.json' ? json('wizard/config.json') : json(url)) });
  runInNewContext(source('js/app.js'), {
    window: win, document: doc, fetch: fetchStub, navigator: { language: 'en' }, Intl, setTimeout, Date, String, Array, Object, JSON, Math,
    setInterval: (fn) => { timers.set(++ids, fn); return ids; }, clearInterval: (id) => timers.delete(id),
  });
  await settle();
  handlers.click({ target: { closest: () => ({ getAttribute: () => 'finish-claude' }) } });
  await settle();
  const tick = async (n = 1) => { for (let i = 0; i < n; i += 1) for (const fn of [...timers.values()]) fn(); await settle(); };
  const back = async () => { handlers.visibilitychange(); await settle(); };
  return { calls, answer, timers, tick, back, html: () => root.innerHTML };
}

describe('the wait for the AI (T80f)', () => {
  test('the calm help appears only from SLOW_POLLS checks on', async () => {
    const w = await boot();
    assert.ok(w.html().includes(en['building.ai.waiting']));
    await w.tick(99);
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
