// T85a (#772), review round 1: the four places where a person got stuck. wizard/js/app.js runs in a fake browser, so the wiring of the clicks and inputs is covered too.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { parseAdvisorResult } from '#core/profiles/advisor-result.mjs';
import { LANGUAGES } from '#core/i18n/index.mjs';
import { wiz, json, WIZ, CLOSED_LINKS, stepsCfg, CLOSED_SIDE } from './helpers.mjs';

const M = wiz('model');
const PARAMS = { audience: 'team', devices: ['computer'], distribution: 'link', data: 'shared', offline: 'no', visibility: 'public', has: { mac: false, appleDev: false, googlePlay: false }, budget: '0', native: [] };
const block = (o = {}) => `<!-- teamwain-profile v1 -->\n\`\`\`json\n${JSON.stringify({ schema: 'teamwain-profile/1', profile: 'web-auth', params: PARAMS, appName: 'Nakupy', firstWin: 'The list works in the shop', ...o })}\n\`\`\`\n`;
const wait = () => new Promise((r) => setTimeout(r, 20));

/** The signed-in person on the build screen; `clipboard` = the fake one (none: copying throws). */
async function boot(draft = { solo: true, screen: 'project', projectName: 'muj-obchod' }, over = {}) {
  const log = [];
  const on = {};
  const sent = [];
  const node = (id) => ({ id, textContent: '', innerHTML: '', setAttribute() {}, getAttribute() { return null; }, addEventListener() {}, querySelector() { return null; }, contains() { return false; }, closest: () => ({ scrollIntoView: (o) => log.push(`scroll ${id} ${o.block}`) }), focus: () => log.push(`focus ${id}`), select: () => log.push(`select ${id}`) });
  const root = node('app');
  root.addEventListener = (type, fn) => { on[type] = fn; };
  root.querySelector = (s) => (s === '#f-description' && root.innerHTML.includes('id="f-description"') ? node('f-description') : null);
  const api = { loginUrl: () => '/login', startUrl: () => '/start', hasSession: () => true, closing: () => false, me: async () => ({ login: 'jana' }), lookup: async () => ({ exists: true, appInstalled: true, scope: 'selected' }), createProject: async (n, a) => { sent.push(a); return {}; }, progress: async () => ({ steps: [] }), ...over };
  const win = { WizardModel: M, WizardLangs: wiz('langs'), WizardPages: wiz('pages'), WizardConnections: CLOSED_LINKS, WizardSide: CLOSED_SIDE, WizardDefaults: wiz('defaults'), WizardPlan: wiz('plan'), WizardOffice: wiz('office'), WizardSky: wiz('sky'), WizardDraft: wiz('draft'), WizardProject: wiz('project'), WizardOwner: wiz('owner'), WizardMake: wiz('make'), WizardRender: wiz('render'), WizardApi: { createApi: () => api }, WizardAdvisor: { createAdvisor: () => wiz('advisor').createAdvisor(async () => ({ parseAdvisorResult })) }, WizardNoToken: wiz('notoken'), WizardServer: wiz('server'), WizardIdeas: wiz('ideas'), WizardBuild: wiz('build'), WizardInvite: wiz('invite'), location: { hash: '', pathname: '/', search: '' }, history: { replaceState() {} }, addEventListener() {}, scrollTo() {}, sessionStorage: { getItem: () => JSON.stringify(draft), setItem() {}, removeItem() {} } };
  const doc = { getElementById: (id) => (id === 'app' ? root : id === 'advisor-message' && !root.innerHTML.includes('id="advisor-message"') ? null : node(id)), querySelectorAll: () => [], addEventListener() {}, documentElement: {}, activeElement: null, title: '' };
  const fetchStub = async (u) => ({ ok: true, json: async () => (u === 'config.json' ? stepsCfg() : json(u)) });
  runInNewContext(readFileSync(join(WIZ, 'js', 'app.js'), 'utf8'), { window: win, document: doc, fetch: fetchStub, navigator: { language: 'en' }, Intl, setTimeout, setInterval: () => 1, clearInterval() {}, Date, String, Array, Object, JSON, Math });
  await wait();
  const click = async (action, attr) => { on.click({ target: { closest: () => ({ getAttribute: (n) => (n === 'data-action' ? action : attr) }) } }); await wait(); };
  const input = async (name, value, type = 'input') => { on[type]({ type, target: { type: name === 'description' ? 'textarea' : 'radio', value, checked: true, getAttribute: () => name } }); await wait(); };
  /** What would be sent: the project is ready, so the last step starts the installation by itself. */
  const send = async () => {
    await click('next'); await click('next');
    assert.ok(sent.length, 'the installation was started');
    return parseAdvisorResult(sent.at(-1).advisor).result;
  };
  if (draft.screen !== 'look') assert.match(root.innerHTML, /id="f-description"/, 'a draft without an idea opens on the first step');
  log.length = 0;
  return { log, root, click, input, send, sent };
}

