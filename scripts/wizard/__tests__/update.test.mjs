// The card "There is a new version of Teamwain" (wizard/js/update.js): who may announce it, who gets the button, and what the message allows.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { UPDATE_LABEL } from '#core/update/constants.mjs';
import { updateIssue } from '#core/update/plan.mjs';
import { answerLink } from '#core/connections/wizard-app.mjs';
import { json, wiz, stepsCfg } from './helpers.mjs';

const UP = wiz('update'), PD = wiz('plan-desk'), PL = wiz('plan'), M = wiz('model'), R = wiz('render'), LANGS = wiz('langs').LANGS;
const cat = Object.fromEntries(LANGS.map((l) => [l, json(`locales/${l}/wizard.json`)])), cfg = { ...stepsCfg(), backendUrl: 'https://worker.example.test', loginUrl: '/api/login' };
const bot = { login: 'github-actions[bot]', type: 'Bot' }, body = (tag) => updateIssue({ repo: 'jana/proj', branch: 'main', release: { tag, url: '', body: '' }, current: 'v0.12.0', outdated: [], lang: 'cs' }).body;
const notice = (over = {}) => ({ number: 9, state: 'open', user: bot, body: body('v0.13.0'), ...over }), update = { version: 'v0.13.0', url: 'https://github.com/jana/proj/issues/9' };
const page = (plan, more = {}, lang = 'cs') => {
  const s = { ...M.initialState(lang), screen: 'building', login: 'jana', handover: true, lang, ai: { choice: 'claude', window: 'always' }, ...more };
  Object.assign(s.project, { name: 'proj', finished: true, lookup: { private: false, scope: 'selected' } });
  s.progress = { steps: ['repo', 'issue', 'install', 'ai'].map((id) => ({ id, state: 'done' })), pulpitUrl: 'https://jana.github.io/proj/teamwain/' };
  s.plan = { ...PL.fresh?.(M.refOf(s, 'proj')), ref: M.refOf(s, 'proj'), at: 'none', said: '', answers: [], note: '', folds: [], ...plan };
  return R.render(s, cat[lang], cfg);
};

describe('the notice', () => {
  test('the real text of the weekly run is read; the label is the same', () => {
    assert.equal(UP.LABEL, UPDATE_LABEL);
    assert.deepEqual(UP.read([notice()], 'jana/proj'), update);
    assert.deepEqual(UP.read([notice(), notice({ number: 12, body: body('v0.14.2') })], 'jana/proj'), { version: 'v0.14.2', url: 'https://github.com/jana/proj/issues/12' });
  });
  test('not from a person, not closed, not a pull request, not without the mark, not a version without the guide', () => {
    for (const over of [{ user: { login: 'eva', type: 'User' } }, { user: { login: 'other[bot]', type: 'Bot' } }, { state: 'closed' }, { pull_request: {} }, { body: 'v0.13.0' }, { body: '<!-- teamwain-update v1 for=v0.13.0"><b> -->' }, { body: body('v0.12.9') }]) assert.equal(UP.read([notice(over)], 'jana/proj'), null, JSON.stringify(over));
    for (const v of ['v0.13.0', 'v0.20.0', 'v1.0.0']) assert.ok(UP.read([notice({ body: body(v) })], 'jana/proj'), v);
    assert.equal(UP.read(null, 'jana/proj'), null);
  });
  test('the desk brings it with the plan, and a trouble with it changes nothing', async () => {
    const answer = async (issues) => {
      const fetch = async (url) => {
        const path = String(url).replace('https://api.github.com', ''), list = path.includes(encodeURIComponent(UPDATE_LABEL)) ? issues : [];
        return new Response(JSON.stringify(list ?? { message: 'no' }), { status: list ? 200 : 500 });
      };
      return PD.createDesk({ api: () => ({ handover: async () => ({ token: 't' }), endHandover: async () => null }), repo: () => 'jana/proj', login: () => 'jana', fetch }).plan('proj');
    };
    assert.deepEqual((await answer([notice()])).update, update);
    assert.ok(!('update' in await answer([])));
    const broken = await answer(null);
    assert.equal(broken.state, 'none'); assert.ok(!('update' in broken));
  });
});

test('the page stays signed in while an update waits, so it sees that it is done', async () => {
  for (const [more, ends] of [[{}, 1], [{ update }, 0]]) {
    const state = { ...M.initialState('cs'), ai: { choice: 'claude' } }; let over = 0;
    const P = PL.create({ state, api: () => ({ plan: async () => ({ state: 'done', number: 5, url: '', steps: { at: 'done', list: [{ number: 6, title: 'a', text: 't', url: 'https://github.com/jana/proj/issues/6', since: 0, state: 'done' }], why: '', change: '', part: null }, ...more }) }), ref: () => 'proj', paint() {}, signedIn: () => true, signedOut() {}, over: () => { over += 1; }, visible: () => true });
    await P.look(); P.stop?.(); assert.equal(over, ends);
  }
});

