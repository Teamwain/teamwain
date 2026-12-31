// T265 (#1599): the wizard promises only the access it really gets, and an access to all projects is said in plain sight. It stops nobody (T125, #1276).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { json, wiz } from './helpers.mjs';

const M = wiz('model'), R = wiz('render');
const cfg = json('wizard/config.json');
const steps = (ai, install) => [['repo', 'done'], ['issue', 'done'], ['install', install], ['ai', ai]].map(([id, state]) => ({ id, state }));
function page(lang, scope, { screen = 'building', ai = 'done', install = 'done', isPrivate = true, choice = 'claude' } = {}) {
  const s = { ...M.initialState(lang), screen, solo: true, login: 'jana', hours: true, ai: { choice, window: '8-18' }, progress: { steps: steps(ai, install), pulpitUrl: '' } };
  s.project = { ...s.project, name: 'my-shop', lookup: { exists: true, appInstalled: true, scope, installationId: 7, private: isPrivate } };
  s.build = { ...s.build, description: 'Sells candles' };
  return R.render(s, json(`locales/${lang}/wizard.json`), cfg);
}
/** The page without everything that is folded. */
const inSight = (html) => { const folded = /<details(?:(?!<details)[\s\S])*?<\/details>/g; let out = html; while (out !== (out = out.replace(folded, ''))); return out; };

test('all projects: the note with the way to narrow it stands outside the folded part, once, on every page of the last step, in every language', () => {
  for (const lang of M.LANGS) {
    const said = R.esc(json(`locales/${lang}/wizard.json`)['project.scopeAll.title']);
    for (const o of [{}, { isPrivate: false }, { ai: 'pending' }, { ai: 'pending', install: 'running' }, { ai: 'pending', choice: 'copilot' }]) {
      const out = page(lang, 'all', o), at = `${lang} ${JSON.stringify(o)}`;
      assert.equal(out.split(said).length, 2, at);
      assert.ok(inSight(out).includes(said), at);
      assert.ok(inSight(out).includes('href="https://github.com/settings/installations/7"'), at);
      assert.ok(!page(lang, 'selected', o).includes(said), at);
    }
  }
});

test('it stops nobody: the way on from the project is open', () => {
  assert.match(page('en', 'all', { screen: 'project' }), /class="btn main" data-action="next"/);
});

test('letting the app in: the access is what is selected on GitHub, nothing narrower is promised (that GitHub preselects this one is no proof, a person can change it)', () => {
  const texts = M.LANGS.map((lang) => json(`locales/${lang}/wizard.json`)['project.step2.text']);
  for (const [i, text] of texts.entries()) { assert.match(text, /Install/, M.LANGS[i]); assert.match(text, /GitHub/, M.LANGS[i]); }
  assert.equal(new Set(texts).size, M.LANGS.length);
  assert.doesNotMatch(texts.join('\n'), /nothing else|k ničemu jinému|auf nichts sonst|rien d'autre|nada más/);
});
