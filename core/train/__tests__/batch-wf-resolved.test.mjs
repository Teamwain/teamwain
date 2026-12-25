// Parity port of upstream scripts/release/__tests__/batch-wf-resolved.test.mjs @ 8de3c40 (the simulated default branch is `master`, allowlist = SIM_ALLOWLIST from batch-sim.mjs).
// KAPITAN-WF-KONFLIKT-1 (#2137): conflict only in an allowlisted file + workflow change from master → with allowWf the PR stays in the batch.
import { test as nodeTest } from 'node:test';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { World, runFlow, gateByContent } from './batch-sim.mjs';

// Same skip condition as batch-sim.test.mjs (merge-tree --write-tree needs git >= 2.38).
const gitVer = (spawnSync('git', ['--version'], { encoding: 'utf8' }).stdout.match(/(\d+)\.(\d+)/) ?? []).slice(1).map(Number);
const OLD_GIT = gitVer.length === 2 && (gitVer[0] < 2 || (gitVer[0] === 2 && gitVer[1] < 38)) ? `git ${gitVer.join('.')} < 2.38` : false;
const test = (name, fn) => nodeTest(name, { skip: OLD_GIT }, fn);

const LOG = 'docs/audit/docs-skip-log.jsonl';
const WF = '.github/workflows/ci.yml';

/** PR 1 and master both edit the log (allowlisted conflict); master also changes a workflow. */
function conflictWorld(prFiles = {}) {
  const w = new World({ [LOG]: 'base\n' });
  w.branch('pr1', { [LOG]: 'base\npr\n', 'site/p1.txt': '1\n', ...prFiles });
  w.openPr(1, 'pr1');
  w.moveMaster({ [LOG]: 'base\nmaster\n', [WF]: 'name: ci2\n' });
  return w;
}

test('a) allowlisted conflict + workflow from master + allowWf → PR in batch with needsWf and resolved log', async () => {
  const w = conflictWorld();
  try {
    const r = await runFlow(w, { order: [1], gate: gateByContent(), allowWf: true });
    assert.deepEqual(r.excluded, []);
    assert.equal(r.manifest.entries.length, 1);
    assert.equal(r.manifest.entries[0].needsWf, true);
    assert.deepEqual(r.manifest.entries[0].resolved, [LOG]);
  } finally { w.cleanup(); }
});

test('b) same without allowWf → deferred (workflows)', async () => {
  const w = conflictWorld();
  try {
    const r = await runFlow(w, { order: [1], gate: gateByContent(), allowWf: false });
    assert.equal(r.manifest, null);
    assert.deepEqual(r.excluded.map((x) => x.status), ['deferred']);
    assert.match(r.excluded[0].reason, /workflow/);
  } finally { w.cleanup(); }
});

test('c) conflict inside the workflow itself → deferred even with allowWf', async () => {
  const w = new World({ [LOG]: 'base\n' });
  try {
    w.branch('pr1', { [WF]: 'name: from-pr\n' });
    w.openPr(1, 'pr1');
    w.moveMaster({ [WF]: 'name: from-master\n' });
    const r = await runFlow(w, { order: [1], gate: gateByContent(), allowWf: true });
    assert.equal(r.manifest, null);
    assert.deepEqual(r.excluded.map((x) => x.status), ['deferred']);
    assert.match(r.excluded[0].reason, /workflow/);
  } finally { w.cleanup(); }
});
