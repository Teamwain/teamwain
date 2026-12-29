// T85h (#1101): an app from the wizard really goes live: what the wizard sends, the card "Show your app to the world", and when it ticks itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pagesUrl } from '#core/ui/status.mjs';
import { parseIssueForm } from '#core/setup/issue-form.mjs';
import { normalizeAnswers } from '#core/setup/answers.mjs';
import { checkAnswers, issueBody } from '../../../worker/src/input.mjs';
import { json, mutant, source, wiz } from './helpers.mjs';

const M = wiz('model'), P = wiz('pages'), R = wiz('render');
const SETTINGS = 'https://github.com/jana/my-shop/settings/pages';
const steps = (ai, install = 'done') => [['repo', 'done'], ['issue', 'done'], ['install', install], ['ai', ai]].map(([id, state]) => ({ id, state }));
function state({ kind = 'web', ai = 'done', install = 'done', look = { private: false }, lang = 'en', ...more } = {}) {
  const s = { ...M.initialState(lang), screen: 'building', login: 'jana', progress: { steps: steps(ai, install), pulpitUrl: '' }, ...more };
  s.project = { ...s.project, name: 'my-shop', lookup: look };
  s.build = { ...s.build, kind, description: 'Sells candles' };
  return s;
}
const html = (s, render = R) => render.render(s, json(`locales/${s.lang}/wizard.json`), json('wizard/config.json'));

test('a web and a mobile app ask for Pages, a tool does not; both values travel to the installation unchanged', () => {
  for (const [kind, deploy] of [['web', 'pages'], ['app', 'pages'], ['tool', 'none']]) {
    const sent = checkAnswers(M.buildAnswers(state({ kind }))).answers;
    assert.equal(sent.deploy, deploy, kind);
    const read = parseIssueForm(issueBody(sent));
    assert.deepEqual(read.errors, [], kind);
    const { errors, answers } = normalizeAnswers({ ...read.answers, repo: 'jana/my-shop', owner: 'jana' });
    assert.deepEqual([errors, answers.deploy], [[], deploy], kind);
  }
  assert.equal(M.buildAnswers(state()).deploy, 'pages');
  assert.equal(mutant('model', "a.deploy = deployOf(state);", '', { langs: wiz('langs') }).buildAnswers(state()).deploy, 'none', 'the test would notice');
});

test('a pasted advice decides by its profile: a native app has nothing to put on Pages, until the person picks another card', () => {
  const advisorResult = { profile: 'expo', params: { kind: 'app' }, appName: 'Shop' };
  assert.equal(M.deployOf(state({ kind: 'app', advisorResult })), 'none');
  assert.equal(M.deployOf(state({ kind: 'web', advisorResult })), 'pages');
  assert.equal(M.deployOf(state({ kind: 'web', advisorResult: { profile: 'web-auth', params: { kind: 'app' }, appName: 'Shop' } })), 'pages');
});

