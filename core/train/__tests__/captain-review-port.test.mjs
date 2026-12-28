// Port fixes (review PR #69): deleteExtend from config refuses too-broad entries; environment name without `/` or `..`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deleteExtendOf } from '#core/train/touches-scope.mjs';
import { trainNames } from '#core/train/names.mjs';

test('port: scopeCheck.deleteExtend s ** / * = jen výchozí seznam (upstream ho měl natvrdo)', () => {
  const base = deleteExtendOf({});
  for (const bad of [['**'], ['*'], ['docs/**', '**/*']]) assert.deepEqual(deleteExtendOf({ scopeCheck: { deleteExtend: bad } }), base, JSON.stringify(bad));
  assert.ok(deleteExtendOf({ scopeCheck: { deleteExtend: ['docs/old/**'] } }).includes('docs/old/**'), 'úzký vzor projde');
});

test('port: jméno environmentu s / nebo .. = neplatné (mezera povolena jako na GitHubu)', () => {
  for (const env of ['a/b', 'a..b', '../x']) assert.equal(trainNames({ names: { environment: env } }).ok, false, env);
  assert.equal(trainNames({ names: { environment: 'captain-workflows' } }).ok, true);
});
