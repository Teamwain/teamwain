// Conflict allowlist, head derivation and conflict resolution over real git repos in temp dirs — node --test, no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { CONFLICT_ALLOWLIST, globToRegExp, isWorkflowPath, matchRule } from '#core/merge/conflict-allowlist.mjs';
import { makeGit, noGenerators, resolveConflict, stripGenerated, unionFromMarked } from '#core/merge/conflict-resolve.mjs';
import { COMPARE_FILES_CAP, isAcceptedHead, masterDriftAllowed, pathsOutsideAllowlist } from '#core/merge/head-derivation.mjs';

const ID = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
const FP = 'state/fingerprints/default.json';
const ALLOW = [{ pattern: 'state/fingerprints/**', strategy: 'master' }, { pattern: 'docs/table.md', strategy: 'union' }];

test('core ships no project rules: default allowlist is empty, so every path is outside it', () => {
  assert.deepEqual(CONFLICT_ALLOWLIST, []);
  assert.equal(matchRule('state/fingerprints/a.json'), null);
  assert.deepEqual(pathsOutsideAllowlist(['a', 'b']), ['a', 'b']);
  assert.deepEqual(pathsOutsideAllowlist(['state/fingerprints/a.json', 'b'], ALLOW), ['b']);
});

test('glob matching and workflow paths', () => {
  assert.equal(globToRegExp('a/**/c.js').test('a/c.js'), true);
  assert.equal(globToRegExp('a/*.js').test('a/b/c.js'), false);
  assert.equal(matchRule('docs/table.md', ALLOW).strategy, 'union');
  assert.equal(isWorkflowPath('.github/workflows/x.yml'), true);
});

test('union merges table rows of both sides; stripGenerated removes generated blocks', () => {
  const marked = '| h |\n<<<<<<< PR\n| A | pr |\n=======\n| B | base |\n>>>>>>> base\n';
  const u = unionFromMarked(marked);
  assert.equal(u.ok !== false, true);
  assert.match(stripGenerated('x\n<!-- GENERATED:k START\n DO NOT EDIT -->\nbody\n<!-- GENERATED:k END -->\ny'), /x[\s\S]*y/);
});

