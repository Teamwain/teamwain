// Doctor `dependabot` check (T74a, #637): a warning when the project cannot receive Teamwain updates through Dependabot.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { checkDependabot } from '../checks-dependabot.mjs';
import { CHECKS } from '../run.mjs';
import { baseFacts } from './helpers.mjs';

describe('dependabot check', () => {
  test('is part of the offline checks', () => assert.ok(CHECKS.some(([id]) => id === 'dependabot')));
  test('missing file = warn (not error) with the advice to run sync, in every language', () => {
    for (const lang of ['en', 'cs', 'de']) {
      const f = checkDependabot(baseFacts({ dependabot: null, lang }));
      assert.deepEqual(f.map((x) => [x.id, x.level]), [['dependabot', 'warn']]);
      assert.match(f[0].message, /teamwain sync/);
    }
  });
  test('a file without the github-actions ecosystem = warn', () => {
    const f = checkDependabot(baseFacts({ dependabot: 'version: 2\nupdates:\n  - package-ecosystem: npm\n    directory: /\n' }));
    assert.equal(f.length, 1);
    assert.match(f[0].message, /github-actions/);
  });
  test('github-actions present (also quoted, or only in a comment of another line) = clean / warn; not collected = nothing', () => {
    assert.deepEqual(checkDependabot(baseFacts({ dependabot: 'updates:\n  - package-ecosystem: "github-actions"\n' })), []);
    assert.equal(checkDependabot(baseFacts({ dependabot: '# package-ecosystem: github-actions\nupdates: []\n' })).length, 1);
    assert.deepEqual(checkDependabot(baseFacts({})), []);
  });
});
