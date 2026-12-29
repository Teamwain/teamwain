// POUCENI(#1833) port: a bot PR of regenerated docs never enters the batch (branch names come from the project config).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isRegenPr } from '../cli/plan-lib.mjs';

const REGEN = ['docs-regen/auto'];

test('isRegenPr: větev docs-regen/auto je bot PR', () => {
  assert.equal(isRegenPr({ head: { ref: 'docs-regen/auto' } }, REGEN), true);
});

test('isRegenPr: jiné větve a chybějící head nejsou bot PR', () => {
  assert.equal(isRegenPr({ head: { ref: 'claude/x' } }, REGEN), false);
  assert.equal(isRegenPr({ head: { ref: 'deploy-records/1' } }, REGEN), false);
  assert.equal(isRegenPr({ head: { ref: 'docs-regen/auto-2' } }, REGEN), false);
  assert.equal(isRegenPr({}, REGEN), false);
  assert.equal(isRegenPr(undefined, REGEN), false);
  assert.equal(isRegenPr({ head: { ref: 'docs-regen/auto' } }), false, 'bez konfigurace žádná výjimka');
});

test('batch-plan.mjs importuje jen ./train.mjs', () => {
  const src = readFileSync(new URL('../batch-plan.mjs', import.meta.url), 'utf8');
  const imports = [...src.matchAll(/^import .* from '([^']+)'/gm)].map((m) => m[1]);
  assert.deepEqual(imports, ['./train.mjs']);
});
