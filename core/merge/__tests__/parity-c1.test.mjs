// Tests for the generalisation changes in core/merge (vs upstream): configurable base branch (not `master`), injected
// `allowlist` (default empty), `root` of githubConflictResolver. Real git in temp dirs, no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { derivationStep, isAcceptedHead } from '#core/merge/head-derivation.mjs';
import { githubConflictResolver, makeGit, noGenerators } from '#core/merge/conflict-resolve.mjs';
import { ALLOW, BASE, CONFIG, FP, ID, headScenario, run, scenario } from './parity-helpers.mjs';

test('base branch comes from config (fixture default is not "master")', () => {
  assert.equal(BASE, CONFIG.project.defaultBranch);
  assert.notEqual(BASE, 'master');
});

test('head derivation works with a non-master base branch name', () => {
  for (const base of [BASE, 'trunk', 'release/2026']) {
    const sc = headScenario(base);
    try {
      const h = sc.step();
      assert.deepEqual(isAcceptedHead(sc.git, { head: h, reviewed: sc.x, base: sc.base }), { ok: true, via: 'derived', steps: 1 }, base);
      assert.deepEqual(derivationStep(sc.git, h, { base: sc.base }), { ok: true, parent: sc.x });
      // a merge of a commit that is not an ancestor of the named base is rejected
      sc.git(['checkout', '-q', '-b', 'side', sc.x]);
      const r = isAcceptedHead(sc.git, { head: h, reviewed: sc.x, base: 'refs/heads/side' });
      assert.equal(r.ok, false);
      assert.match(r.reason, /není master/);
    } finally { sc.cleanup(); }
  }
});

test('resolveConflict resolves and pushes against a non-master base branch', async () => {
  const s = scenario({ baseBranch: 'trunk', main: { [FP]: '{"commit":"main"}\n' }, pr: { [FP]: '{"commit":"pr"}\n' } });
  try {
    const r = await run(s);
    assert.equal(r.ok, true, r.reason);
    assert.equal(s.show(FP), '{"commit":"main"}\n');
    const parents = s.git(['rev-list', '--parents', '-n', '1', r.sha]).stdout.trim().split(' ');
    assert.equal(parents[1], s.headSha);
  } finally { s.cleanup(); }
});

test('allowlist param: default (empty) treats every conflict as code; an injected rule resolves it', async () => {
  const conflict = { main: { [FP]: '{"commit":"main"}\n' }, pr: { [FP]: '{"commit":"pr"}\n' } };
  const a = scenario(conflict);
  try {
    const r = await run(a, undefined, { allowlist: undefined });
    assert.equal(r.ok, false);
    assert.deepEqual(r.files, [FP]);
    assert.equal(a.originHead(), a.headSha);
  } finally { a.cleanup(); }
  const b = scenario(conflict);
  try {
    assert.equal((await run(b, undefined, { allowlist: ALLOW })).ok, true);
  } finally { b.cleanup(); }
});

test('allowlist param: head derivation without rules rejects a fingerprint change resolved in the merge', () => {
  const sc = headScenario();
  try {
    sc.git(['checkout', '-q', 'feat']);
    const x2 = sc.commit({ [FP]: '{"c":"pr"}\n' }, 'pr changed fingerprint');
    sc.onMaster({ [FP]: '{"c":"master"}\n' });
    sc.git(['checkout', '-q', 'feat']);
    sc.git(['merge', '-q', '--no-edit', sc.base], { allowFail: true });
    sc.git(['checkout', '--theirs', '--', FP]);
    sc.git(['add', '-A']);
    sc.git(['commit', '-q', '--no-edit']);
    const h = sc.git(['rev-parse', 'HEAD']).stdout.trim();
    const noRules = isAcceptedHead(sc.git, { head: h, reviewed: x2, base: sc.base });
    assert.equal(noRules.ok, false);
    assert.match(noRules.reason, /mimo allowlist/);
    assert.equal(isAcceptedHead(sc.git, { head: h, reviewed: x2, base: sc.base, allowlist: ALLOW }).ok, true);
  } finally { sc.cleanup(); }
});

test('generators default: a conflict needing generation fails closed without project generators', async () => {
  const s = scenario({ main: { 'gen_docs/ref.md': 'm\n' }, pr: { 'gen_docs/ref.md': 'p\n' } });
  try {
    const r = await run(s, noGenerators);
    assert.equal(r.ok, false);
    assert.equal(s.originHead(), s.headSha);
  } finally { s.cleanup(); }
});

test('githubConflictResolver root param: clones into the given root and keeps it', async () => {
  const s = scenario({ main: { [FP]: '{"commit":"main"}\n' }, pr: { [FP]: '{"commit":"pr"}\n' } });
  const root = mkdtempSync(join(tmpdir(), 'merge-root-'));
  const prev = Object.fromEntries(Object.keys(ID).map((k) => [k, process.env[k]]));
  Object.assign(process.env, ID);
  try {
    makeGit(s.origin)(['config', 'uploadpack.allowFilter', 'true']);
    const resolve = githubConflictResolver({ repo: 'acme/demo', token: '', remoteUrl: `file://${s.origin}`, allowlist: ALLOW, root });
    const r = await resolve({ head: { sha: s.headSha, ref: 'feat/x' }, base: { ref: BASE } });
    assert.equal(r.ok, true, r.reason);
    assert.ok(existsSync(join(root, 'project', '.git')), 'clone stays under root');
    // without root the temp clone is removed; a failing clone reports instead of throwing
    const bad = await githubConflictResolver({ repo: 'acme/demo', token: '', remoteUrl: `file://${s.root}/nope.git` })({ head: { sha: s.headSha, ref: 'feat/x' }, base: { ref: BASE } });
    assert.equal(bad.ok, false);
    assert.match(bad.reason, /řešení konfliktu spadlo/);
  } finally {
    for (const [k, v] of Object.entries(prev)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    rmSync(root, { recursive: true, force: true });
    s.cleanup();
  }
});
