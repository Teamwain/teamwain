// The wizard offers the EAS build (T14h5, #368): the choice, the Expo account entry (3 languages), the token only by NAME.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { BUILD, normalizeAnswers } from '../answers.mjs';
import { accountsFor, accountsLines } from '../accounts.mjs';

const A = { repo: 'acme/demo', run: 'actions', deploy: 'none', notify: 'none', sessions: 'codex' };

describe('setup: build eas', () => {
  test('eas is a choice and passes the validation; an unknown adapter does not', () => {
    assert.ok(BUILD.includes('eas'));
    assert.deepEqual(normalizeAnswers({ ...A, build: 'eas' }, { ctx: { noPackageJson: true } }).errors ?? [], []);
    assert.ok(normalizeAnswers({ ...A, build: 'nope' }, { ctx: { noPackageJson: true } }).errors.length > 0);
  });
  test('the Expo account entry appears only for build eas, with a verified token URL and no secret value', () => {
    assert.equal(accountsFor({ ...A, build: 'none' }).some((e) => e.id === 'eas'), false);
    for (const lang of ['en', 'cs', 'de']) {
      const e = accountsFor({ ...A, build: 'eas' }, lang).find((x) => x.id === 'eas');
      assert.ok(e && e.title && e.what && e.how && e.store, lang);
      assert.match(e.how, /https:\/\/expo\.dev\/settings\/access-tokens/, lang);
      assert.match(e.store, /EXPO_TOKEN/, lang);
    }
    assert.notEqual(accountsFor({ ...A, build: 'eas' }, 'cs').find((x) => x.id === 'eas').what, accountsFor({ ...A, build: 'eas' }, 'en').find((x) => x.id === 'eas').what);
    assert.ok(accountsLines({ ...A, build: 'eas' }, 'en').join('\n').includes('EXPO_TOKEN'));
  });
});
