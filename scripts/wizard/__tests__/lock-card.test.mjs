// T88d (#823): the card "Lock the main branch" on the last screen of the wizard: when it shows, where its two buttons go, in every language.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { json, mutant, wiz } from './helpers.mjs';

const M = wiz('model');
const steps = (install, ai = 'done') => ['repo', 'issue'].map((id) => ({ id, state: 'done' })).concat({ id: 'install', state: install }, { id: 'ai', state: ai });
const screen = (R, { install = 'done', ai = 'done', look = { private: false }, lang = 'en' } = {}) => {
  const s = { ...M.initialState(lang), screen: 'building', login: 'jana', progress: { steps: steps(install, ai), pulpitUrl: '' } };
  s.project = { ...s.project, name: 'my-shop', lookup: look };
  return R.render(s, json(`locales/${lang}/wizard.json`), json('wizard/config.json'));
};
const R = wiz('render');

test('after the installation of a public project: the file to download and the rules page of the project, in every language', () => {
  for (const lang of M.LANGS) {
    const html = screen(R, { lang });
    const dict = json(`locales/${lang}/wizard.json`);
    for (const k of ['title', 'text', 'step1', 'step2', 'step3', 'file', 'open']) assert.ok(html.includes(R.esc(dict[`building.lock.${k}`])), `${lang}: ${k}`);
    assert.match(html, /<a class="ghost btn" download="main-lock\.json" href="data:application\/json/);
    assert.ok(html.includes('href="https://github.com/jana/my-shop/settings/rules"'), lang);
  }
});

test('not before the installation is done (it still writes into the branch), not while Claude is being connected (one thing at a time), not for a private project; step 2 says that in advance', () => {
  for (const o of [{ install: 'running' }, { install: 'failed' }, { ai: 'pending' }, { look: { private: true } }]) assert.doesNotMatch(screen(R, o), /main-lock\.json/, JSON.stringify(o));
  for (const [lang, word] of [['cs', /zamknout hlavní větev[\s\S]*nech projekt soukromý a zvaž placený GitHub/], ['en', /cannot be locked[\s\S]*keep the project private and consider a paid GitHub/], ['de', /nicht sperren[\s\S]*lass das Projekt privat/]]) assert.match(json(`locales/${lang}/wizard.json`)['project.privateWarning'], word);
  for (const lang of M.LANGS) assert.match(json(`locales/${lang}/wizard.json`)['project.privateWarning'], /Settings → Rules → Rulesets/, `${lang}: with a paid GitHub the lock can be switched on, and where`);
  const deps = Object.fromEntries(['model', 'notoken', 'server', 'budget', 'build', 'claude-steps', 'invite'].map((n) => [n, wiz(n)]));
  assert.match(screen(mutant('render', 'if (!installed || !url ||', 'if (!url ||', deps), { install: 'running' }), /main-lock\.json/, 'the test would notice');
});

test('no link for an owner or a name that is not one', () => {
  for (const [o, n] of [['', 'x'], ['a/b', 'x'], ['jana', '../x'], ['jana', '']]) assert.equal(M.lockUrl(o, n), '');
});
