// Parity port of upstream scripts/release/__tests__/train.test.mjs (cases whose English-named twins live in train.test.mjs).
// Same inputs/expectations as upstream; PM identity replaced by the acme/demo fixture config.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyPr, planWindow } from '#core/train/train.mjs';
import { loadProjectFile } from '#core/config/index.mjs';
import { FIXTURE_PROJECT } from '#core/fixtures/project.mjs';

const cfg = loadProjectFile('releaseTrain', FIXTURE_PROJECT);
const pr = (number, title, files) => ({ number, title, files });
const DOCS = ['docs/guide/x.md'];
const CODE = ['src/app/foo.js'];
const SHARED = ['packages/shared/src/a.js'];

test('docs-only: jen .md a docs/ pk_docs/ claude.md', () => {
  // fixture docsOnly: ext .md, prefix docs/, file README.md (no pk_docs/ or claude.md in acme/demo)
  assert.equal(classifyPr(pr(1, 'a', [...DOCS, 'README.md', 'docs/other/y.md']), cfg).kind, 'docs');
  assert.equal(classifyPr(pr(1, 'a', [...DOCS, 'src/a.js']), cfg).kind, 'code');
  assert.equal(classifyPr(pr(1, 'a', []), cfg).kind, 'code'); // bez souborů nic nepředpokládáme
});

test('workflow ani skript není docs-only', () => {
  assert.equal(classifyPr(pr(1, 'a', ['.github/workflows/x.yml']), cfg).kind, 'code');
  assert.equal(classifyPr(pr(1, 'a', ['scripts/x.mjs']), cfg).kind, 'code');
});

test('sdílený modul podle souboru, i bez [shared] v titulku (a nahlásí chybějící tag)', () => {
  const c = classifyPr(pr(1, 'T-1', SHARED), cfg);
  assert.equal(c.kind, 'shared');
  assert.equal(c.missingTitleTag, true);
  for (const f of ['src/frozen/core-lib.js', 'lib/core-lib.js', 'packages/shared/src/deep/b.js', 'packages/shared/src/c.ts']) {
    assert.equal(classifyPr(pr(1, 'x', [f]), cfg).kind, 'shared', f);
  }
});

test('[shared] v titulku zařadí PR mezi sdílené, jen u docs-only ne', () => {
  assert.equal(classifyPr(pr(1, '[shared] x', CODE), cfg).kind, 'shared');
  assert.equal(classifyPr(pr(1, '[shared] x', DOCS), cfg).kind, 'docs');
  assert.equal(classifyPr(pr(1, '[shared] x', SHARED), cfg).missingTitleTag, false);
});

test('dry-run nad PR #318–#330 z 7. 10. 2026: docs první, jediné sdílené #325 (untrusted.ts) se kvůli stropu 8 odloží', () => {
  // Synthetic window of the same shape as the upstream snapshot: 2 docs, 6 code, 1 shared; shared defers because of the cap of 8.
  const prs = [
    pr(318, 'DOC-1', ['docs/guide/a.md', 'README.md']),
    pr(319, 'C-1', ['src/app/a.js']),
    pr(321, 'DOC-2', ['docs/guide/b.md']),
    pr(323, 'C-2', ['src/app/b.js', 'docs/guide/c.md']),
    pr(324, 'C-3', ['src/app/c.js']),
    pr(325, 'S-1', ['lib/core-lib.js']),
    pr(326, 'C-4', ['src/app/d.js']),
    pr(328, 'C-5', ['src/app/e.js']),
    pr(330, 'C-6', ['src/app/f.js']),
  ];
  const { order, deferred } = planWindow(prs, cfg);
  assert.deepEqual(order.map((p) => [p.number, p.kind]), [[318, 'docs'], [321, 'docs'], [319, 'code'], [323, 'code'], [324, 'code'], [326, 'code'], [328, 'code'], [330, 'code']]);
  assert.deepEqual(deferred.map((p) => [p.number, p.kind]), [[325, 'shared']]);
});
