// T196 (#1402): doctor says why a weekly walk that is switched on does not walk, and names its workflow when it stayed after the switch went off.
import test from 'node:test';
import assert from 'node:assert/strict';
import { LANGUAGES } from '#core/i18n/index.mjs';
import { checkAppWalk } from '../checks-app-walk.mjs';
import { baseFacts, ids } from './helpers.mjs';

const FILE = 'app-walk.yml';
const OURS = 'jobs:\n  walk:\n    steps:\n      - with:\n          task: app-walk\n';
const facts = (app, { deploy = 'pages', mode = 'chat-task', ...over } = {}) => baseFacts({ workflows: {}, ...over }, (c) => ({ ...c, ...(app ? { app } : {}), adapters: { ...c.adapters, deploy }, ...(mode ? { ai: { mode } } : {}) }));

test('off and not installed, or on and walking: silence', () => {
  assert.deepEqual(checkAppWalk(facts(undefined)), []);
  assert.deepEqual(checkAppWalk(facts({ profile: 'web-pwa', walk: true }, { workflows: { [FILE]: OURS } })), []);
});
test('on, but it does not walk: the reason, in the language of the project', () => {
  const told = (f) => ids(checkAppWalk(f));
  assert.deepEqual(told(facts({ walk: true }, { deploy: 'none' })), ['warn:app-walk']);
  assert.deepEqual(told(facts({ walk: true }, { mode: null })), ['warn:app-walk']);
  assert.deepEqual(told(facts({ walk: true, profile: 'expo' })), ['warn:app-walk']);
  assert.deepEqual(told(facts({ walk: true, profile: 'web-auth' })), ['info:app-walk']);
  const texts = LANGUAGES.map((lang) => checkAppWalk(facts({ walk: true, profile: 'web-auth' }, { lang }))[0].message);
  assert.equal(new Set(texts).size, LANGUAGES.length);
});
test('switched off and the file stayed: only our own file is named', () => {
  assert.deepEqual(ids(checkAppWalk(facts({}, { workflows: { [FILE]: OURS } }))), ['warn:app-walk-stale']);
  assert.deepEqual(checkAppWalk(facts({}, { workflows: { [FILE]: '# task: app-walk\non: push\n' } })), []);
  assert.deepEqual(checkAppWalk(facts({}, { workflows: { [FILE]: OURS }, manifest: { schemaVersion: 1, ref: 'v1', files: {}, own: [`.github/workflows/${FILE}`] } })), []);
});
