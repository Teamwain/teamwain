// T71g (#695): the way back from the Copilot permission — the stand-alone confirmation page, the fragment values, and the time-boxed status check of the original tab.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { join } from 'node:path';
import { LANGUAGES } from '#core/i18n/index.mjs';
import { COPILOT_RESULTS } from '../../../worker/src/copilot.mjs';
import { wiz, mutant, json, source, WIZ, CLOSED_LINKS, CLOSED_SIDE } from './helpers.mjs';

const NT = wiz('notoken');
const M = wiz('model');
const R = wiz('render');
const cat = Object.fromEntries(LANGUAGES.map((l) => [l, json(`locales/${l}/wizard.json`)]));
const REPO = 'jana/muj-obchod';

describe('fragment of the new tab', () => {
  test('the wizard set equals the Worker set; only those values are taken', () => {
    assert.deepEqual([...NT.COPILOT_RESULTS].sort(), Object.keys(COPILOT_RESULTS).sort());
    for (const v of NT.COPILOT_RESULTS) assert.equal(NT.copilotResult(`#copilot=${v}`), v);
    for (const bad of ['#copilot=evil', '#copilot=', '#copilot=ok&x=1', '#copilot=OK', '#copilot=ok/../x', '#code=abc', '', undefined, null, '#copilot=<script>']) assert.equal(NT.copilotResult(bad), '', String(bad));
  });
  test('mutant: a wizard that takes any value of #copilot= is noticed', () => {
    const m = mutant('notoken', "return m && COPILOT_RESULTS.indexOf(m[1]) >= 0 ? m[1] : '';", "return m ? m[1] : '';");
    assert.equal(NT.copilotResult('#copilot=evil'), '');
    assert.equal(m.copilotResult('#copilot=evil'), 'evil');
  });
  test('every result has its own sentence in en, cs and de; the title and the sentences carry no token / PAT wording', () => {
    for (const v of NT.COPILOT_RESULTS) {
      const keys = NT.copilotReturnKeys(v);
      for (const l of LANGUAGES) for (const k of [keys.title, keys.text]) { assert.ok(cat[l][k]?.trim(), `${l}.${k}`); assert.doesNotMatch(cat[l][k], /token|PAT\b|COPILOT_RELAY/i, `${l}.${k}`); }
    }
    assert.equal(NT.copilotReturnKeys('evil'), null);
    assert.equal(cat.en['notoken.copilot.return.ok'], 'Copilot is allowed. You can close this tab and go back to the wizard.');
  });
  test('render: the confirmation is a stand-alone page (no stepper, no sign-in link); an unknown value renders the normal screen', () => {
    for (const l of LANGUAGES) for (const v of NT.COPILOT_RESULTS) {
      const out = R.render({ ...M.initialState(l), copilotReturn: v }, cat[l], { loginUrl: '/api/login' });
      assert.ok(out.includes(cat[l][`notoken.copilot.return.${v}`]), `${l} ${v}`);
      assert.doesNotMatch(out, /\/api\/login|class="stepper|data-action/, `${l} ${v}`);
    }
    const normal = R.render({ ...M.initialState('en'), copilotReturn: 'evil' }, cat.en, { loginUrl: '/api/login' });
    assert.match(normal, /id="screen-build"/);
    assert.doesNotMatch(normal, /notoken\.copilot|Copilot is allowed/);
  });
});

/** Runs wizard/js/app.js in a minimal fake browser; resolves after the start sequence. `hash` = location fragment. */
async function boot(hash) {
  const fetched = [];
  const replaced = [];
  const el = () => ({ textContent: '', setAttribute() {}, getAttribute() { return null; }, addEventListener() {}, querySelector() { return null; }, contains() { return false; }, closest() { return null; }, innerHTML: '' });
  const root = el();
  const win = {
    WizardModel: M, WizardLangs: wiz('langs'), WizardPages: wiz('pages'), WizardConnections: CLOSED_LINKS, WizardSide: CLOSED_SIDE, WizardDefaults: wiz('defaults'), WizardPlan: wiz('plan'), WizardOffice: wiz('office'), WizardSky: wiz('sky'), WizardDraft: wiz('draft'), WizardProject: wiz('project'), WizardOwner: wiz('owner'), WizardMake: wiz('make'), WizardRender: R, WizardApi: wiz('api'), WizardAdvisor: wiz('advisor'), WizardNoToken: NT, WizardIdeas: wiz('ideas'), WizardBuild: wiz('build'), WizardInvite: wiz('invite'),
    location: { hash, pathname: '/wizard/', search: '' }, history: { replaceState: (...a) => replaced.push(a) },
    addEventListener() {}, scrollTo() {}, open() { return null; },
  };
  const doc = { getElementById: (id) => (id === 'app' ? root : el()), querySelectorAll: () => [], addEventListener() {}, documentElement: {}, activeElement: null, visibilityState: 'visible', title: '' };
  win.document = doc;
  const fetchStub = async (url) => {
    fetched.push(String(url));
    const u = String(url);
    const body = u === 'config.json' ? { backendUrl: 'https://api.example.test' } : u.startsWith('locales/') ? json(u) : {};
    return { ok: true, status: 200, json: async () => body, text: async () => '' };
  };
  runInNewContext(readFileSync(join(WIZ, 'js', 'app.js'), 'utf8'), { window: win, document: doc, fetch: fetchStub, navigator: { language: 'en' }, Intl, setTimeout, setInterval, clearInterval, Date, String, Array, Object, JSON, Math });
  await new Promise((r) => setTimeout(r, 30));
  return { fetched, replaced, html: root.innerHTML };
}

describe('the wizard in the new tab (app.js run in a fake browser)', () => {
  test('#copilot=ok: the fragment is removed, the confirmation shows, the Worker is not called', async () => {
    const r = await boot('#copilot=ok');
    assert.equal(r.replaced.length, 1);
    assert.equal(r.replaced[0][2], '/wizard/');
    assert.ok(r.html.includes(cat.en['notoken.copilot.return.ok']));
    assert.deepEqual(r.fetched.filter((u) => u.includes('/api/')), []);
  });
  test('#copilot=<unknown>: ignored = the normal start (no confirmation, fragment untouched)', async () => {
    const r = await boot('#copilot=evil');
    assert.equal(r.replaced.length, 0);
    assert.ok(!r.html.includes(cat.en['notoken.copilot.return.ok']));
    assert.ok(r.html.length > 0);
  });
});

describe('the original tab: status check on return', () => {
  const clock = (t0 = 1_000_000) => { let t = t0; const f = () => t; f.tick = (ms) => { t += ms; }; return f; };
  const setup = (answers) => {
    const now = clock();
    const calls = [];
    const api = { copilotStatus: async (repo) => { calls.push(repo); const a = typeof answers === 'function' ? answers(calls.length) : answers; if (a instanceof Error) throw a; return a; } };
    const w = NT.createCopilotWatch({ api, repo: REPO, now });
    return { now, calls, w };
  };
  test('nothing is asked before start(); after it the first return asks once', async () => {
    const { calls, w } = setup({ authorized: false });
    assert.equal(await w.check(), null);
    assert.equal(calls.length, 0);
    w.start();
    assert.equal(await w.check(), null);
    assert.deepEqual(calls, [REPO]);
  });
  test('two events within 3 s = one call; after 3 s the next one goes through', async () => {
    const { now, calls, w } = setup({ authorized: false });
    w.start();
    await w.check(); now.tick(1500); await w.check();
    assert.equal(calls.length, 1);
    now.tick(1600); await w.check();
    assert.equal(calls.length, 2);
  });
  test('mutant: without the 3 s limit the second event calls again', async () => {
    const m = mutant('notoken', "(lastCall !== null && t - lastCall < STATUS_GAP_MS)", "false");
    const calls = [];
    const w = m.createCopilotWatch({ api: { copilotStatus: async () => { calls.push(1); return { authorized: false }; } }, repo: REPO, now: () => 5 });
    w.start(); await w.check(); await w.check();
    assert.equal(calls.length, 2);
  });
  test('after 10 minutes no call at all', async () => {
    const { now, calls, w } = setup({ authorized: false });
    w.start();
    now.tick(NT.STATUS_WINDOW_MS + 1);
    assert.equal(await w.check(), null);
    assert.equal(calls.length, 0);
    const edge = setup({ authorized: false }); edge.w.start(); edge.now.tick(NT.STATUS_WINDOW_MS);
    await edge.w.check();
    assert.equal(edge.calls.length, 1, 'exactly 10 minutes is still inside');
  });
  test('authorized:true -> the "allowed" note and no more calls', async () => {
    const { now, calls, w } = setup({ authorized: true });
    w.start();
    assert.equal(await w.check(), 'notoken.copilot.allowed');
    now.tick(10_000);
    assert.equal(await w.check(), null);
    assert.equal(calls.length, 1);
  });
  test('404 / 401 / 403 give the known notes; a network error or a 502 changes nothing and the check may be repeated', async () => {
    const err = (status) => Object.assign(new Error('x'), { status });
    for (const [st, note] of [[404, 'notoken.copilot.off'], [401, 'notoken.copilot.signin'], [403, 'notoken.copilot.denied']]) {
      const { w } = setup(err(st)); w.start();
      assert.equal(await w.check(), note, String(st));
    }
    for (const bad of [new Error('network'), err(502), { authorized: 'yes' }]) {
      const { now, calls, w } = setup(bad); w.start();
      assert.equal(await w.check(), null);
      now.tick(3100); await w.check();
      assert.equal(calls.length, 2);
    }
  });
  test('a call in flight blocks another one; start() again (a second click) restarts the window', async () => {
    let release;
    const calls = [];
    const now = clock();
    const w = NT.createCopilotWatch({ api: { copilotStatus: () => { calls.push(1); return calls.length === 1 ? new Promise((r) => { release = r; }) : Promise.resolve({ authorized: false }); } }, repo: REPO, now });
    w.start();
    const first = w.check();
    now.tick(5000);
    assert.equal(await w.check(), null);
    release({ authorized: true });
    assert.equal(await first, 'notoken.copilot.allowed');
    assert.equal(calls.length, 1);
    now.tick(NT.STATUS_WINDOW_MS + 1); w.start();
    now.tick(10); // a second click restarts the 10-minute window; the previous result ("allowed") is forgotten
    assert.equal(await w.check(), null);
    assert.equal(calls.length, 2, 'the restarted watch asks again');
  });
  test('the API client sends GET /api/copilot/status?repo= with the Bearer session; the demo API answers', async () => {
    const A = wiz('api');
    const seen = [];
    const api = A.createApi({ base: 'https://api.example.test', fetch: async (u, init) => { seen.push([String(u), init.method, init.headers.Authorization]); return { ok: true, status: 200, json: async () => ({ authorized: true }) }; }, storage: { getItem: () => 'sess', setItem() {}, removeItem() {} } });
    assert.deepEqual(await api.copilotStatus(REPO), { authorized: true });
    assert.deepEqual(seen, [[`https://api.example.test/api/copilot/status?repo=${encodeURIComponent(REPO)}`, 'GET', 'Bearer sess']]);
    assert.deepEqual(await A.createDemoApi({}).copilotStatus(REPO), { authorized: false });
  });
  test('render: the button is disabled and says Allowed once the permission arrived', () => {
    const st = { ...M.initialState('en'), screen: 'ai', login: 'jana', project: { name: 'muj-obchod', lookup: {}, waiting: false }, ai: { choice: 'copilot', window: 'day' }, copilotAllowed: true, notokenNote: 'notoken.copilot.allowed' };
    const out = R.render(st, cat.en, { loginUrl: '/api/login', claudeUrl: 'https://claude.ai/new', backendUrl: 'https://api.example.test', aiSoon: [] });
    assert.match(out, /data-action="copilot-authorize" disabled>Allowed</);
    assert.ok(out.includes('Copilot assignment is allowed.'));
  });
  test('app.js calls the check on focus and on visible, and stays within 350 lines', () => {
    const src = source('js/app.js');
    assert.match(src, /addEventListener\('focus', function \(\) \{ kickLookup\(\); checkCopilot\(\); \}\)/);
    assert.match(src, /visibilityState === 'visible'\) \{ kickLookup\(\); checkCopilot\(\); \}/);
    assert.ok(src.split('\n').length <= 350);
  });
});
