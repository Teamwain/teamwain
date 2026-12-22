import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertBuildAdapter, probeBuildAdapter } from '#core/adapters/contract.mjs';
import { loadAdapters } from '#core/adapters/load.mjs';
import buildNone from '../index.mjs';

test('build-none satisfies the contract and starts nothing', async () => {
  await probeBuildAdapter(assertBuildAdapter(buildNone, 'none'));
  assert.deepEqual(await buildNone.start({ ref: 'main' }), { started: false, outcome: 'vypnuto' });
  assert.deepEqual(await buildNone.status({ id: 'x' }), { state: 'unknown' });
});

test('a config without `adapters.build` gets build-none (existing projects keep working)', async () => {
  const all = await loadAdapters({ adapters: { deploy: 'none', approve: 'none', notify: 'console' } });
  assert.equal(all.build.name, 'none');
  const dir = await loadAdapters({ adapters: { deploy: 'none', approve: 'none', notify: 'console', build: 'none' } });
  assert.equal(dir.build.name, 'none');
});
