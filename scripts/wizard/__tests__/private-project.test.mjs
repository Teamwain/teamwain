// T99b (#1035): a new project is private from the first click, and every later screen counts with it.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { json, wiz } from './helpers.mjs';

const M = wiz('model');
const R = wiz('render');
const cfg = json('wizard/config.json');
const steps = ['repo', 'issue', 'install', 'ai'].map((id) => ({ id, state: 'done' }));
const page = (lang, screen, project, extra = {}) => R.render({ ...M.initialState(lang), login: 'jana', screen, project: { ...M.initialState(lang).project, name: 'my-shop', ...project }, ...extra }, json(`locales/${lang}/wizard.json`), cfg);

test('before the click the person hears who will see the project and what it costs; after it nothing claims that the project does not exist yet', () => {
  for (const lang of M.LANGS) {
    const dict = json(`locales/${lang}/wizard.json`);
    const html = page(lang, 'project', { lookup: null, waiting: true });
    assert.ok(html.includes(R.esc(dict['project.step1.text'])), lang);
    assert.match(dict['project.step1.text'], /GitHub[^]*Public/, `${lang}: how to choose the other one`);
    assert.ok(html.includes(R.esc(dict['project.waiting.repo'])), lang);
    assert.match(dict['project.waiting.repo'], /2/, `${lang}: goes on with step 2`);
  }
});

test('once the project exists the page says what it really is, and nothing about creating it; unknown = no claim', () => {
  for (const lang of M.LANGS) {
    const dict = json(`locales/${lang}/wizard.json`);
    const says = (lookup) => { const html = page(lang, 'project', { lookup, waiting: true }); return ['project.step1.text', 'project.waiting.repo', 'project.publicNote', 'project.privateWarning'].map((k) => html.includes(R.esc(dict[k]))); };
    assert.deepEqual(says({ exists: true, private: false }), [false, false, true, false], lang);
    assert.deepEqual(says({ exists: true, private: true }), [false, false, false, true], lang);
    assert.deepEqual(says({ exists: true }), [false, false, false, false], lang);
    assert.deepEqual(says(null), [true, true, false, false], lang);
    assert.deepEqual(says({ exists: false, private: false }), [true, true, false, false], lang);
  }
});

test('the button to the overview page is not offered for a private project; a public or an unknown one keeps it', () => {
  for (const lang of M.LANGS) {
    const dict = json(`locales/${lang}/wizard.json`);
    const html = (look) => page(lang, 'building', { lookup: look }, { progress: { steps, pulpitUrl: 'https://jana.github.io/my-shop/teamwain/' } });
    const secret = html({ exists: true, private: true });
    assert.ok(!secret.includes('jana.github.io') && secret.includes(R.esc(dict['building.pulpit.private'])), lang);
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
