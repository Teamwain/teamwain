// T99b (#1035): a new project is private from the first click, and every later screen counts with it.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { json, wiz } from './helpers.mjs';

const M = wiz('model');
const R = wiz('render');
const cfg = json('wizard/config.json');
const steps = ['repo', 'issue', 'install', 'ai'].map((id) => ({ id, state: 'done' }));
const page = (lang, screen, project, extra = {}) => R.render({ ...M.initialState(lang), solo: true, login: 'jana', screen, project: { ...M.initialState(lang).project, name: 'my-shop', ...project }, ...extra }, json(`locales/${lang}/wizard.json`), cfg);

test('before the click the person hears that the project is private; after it the page says how to go on, and claims nothing it cannot see', () => {
  for (const lang of M.LANGS) {
    const dict = json(`locales/${lang}/wizard.json`);
    assert.ok(page(lang, 'project', { lookup: null }).includes(R.esc(dict['project.lead'])), `${lang}: our server makes it (T125)`);
    assert.ok(page(lang, 'project', { lookup: null, byHand: true }).includes(R.esc(dict['project.step1.text'])), `${lang}: the old way`);
    const html = page(lang, 'project', { lookup: null, waiting: true, byHand: true });
    assert.ok(html.includes(R.esc(dict['project.waiting.repo'])) && !html.includes('✓'), lang);
    assert.match(dict['project.waiting.repo'], /2/, `${lang}: goes on with step 2`);
  }
});

test('what the project really is: a public one is said on every page, the limits of a private one before the start and in the settings at the end; unknown = no claim', () => {
  const ready = { exists: true, fromTemplate: true, appInstalled: true, scope: 'selected' };
  for (const lang of M.LANGS) {
    const dict = json(`locales/${lang}/wizard.json`);
    const notes = (html) => ['project.publicNote', 'project.privateWarning'].map((k) => html.includes(R.esc(dict[k])));
    const says = (lookup) => notes(page(lang, 'project', { lookup, waiting: true }));
    assert.deepEqual([says({ exists: true, private: false }), says({ ...ready, private: false }), says({ ...ready, private: true })], [[true, false], [true, false], [false, true]], lang);
    assert.deepEqual([says(ready), says(null), says({ exists: false, private: false })], [[false, false], [false, false], [false, false]], lang);
    for (const list of [steps, steps.map((s) => (s.id === 'ai' ? { ...s, state: 'pending' } : s))]) assert.deepEqual(notes(page(lang, 'building', { lookup: { ...ready, private: false } }, { progress: { steps: list, pulpitUrl: '' } })), [true, false], lang);
    assert.deepEqual(notes(page(lang, 'building', { lookup: { ...ready, private: true } }, { progress: { steps, pulpitUrl: '' } })), [false, true], lang);
  }
});

test('the button to the overview page is not offered for a private project; a public or an unknown one keeps it', () => {
  for (const lang of M.LANGS) {
    const dict = json(`locales/${lang}/wizard.json`);
    const html = (look) => page(lang, 'building', { lookup: look }, { progress: { steps, pulpitUrl: 'https://jana.github.io/my-shop/teamwain/' } });
    const secret = html({ exists: true, private: true });
    assert.ok(!secret.includes('jana.github.io') && secret.includes(R.esc(dict['building.pulpit.private'])) && secret.includes('href="https://github.com/jana/my-shop/issues"'), `${lang}: the way leads into the project`);
    for (const look of [{ exists: true, private: false }, null]) assert.ok(html(look).includes('https://jana.github.io/my-shop/teamwain/'), lang);
  }
});

test('the installation hears whether the project is private: what GitHub says wins, else private', () => {
  const visibility = (lookup, more = {}) => {
    const s = { ...M.initialState('en'), ...more };
    s.project = { ...s.project, name: 'my-shop', lookup };
    s.build = { ...s.build, name: 'Shop', kind: 'tool' };
    return JSON.parse(/```json\n([^]*?)\n```/.exec(M.advisorBlock(s))[1]).params.visibility;
  };
  assert.deepEqual([visibility(null), visibility({ exists: false, private: false }), visibility({ exists: true, private: true }), visibility({ exists: true, private: false })], ['private', 'private', 'private', 'public']);
});

test('the first page of a new project does not advise a public one against the wizard', () => {
  for (const lang of ['cs', 'en', 'de']) {
    const text = readFileSync(new URL(`../../../templates/template-repo/README.${lang}.md`, import.meta.url), 'utf8');
    assert.match(text, /\*\*Private\*\*/, lang);
    assert.doesNotMatch(text, /recommend a public|Doporučujeme veřejn|empfehlen ein öffentlich/i, lang);
  }
});

test('T123: GitHub does not send the person back after it made the project: the page says so before the click, and the page they land on leads back', () => {
  const texts = new Set();
  for (const lang of M.LANGS) {
    const dict = json(`locales/${lang}/wizard.json`);
    assert.match(dict['project.step1.text'], /Create repository[^]*GitHub[^]*$/, lang); assert.ok(dict['project.step1.text'].lastIndexOf('GitHub') > dict['project.step1.text'].indexOf('Create repository'), `${lang}: the way back stands after the click`);
    assert.ok(dict['project.tab'].startsWith('▶ ') && dict['project.tab'].length <= 25, `${lang}: a tab is narrow`); texts.add(dict['project.tab']);
  }
  assert.equal(texts.size, M.LANGS.length);
  for (const lang of ['cs', 'en', 'de']) {
    const text = readFileSync(new URL(`../../../templates/template-repo/README.${lang}.md`, import.meta.url), 'utf8');
    assert.match(text.split('\n').slice(0, 4).join('\n'), /^# [^\n]+\n\n> \*\*[^\n]*\*\*\[[^\]]+\]\(https:\/\/start\.teamwain\.app\)\*\*/, `${lang}: the first thing on the page`);
  }
});
