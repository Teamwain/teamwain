// T7r (#215): the sentinel defaults of the template variables follow the project language (en: `(not set)`, `(none)`, `(no command)`); cs and no language = today's texts.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { buildContext } from '../context.mjs';
import { LOCALIZED_DEFAULTS } from '../variables.mjs';
import { SAMPLE_CONFIG, SAMPLE_VARS } from './sample.mjs';

const ctx = (language, extra = {}) => buildContext({ ...SAMPLE_CONFIG, project: { ...SAMPLE_CONFIG.project, ...(language ? { language } : {}) }, ...extra }, { vars: { ...SAMPLE_VARS, 'files.dispatch': undefined, protectedRepos: undefined, sensitiveFiles: undefined } }).context;

describe('language-dependent variable defaults', () => {
  test('en: the sentinels are English', () => {
    const c = ctx('en');
    assert.equal(c.protectedRepos, '(none)');
    assert.equal(c.sensitiveFiles, '(not set)');
    assert.equal(c.files.dispatch, '(not set)');
  });
  test('the schema default of commands.regenerate is replaced too', () => {
    assert.equal(ctx('en', { commands: { regenerate: '(žádný příkaz)' } }).commands.regenerate, '(no command)');
    assert.equal(ctx('en', { commands: { regenerate: 'npm run gen' } }).commands.regenerate, 'npm run gen', 'an explicit command of the project is never touched');
  });
  test('cs and no language keep today\'s texts', () => {
    for (const l of ['cs', undefined]) {
      const c = ctx(l);
      assert.deepEqual([c.protectedRepos, c.sensitiveFiles, c.files.dispatch], ['(žádná další)', '(nenastaveno)', '(nenastaveno)']);
    }
  });
  test('every sentinel has an en text', () => {
    for (const [k, v] of Object.entries(LOCALIZED_DEFAULTS)) assert.ok(typeof v.en === 'string' && v.en !== '' && v.en !== k, k);
  });
});
