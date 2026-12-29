// Parity port of upstream scripts/release/__tests__/workflows-path-slot.test.mjs @ 8e2a265. Same cases and names; the project is the acme/demo fixture (core/fixtures/train-config.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { trainConfig } from '#core/fixtures/train-config.mjs';
import { splitWorkflowPrs } from '#core/train/workflows-path.mjs';

// VLAK-DROBNE-1 (13): PR, kterému workflow jen přinesl master, nezabírá jediné místo PR, které workflow mění samo (21. 10. #637 vs #638 / #640).
test('splitWorkflowPrs: master-only PR nevytlačí PR se změnou workflow, bez něj ale cestu dostane', () => {
  const own = { number: 20, files: ['.github/workflows/a.yml'] };
  const mo = { number: 10, files: ['scripts/x.mjs'], masterWorkflows: true };
  const mo2 = { number: 11, files: ['scripts/y.mjs'], masterWorkflows: true };
  const a = splitWorkflowPrs([mo, own, mo2]);
  assert.deepEqual(a.workflows.map((p) => p.number), [20], 'nižší číslo master-only PR nepředběhne PR, které workflow mění');
  assert.deepEqual(a.deferred.map((p) => p.number), [10, 11]);
  const b = splitWorkflowPrs([mo2, mo]);
  assert.deepEqual(b.workflows.map((p) => p.number), [10], 'bez PR se změnou workflow jde master-only PR na cestu');
  assert.deepEqual(b.deferred.map((p) => p.number), [11]);
  const c = splitWorkflowPrs([{ number: 31, files: ['.github/workflows/b.yml'] }, own]);
  assert.deepEqual(c.workflows.map((p) => p.number), [20], 'dvě PR se změnou workflow: dál nejvýš 1, nejnižší číslo');
});