test('after the AI is connected the card names the page and the one choice, in every language', () => {
  for (const lang of M.LANGS) {
    const dict = json(`locales/${lang}/wizard.json`), out = html(state({ lang }));
    for (const k of ['title', 'text', 'open', 'done']) assert.ok(out.includes(R.esc(dict[`building.pages.${k}`])), `${lang}: ${k}`);
    assert.ok(out.includes(`href="${SETTINGS}"`) && out.includes('data-action="open-pages"') && out.includes('data-action="pages-done"'), lang);
    assert.match(dict['building.pages.text'], /Source[^]*GitHub Actions|GitHub Actions[^]*Source/, lang);
    assert.doesNotMatch(out, /class="btn main/, `${lang}: nothing the person has to do`);
    assert.match(out, /<details class="help" id="project-more" open>/, `${lang}: a public project: unfolded`);
    assert.match(html(state({ lang, look: { private: true } })), /<details class="help" id="project-more">/);
  }
});

test('no card before the AI is connected, before the installation is done, or for a tool', () => {
  for (const o of [{ ai: 'pending' }, { install: 'running', ai: 'pending' }, { install: 'failed' }, { install: 'running', ai: 'pending', aiExpired: true }, { kind: 'tool' }]) assert.ok(!html(state(o)).includes('settings/pages'), JSON.stringify(o));
});

test('a private project hears the price and who will see the page BEFORE the button, and the way without it; a public one does not', () => {
  for (const lang of M.LANGS) {
    const text = R.esc(json(`locales/${lang}/wizard.json`)['building.pages.private']);
    assert.match(text, /GitHub[^]*README/, lang);
    for (const look of [{ private: true }, null]) {
      const out = html(state({ lang, look }));
      assert.ok(out.includes(text) && out.indexOf(text) < out.indexOf(SETTINGS), lang);
    }
    assert.ok(!html(state({ lang })).includes(text), lang);
  }
});

test('after a reload the marks are back: a ticked card stays ticked, and what was sent decides, not the forgotten advice', () => {
  const reload = (s) => { const n = state({ kind: s.build.kind }); P.fromDraft(n, JSON.parse(JSON.stringify(P.toDraft(s)))); return n; };
  const on = state();
  P.started(on); P.asked(on); P.confirm(on);
  assert.ok(P.isOn(reload(on)) && !html(reload(on)).includes(SETTINGS));
  const native = state({ kind: 'app', advisorResult: { profile: 'expo', params: { kind: 'app' }, appName: 'Shop' } });
  P.started(native);
  assert.ok(!html(reload(native)).includes('settings/pages'), 'a native app has no card');
  const web = state();
  P.started(web);
  assert.ok(html(reload(web)).includes(SETTINGS));
  for (const bad of [undefined, null, 'x', [1, {}, null]]) { const s = state(); P.fromDraft(s, bad); assert.ok(!P.isOn(s) && html(s).includes(SETTINGS)); }
  assert.match(source('js/app.js'), /PG\.started\(state\);[^\n]*\n\s*return MK\.whenReady\(function \(\) \{[^\n]*saveDraft\(\); return api\.createProject/);
});

test('no address before it is switched on; then the address the project really has', () => {
  const s = state();
  assert.ok(!html(s).includes('jana.github.io'));
  P.confirm(s);
  const out = html(s);
  assert.ok(out.includes('href="https://jana.github.io/my-shop/"') && !out.includes(SETTINGS));
  assert.ok(out.includes(R.esc(json('locales/en/wizard.json')['building.pages.on'])));
  s.project.name = 'other';
  assert.ok(!html(s).includes('github.io'), 'another project in the same tab starts from the beginning');
  for (const [login, name] of [['Jana', 'My-Shop'], ['jana', 'jana.github.io'], ['Jana', 'Jana.github.io']]) assert.equal(P.siteUrl({ login, project: { name } }), pagesUrl(`${login}/${name}`));
  for (const [login, name] of [['', 'x'], ['a/b', 'x'], ['jana', '../x']]) assert.deepEqual([P.siteUrl({ login, project: { name } }), P.settingsUrl({ login, project: { name } })], ['', '']);
});

test('it ticks itself only when GitHub says the source is GitHub Actions; any other answer leaves the button', async () => {
  const site = (body, ok = true) => async () => ({ ok, json: async () => body });
  const run = async (answer, check = P.check) => { const s = state(); P.asked(s); return [await check(s, answer), P.isOn(s)]; };
  assert.deepEqual(await run(site({ build_type: 'workflow' })), [true, true]);
  for (const bad of [site({ build_type: 'legacy' }), site({ message: 'Not Found' }, false), site({}), site(null), async () => { throw new Error('offline'); }, () => { throw new Error('blocked'); }]) assert.deepEqual(await run(bad), [false, false]);
  const blind = mutant('pages', "site.build_type !== 'workflow' || ", '', { model: M });
  assert.deepEqual(await run(site({ build_type: 'legacy' }), blind.check), [true, true], 'the test would notice');
});

test('the question carries no sign-in, and is asked only for a public project whose settings the person opened', async () => {
  const calls = [];
  const ask = async (s) => { await P.check(s, async (url, o) => { calls.push([url, o]); return { ok: false }; }); };
  const opened = (o) => { const s = state(o); P.asked(s); return s; };
  for (const s of [state(), opened({ look: { private: true } }), opened({ look: null }), { ...opened(), screen: 'wish' }]) await ask(s);
  assert.equal(calls.length, 0);
  await ask(opened());
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], 'https://api.github.com/repos/jana/my-shop/pages');
  assert.equal(calls[0][1].credentials, 'omit');
  assert.ok(!('Authorization' in calls[0][1].headers));
  const s = opened();
  await P.check(s, async () => { s.project.name = 'other'; return { ok: true, json: async () => ({ build_type: 'workflow' }) }; });
  assert.ok(!s.pagesOn, 'a late answer about another project is dropped');
  assert.match(source('js/app.js'), /addEventListener\('focus', checkPages\); document\.addEventListener\('visibilitychange', checkPages\)/);
});