test('CH45: a visit whose sign-in only waits for the plan learns from GitHub that the project is private', async () => {
  const fetch = async (url) => { const path = String(url).replace('https://api.github.com', ''); return new Response(JSON.stringify(path === '/repos/jana/proj' ? { private: true } : []), { status: 200 }); };
  const now = await PD.createDesk({ api: () => ({ handover: async () => ({ token: 't' }), endHandover: async () => null }), repo: () => 'jana/proj', login: () => 'jana', fetch }).plan('proj');
  assert.equal(now.isPrivate, true);
  const state = { ...M.initialState('cs'), visit: true, ai: { choice: 'claude' } }; state.project.lookup = null; let asked = 0;
  const P = PL.create({ state, api: () => ({ plan: async () => now }), ref: () => 'proj', paint() {}, signedIn: () => true, signedOut() {}, learn: async () => { asked += 1; return false; }, visible: () => true });
  await P.look(); await new Promise((r) => setTimeout(r, 5)); assert.deepEqual([state.project.lookup.private, asked, state.plan.blind], [true, 1, false]);
});

describe('the card', () => {
  test('one button opens Claude with the whole message, in every language', () => {
    for (const l of LANGS) {
      const html = page({ update }, {}, l), href = /id="teamwain-update".*?<a [^>]*href="([^"]+)"/s.exec(html)?.[1].replaceAll('&amp;', '&'), q = new URL(href).searchParams.get('q');
      assert.equal(new URL(href).origin, 'https://claude.ai', l);
      assert.ok(q.includes('jana/proj') && q.split('v0.13.0').length === 3 && q.includes('`docs/update-with-claude.md`') && q.includes('github.com/teamwain/teamwain') && !/[{}]/.test(q), `${l}: ${q}`);
      assert.ok(html.includes(R.esc(cat[l]['update.go'])), l);
    }
  });
  test('it is there once, and not without a notice, for another project, or with a made-up one', () => {
    assert.equal(page({ update }).split('id="teamwain-update"').length, 2);
    for (const plan of [{}, { update: null }, { update, ref: 'eva/other' }, { update: { version: 'v1', url: update.url } }, { update: { version: 'v0.13.0', url: 'https://evil.example/issues/1' } }]) assert.ok(!page(plan).includes('teamwain-update"'), JSON.stringify(plan));
  });
  test('CH67: a project of a company gets the same button, and the message names the project of the company', () => {
    const html = page({ update }, { companies: true, company: 'pekarna' }), href = /id="teamwain-update".*?<a [^>]*href="([^"]+)"/s.exec(html)[1].replaceAll('&amp;', '&'); assert.ok(new URL(href).searchParams.get('q').includes('pekarna/proj'));
  });
  test('another AI gets the way to the notice, never a message for Claude', () => {
    const s = { plan: { ref: 'proj', update }, ai: { choice: 'chatgpt' }, project: { name: 'proj' }, login: 'jana' }, o = { esc: (x) => x, tr: (k) => k, link: (u, c, t) => `${u}|${t}` };
    s.plan.ref = M.refOf(s, 'proj');
    const html = UP.card(s, o, () => 'https://claude.ai/new?q=x');
    assert.ok(html.includes(`${update.url}|update.show`) && !html.includes('claude.ai'));
  });
});

test('the notice leads to the button, only where there is one', () => {
  const text = (wizard) => updateIssue({ repo: 'jana/proj', branch: 'main', release: { tag: 'v0.13.0', url: '', body: '' }, current: 'v0.12.0', outdated: [], lang: 'cs', wizard }).body, link = answerLink({ html_url: 'https://github.com/jana/proj/issues/1' }, { trust: { actors: ['jana'] }, ai: { mode: 'chat-task' } });
  assert.ok(text(link).includes(`(${link})`) && text(link).includes(cat.cs['update.go'])); assert.ok(!text('').includes('start.teamwain.app'));
});

test('the guide names the command that exists, and never lets a refused update be merged', () => {
  const guide = readFileSync(new URL('../../../docs/update-with-claude.md', import.meta.url), 'utf8');
  for (const part of ['bin/teamwain.mjs update --dir .', '**do not merge**', UPDATE_LABEL, '<!-- teamwain-update v1 for=<version> -->', '(`sha`)']) assert.ok(guide.includes(part), part);
});