describe('1: "Continue" with an empty field', () => {
  test('the field is focused and brought into view', async () => {
    const p = await boot();
    await p.click('next');
    assert.match(p.root.innerHTML, /id="err-description"/);
    assert.deepEqual(p.log, ['focus f-description', 'scroll f-description start']);
  });
});

describe('2: copying fails', () => {
  test('the message is shown in a readonly field and selected', async () => {
    const p = await boot();
    assert.doesNotMatch(p.root.innerHTML, /id="advisor-message"/);
    await p.click('copy-advisor');
    assert.match(p.root.innerHTML, /<textarea id="advisor-message" class="notoken-text" readonly/);
    assert.deepEqual(p.log, ['focus advisor-message', 'select advisor-message']);
    for (const l of LANGUAGES) assert.ok(json(`locales/${l}/wizard.json`)['build.advisor.copyFail'].length, l);
    assert.match(json('locales/cs/wizard.json')['build.advisor.copyFail'], /Text je označený, zkopírujte ho ručně/);
  });
});

describe('3: a pasted result without a first success', () => {
  const ok = json('locales/en/wizard.json')['build.paste.ok'];
  const need = json('locales/en/wizard.json')['build.paste.needText'];
  test('the text the person had stays', async () => {
    const p = await boot();
    await p.input('description', 'My shopping list');
    await p.input('description', block({ firstWin: undefined }));
    assert.match(p.root.innerHTML, />My shopping list<\/textarea>/);
    const r = await p.send();
    assert.deepEqual([r.firstWin, r.appName], ['My shopping list', 'Nakupy']);
  });
  test('with no text at all the person is asked for a sentence and no success is claimed', async () => {
    const p = await boot();
    await p.input('description', block({ firstWin: undefined }));
    assert.ok(p.root.innerHTML.includes(need));
    assert.ok(!p.root.innerHTML.includes(ok));
    await p.input('description', 'Shopping list');
    assert.equal((await p.send()).appName, 'Nakupy', 'the added sentence keeps the result');
  });
});

describe('4: what the person changes on the screen holds', () => {
  const pasted = async () => { const p = await boot(); await p.input('description', block()); return p; };
  test('an untouched or slightly edited result is sent as it came', async () => {
    const p = await pasted();
    await p.input('description', 'The list works in the big shop');
    const r = await p.send();
    assert.deepEqual([r.appName, r.profile, r.params.audience], ['Nakupy', 'web-auth', 'team']);
  });
  test('a changed answer: the answers on the screen are sent', async () => {
    for (const [name, value] of [['audience', 'me'], ['devices', 'phone'], ['data', 'none'], ['kind', 'tool']]) {
      const p = await pasted();
      await p.input(name, value, 'change');
      const r = await p.send();
      assert.equal(r.profile, name === 'kind' ? 'python-data' : 'web-pwa', name);
      assert.deepEqual(r.params.devices, name === 'devices' ? ['iphone', 'android'] : ['computer'], name);
      assert.equal(r.params.audience, name === 'audience' ? 'me' : 'team', name);
      assert.equal(r.params.data, name === 'data' ? 'none' : 'shared', name);
    }
  });
  test('a deleted or wholly replaced description drops the result and its name', async () => {
    for (const steps of [['', 'A quiz about birds'], ['A quiz about birds']]) {
      const p = await pasted();
      for (const text of steps) await p.input('description', text);
      const r = await p.send();
      assert.deepEqual([r.appName, r.profile, r.firstWin], ['muj-obchod', 'web-pwa', 'A quiz about birds'], String(steps.length));
    }
  });
});

