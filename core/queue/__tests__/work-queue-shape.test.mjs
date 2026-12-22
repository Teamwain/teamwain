// Review of PR #58: shapes that upstream had as constants are validated when they come from the project config.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateWorkQueue } from '#core/queue/prompt-issue.mjs';

const base = () => JSON.parse(readFileSync(new URL('../../fixtures/project/deploy/work-queue.json', import.meta.url), 'utf8'));

test('removes v meta.optional bez meta.listFields = chyba (jinak by se procházel po znacích)', () => {
  const cfg = base();
  cfg.meta.optional = [...cfg.meta.optional, 'removes'];
  cfg.meta.listFields = cfg.meta.listFields.filter((f) => f !== 'removes');
  assert.throws(() => validateWorkQueue(cfg), /removes/);
});

test('limits.day.opusOnlyTouches a dispatchedRoutineModels musí mít tvar seznamu řetězců', () => {
  const a = base(); a.limits = { ...(a.limits ?? {}), day: { ...(a.limits?.day ?? {}), opusOnlyTouches: 'scripts/**' } };
  assert.throws(() => validateWorkQueue(a), /opusOnlyTouches/);
  const b = base(); b.limits = { ...(b.limits ?? {}), day: { ...(b.limits?.day ?? {}), dispatchedRoutineModels: { opus: 'x' } } };
  assert.throws(() => validateWorkQueue(b), /dispatchedRoutineModels/);
});
