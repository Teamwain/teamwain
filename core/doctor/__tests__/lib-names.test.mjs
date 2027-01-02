// Doctor `lib-name-mismatch` (T63e, #622): the file name of a library workflow must exist in the pinned release.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { checkLibNames } from '../checks-lib-names.mjs';
import { CHECKS } from '../run.mjs';
import { baseFacts, errorIds } from './helpers.mjs';
import { LIB_NAMES_SINCE, compareLibTags } from '#core/rename/lib-names.mjs';
import { defaultRef } from '#core/init/init.mjs';

const call = (file, ref, repo = 'teamwain/teamwain') => `jobs:\n  a:\n    uses: ${repo}/.github/workflows/${file}@${ref}\n`;
const facts = (wf) => baseFacts({ workflows: { 'captain.yml': wf } });

describe('lib-name-mismatch check', () => {
  test('is part of the offline checks', () => assert.ok(CHECKS.some(([id]) => id === 'lib-names')));
  test('matching pairs are clean: old name + old tag, lib name + new tag, branch / SHA / moving tag, internal reusable workflow', () => {
    for (const [file, ref] of [['teamwain-captain.yml', 'v0.3.2'], ['teamwain-lib-captain.yml', 'v0.4.0'], ['teamwain-lib-captain.yml', 'v0.5.1'], ['teamwain-captain.yml', 'main'], ['teamwain-lib-captain.yml', 'v0'], ['teamwain-b-request.yml', 'v0.4.0'], ['teamwain-lib-captain.yml', 'a'.repeat(40)]]) {
      assert.deepEqual(checkLibNames(facts(call(file, ref))), [], `${file}@${ref}`);
    }
  });
  test('the old name on a SHA or on the moving v0 is a warning, not an error', () => {
  const sha = checkLibNames(facts(call('teamwain-captain.yml', 'a'.repeat(40))));
  assert.deepEqual(sha.map((x) => [x.id, x.level]), [['lib-name-mismatch', 'warn']]);
  assert.match(sha[0].message, /v0\.4\.0.*teamwain migrate --apply/);
  const mv = checkLibNames(facts(call('teamwain-captain.yml', 'v0')));
  assert.deepEqual(mv.map((x) => [x.id, x.level]), [['lib-name-mismatch', 'warn']]);
  assert.match(mv[0].message, /teamwain migrate --apply/);
  assert.match(mv[0].message, /v0\.4\.0/);
  assert.deepEqual(checkLibNames(facts(call('teamwain-captain.yml', 'main'))), [], 'a branch is still not judged');
});
test('the old name with a tag that has the lib names is an error (advice: migrate)', () => {
    const f = checkLibNames(facts(call('teamwain-captain.yml', 'v0.4.0')));
    assert.deepEqual(errorIds(f), ['lib-name-mismatch']);
    assert.match(f[0].message, /teamwain migrate/);
    assert.match(f[0].message, /captain\.yml → teamwain-captain\.yml@v0\.4\.0/);
  });
  test('the lib name with an older tag is an error (advice: sync to a release that has it)', () => {
    const f = checkLibNames(facts(call('teamwain-lib-window.yml', 'v0.2.0')));
    assert.deepEqual(errorIds(f), ['lib-name-mismatch']);
    assert.match(f[0].message, /teamwain sync --ref v0\.4\.0/);
  });
  test('both kinds at once give two findings; the list is cut at 8', () => {
    const many = Array.from({ length: 12 }, (_, i) => call('teamwain-help.yml', 'v0.5.0').replace('a:', `j${i}:`).replace('jobs:\n', '')).join('');
    const f = checkLibNames(facts(`jobs:\n${many}${call('teamwain-lib-undo.yml', 'v0.1.0').replace('jobs:\n', '').replace('a:', 'z:')}`));
    assert.deepEqual(errorIds(f), ['lib-name-mismatch', 'lib-name-mismatch']);
    assert.match(f[0].message, /…/);
  });
});

test('the own version exempts only the lib name; the old name pinned to it is judged like any other tag', () => {
  const own = defaultRef();
  assert.deepEqual(checkLibNames(facts(call('teamwain-lib-captain.yml', own))), []);
  const expected = compareLibTags(own, LIB_NAMES_SINCE) >= 0 ? ['lib-name-mismatch'] : [];
  assert.deepEqual(errorIds(checkLibNames(facts(call('teamwain-captain.yml', own)))), expected);
});