/** Repo with the base branch `main` and a feature branch `feat`; `step()` moves main and merges it into feat. */
function scenario() {
  const dir = mkdtempSync(join(tmpdir(), 'merge-test-'));
  const git = makeGit(dir, ID);
  const write = (files) => { for (const [p, c] of Object.entries(files)) { mkdirSync(dirname(join(dir, p)), { recursive: true }); writeFileSync(join(dir, p), c); } };
  const commit = (files, msg) => { write(files); git(['add', '-A']); git(['commit', '-q', '-m', msg]); return git(['rev-parse', 'HEAD']).stdout.trim(); };
  git(['init', '-q', '-b', 'main']);
  commit({ 'README.md': 'x\n', 'src/a.js': 'export const a = 1;\n', [FP]: '{"c":"base"}\n' }, 'base');
  git(['checkout', '-q', '-b', 'feat']);
  const x = commit({ 'src/feature.js': 'export const f = 1;\n' }, 'pr: feature');
  let n = 0;
  const onMain = (files) => { git(['checkout', '-q', 'main']); n += 1; return commit(files, `main ${n}`); };
  return {
    dir, git, commit, x, onMain,
    step() { onMain({ [`other${n}.md`]: `m${n}\n` }); git(['checkout', '-q', 'feat']); git(['merge', '-q', '--no-edit', 'main']); return git(['rev-parse', 'HEAD']).stdout.trim(); },
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}
const accept = (sc, head, extra = {}) => isAcceptedHead(sc.git, { head, reviewed: sc.x, base: 'refs/heads/main', ...extra });

test('head derivation: same sha, update-branch merge accepted; a commit after review rejected', () => {
  const sc = scenario();
  try {
    assert.deepEqual(accept(sc, sc.x), { ok: true, via: 'reviewed', steps: 0 });
    const h = sc.step();
    assert.deepEqual(accept(sc, h), { ok: true, via: 'derived', steps: 1 });
    const y = sc.commit({ 'src/feature.js': 'export const f = 2;\n' }, 'after review');
    assert.match(accept(sc, y).reason, /není merge commit/);
    assert.equal(accept(sc, 'nope').ok, false);
  } finally { sc.cleanup(); }
});

test('head derivation: manual change inside a merge is rejected; allowlisted fingerprint change needs the base blob', () => {
  const sc = scenario();
  try {
    sc.onMain({ [FP]: '{"c":"main"}\n' });
    sc.git(['checkout', '-q', 'feat']);
    sc.git(['merge', '-q', '--no-commit', '--no-ff', 'main']);
    const evil = sc.commit({ 'src/evil.js': 'x\n' }, 'merge + manual change');
    assert.match(accept(sc, evil, { allowlist: ALLOW }).reason, /evil\.js/);
    sc.git(['reset', '-q', '--hard', sc.x]);
    sc.git(['merge', '-q', '--no-commit', '--no-ff', 'main']);
    const tampered = sc.commit({ [FP]: '{"c":"tampered"}\n' }, 'merge with changed fingerprint');
    assert.match(accept(sc, tampered, { allowlist: ALLOW }).reason, /fingerprints/);
  } finally { sc.cleanup(); }
});

test('masterDriftAllowed: only allowlisted paths may have moved; the compare cap fails closed', async () => {
  const gh = (files) => ({ call: async () => ({ files }) });
  assert.equal((await masterDriftAllowed(gh([{ filename: FP }]), 'main', 'a'.repeat(40), ALLOW)).ok, true);
  assert.match((await masterDriftAllowed(gh([{ filename: 'src/a.js' }]), 'main', 'a'.repeat(40), ALLOW)).reason, /src\/a\.js/);
  const many = Array.from({ length: COMPARE_FILES_CAP }, (_, i) => ({ filename: `f${i}` }));
  assert.equal((await masterDriftAllowed(gh(many), 'main', 'a'.repeat(40), ALLOW)).ok, false);
});

/** Bare origin with main + feat/x diverged, plus a captain clone (like githubConflictResolver, only the remote is local). */
function conflictScenario({ main = {}, pr = {} }) {
  const root = mkdtempSync(join(tmpdir(), 'conflict-test-'));
  const origin = join(root, 'origin.git');
  const seed = join(root, 'seed');
  makeGit(root, ID)(['init', '-q', '--bare', '-b', 'main', origin]);
  mkdirSync(seed);
  const g = makeGit(seed, ID);
  const write = (files) => { for (const [p, c] of Object.entries(files)) { mkdirSync(dirname(join(seed, p)), { recursive: true }); writeFileSync(join(seed, p), c); } };
  g(['init', '-q', '-b', 'main']);
  write({ 'README.md': 'x\n', [FP]: '{"c":"base"}\n', 'src/a.js': 'a\n' });
  g(['add', '-A']); g(['commit', '-q', '-m', 'base']);
  g(['checkout', '-q', '-b', 'feat/x']); write(pr); g(['add', '-A']); g(['commit', '-q', '-m', 'pr']);
  g(['checkout', '-q', 'main']); write(main); g(['add', '-A']); g(['commit', '-q', '-m', 'main']);
  g(['remote', 'add', 'origin', origin]); g(['push', '-q', 'origin', 'main', 'feat/x']);
  const headSha = g(['rev-parse', 'feat/x']).stdout.trim();
  const work = join(root, 'work');
  mkdirSync(work);
  const git = makeGit(work, ID);
  git(['init', '-q']); git(['remote', 'add', 'origin', origin]);
  git(['fetch', '-q', 'origin', '+refs/heads/main:refs/remotes/origin/main', '+refs/heads/feat/x:refs/remotes/origin/feat/x']);
  const show = (path) => makeGit(origin)(['show', `refs/heads/feat/x:${path}`]).stdout;
  return { work, git, headSha, show, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}
const run = (s, extra = {}) => resolveConflict({ git: s.git, workdir: s.work, baseRef: 'main', headRef: 'feat/x', headSha: s.headSha, generators: noGenerators, ...extra });

test('conflict in an allowlisted fingerprint file is resolved with the base version and pushed', async () => {
  const s = conflictScenario({ main: { [FP]: '{"c":"main"}\n' }, pr: { [FP]: '{"c":"pr"}\n' } });
  try {
    const r = await run(s, { allowlist: ALLOW });
    assert.equal(r.ok, true, r.reason);
    assert.equal(s.show(FP), '{"c":"main"}\n');
  } finally { s.cleanup(); }
});

test('without project rules (core default) the same conflict is a code conflict and stays unresolved', async () => {
  const s = conflictScenario({ main: { [FP]: '{"c":"main"}\n' }, pr: { [FP]: '{"c":"pr"}\n' } });
  try {
    const r = await run(s);
    assert.equal(r.ok, false);
    assert.match(r.reason, /fingerprints/);
  } finally { s.cleanup(); }
});

test('a conflict in a code file is never resolved, even with an allowlist', async () => {
  const s = conflictScenario({ main: { 'src/a.js': 'main\n' }, pr: { 'src/a.js': 'pr\n' } });
  try {
    assert.equal((await run(s, { allowlist: ALLOW })).ok, false);
  } finally { s.cleanup(); }
});

test('the branch moved since review: nothing is pushed', async () => {
  const s = conflictScenario({ main: { [FP]: '{"c":"main"}\n' }, pr: { [FP]: '{"c":"pr"}\n' } });
  try {
    const r = await run(s, { allowlist: ALLOW, headSha: 'b'.repeat(40) });
    assert.match(r.reason, /mezitím změnila/);
  } finally { s.cleanup(); }
});