describe('T85b (#776): a draft of the older wizard (with the removed look step)', () => {
  test('the project was ready, so it opens on the last step and the installation starts with what the person had chosen', async () => {
    const p = await boot({ solo: true, screen: 'look', projectName: 'muj-obchod', look: { mode: 'colors', primary: '#123456' }, build: { kind: 'web', description: 'My shop' } });
    assert.match(p.root.innerHTML, /id="screen-building"/);
    assert.equal(p.sent.length, 1);
    assert.equal(parseAdvisorResult(p.sent[0].advisor).result.firstWin, 'My shop');
  });
});

describe('5 (T83a): the installation already started (409 `already-started`)', () => {
  const refuse = async () => { throw Object.assign(new Error('409'), { status: 409, code: 'already-started' }); };
  const run = async (mark) => {
    const p = await boot(undefined, { createProject: refuse, progress: async () => ({ steps: [{ id: 'repo', state: 'done' }, { id: 'issue', state: 'done' }, { id: 'install', state: 'running' }, { id: mark, state: 'pending' }] }) });
    await p.input('description', 'My shopping list');
    await p.click('next'); await p.click('next');
    return p;
  };
  test('with another AI: no way to Claude, one sentence and the way to a new project', async () => {
    const p = await run('secret');
    for (const l of LANGUAGES) assert.ok(json(`locales/${l}/wizard.json`)['err.otherAi'], l);
    assert.ok(p.root.innerHTML.includes(wiz('render').esc(json('locales/en/wizard.json')['err.otherAi'])));
    assert.doesNotMatch(p.root.innerHTML, /retry-finish|data-action="finish|claude\.ai\/new/);
    await p.click('new-project');
    assert.match(p.root.innerHTML, /id="screen-project"/);
    assert.doesNotMatch(p.root.innerHTML, /muj-obchod/);
  });
  test('with Claude (a second press): the progress screen as before', async () => {
    const p = await run('ai');
    assert.match(p.root.innerHTML, /id="screen-building"/);
  });
  test('the state cannot be read right now: the progress screen, never "nothing is set up yet"', async () => {
    const p = await boot(undefined, { createProject: refuse, progress: async () => { throw Object.assign(new Error('502'), { status: 502 }); } });
    await p.input('description', 'My shopping list');
    await p.click('next'); await p.click('next');
    assert.match(p.root.innerHTML, /id="screen-building"/);
    assert.ok(!p.root.innerHTML.includes(wiz('render').esc(json('locales/en/wizard.json')['ai.finish.failed'])));
  });
  test('a finished project: the success screen stays although that answer ended the sign-in', async () => {
    let calls = 0;
    const progress = async () => {
      calls += 1;
      if (calls > 1) throw Object.assign(new Error('401'), { status: 401 });
      return { steps: ['repo', 'issue', 'install', 'ai'].map((id) => ({ id, state: 'done' })), pulpitUrl: 'https://jana.github.io/muj-obchod/teamwain/' };
    };
    const p = await boot(undefined, { createProject: refuse, progress });
    await p.input('description', 'My shopping list');
    await p.click('next'); await p.click('next');
    assert.equal(calls, 1, 'nothing more is asked, the sign-in is over');
    assert.match(p.root.innerHTML, /id="screen-building"/);
    assert.match(p.root.innerHTML, /href="https:\/\/jana\.github\.io\/muj-obchod\/teamwain\/"/);
    assert.ok(p.root.innerHTML.includes(wiz('render').esc(json('locales/en/wizard.json')['building.done.title'])));
  });
});
