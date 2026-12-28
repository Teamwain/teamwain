// Ported from <upstream> scripts/deploy/lib/baseline-git.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// Git access of the fingerprint baseline (FP-1). This folder is the one place of the adapter that starts a process (`git` only, argv
// without a shell, no GIT_* variables); lib/ stays free of processes and network. Everything is READ-ONLY: `git log`, `git show`,
// `git diff --name-only` and a temporary `git worktree` (created and removed again). No checkout, reset, fetch, no write to the tree.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { childEnv } from '../lib/child-env.mjs';

/** A ref/sha that is safe as a git argument: no leading `-` (an option), no whitespace/control characters, no `..` ranges. */
const REF_RE = /^[A-Za-z0-9_][A-Za-z0-9_./@^~{}:+-]*$/;
export function assertSafeRef(ref, label = 'ref') {
  if (typeof ref !== 'string' || !REF_RE.test(ref) || ref.includes('..') || ref.length > 200) throw new Error(`${label}: not a safe git ref (${JSON.stringify(String(ref).slice(0, 60))})`);
  return ref;
}
/** A project path used in `git show <sha>:<path>` / pathspecs: no control characters, no leading `-`. */
/** A full commit sha (review of PR #44: `:` / `@{}` of REF_RE are fine for --ref, but a sha parameter is only a sha). */
const SHA_RE = /^[0-9a-f]{40}([0-9a-f]{24})?$/;
export function assertSha(sha, label = 'sha') {
  if (typeof sha !== 'string' || !SHA_RE.test(sha)) throw new Error(`${label}: not a full commit sha (${JSON.stringify(String(sha).slice(0, 60))})`);
  return sha;
}
export function assertSafePath(p) {
  if (typeof p !== 'string' || !p || /[\x00-\x1f\x7f]/.test(p) || p.startsWith('-') || p.startsWith(':')) throw new Error(`not a safe git path: ${JSON.stringify(String(p).slice(0, 60))}`);
  return p;
}

export function makeGit(cwd) {
  const run = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', env: childEnv(), maxBuffer: 1 << 30, stdio: ['ignore', 'pipe', 'pipe'] });
  const out = (...args) => run(...args).trim();

  /** A shallow clone has no history of the records - the comparison would lie, so it is refused. */
  const isShallow = () => out('rev-parse', '--is-shallow-repository') === 'true';
  const head = () => out('rev-parse', 'HEAD');
  /** Full sha of a ref (a tag or a branch), the ref is validated first. */
  const resolveCommit = (ref) => out('rev-parse', '--verify', '--end-of-options', `${assertSafeRef(ref, 'ref')}^{commit}`);

  /**
   * Full sha of a commit named in RECORD DATA (`data.commit`, possibly short or upper-case in old records), or null. Never throws:
   * history cannot be rewritten, so a record value must not break the comparison (upstream: anything, false on error). Hex only.
   */
  const recordSha = (c) => {
    if (typeof c !== 'string' || !/^[0-9a-fA-F]{4,64}$/.test(c)) return null;
    try { return out('rev-parse', '--verify', '--quiet', '--end-of-options', `${c.toLowerCase()}^{commit}`) || null; } catch { return null; }
  };
  const commitExists = (sha) => recordSha(sha) !== null;

  /** Content of a file at a commit, or null when it is not there. */
  const showText = (sha, path) => {
    const spec = `${assertSha(sha)}:${assertSafePath(path)}`;      // validated outside the try: a bad ref is an error, not "file missing"
    try { return run('show', spec); } catch { return null; }
  };
  const showJson = (sha, path) => { const t = showText(sha, path); if (t == null) return null; return JSON.parse(t.charCodeAt(0) === 0xfeff ? t.slice(1) : t); };

  /** Writes of a file from the oldest: `[{ gitCommit, data }]` (commits where the file cannot be read are skipped). */
  const readHistory = (path) => out('log', '--reverse', '--format=%H', '--', assertSafePath(path)).split('\n').filter(Boolean)
    .map((gitCommit) => ({ gitCommit, data: showJson(gitCommit, path) })).filter((h) => h.data);

  /** Files changed between a commit and HEAD (posix paths). */
  const changedNames = (sha) => new Set(out('diff', '--name-only', assertSha(sha), 'HEAD').split('\n').filter(Boolean));

  /** Tags pointing at a commit (informative only); `tagPrefix` selects the project's deploy tags. */
  const deployTags = (sha, tagPrefix = 'deploy/') => out('tag', '--points-at', assertSha(sha)).split('\n').filter((t) => t.startsWith(tagPrefix));

  /** `git status --porcelain` over paths - non-empty means the fingerprint inputs differ from HEAD. */
  const dirty = (paths) => out('status', '--porcelain', '--', ...paths.map(assertSafePath));

  /**
   * Runs `fn(worktreeRoot)` over the tree of a commit; the worktree is cleaned up unless `keep()` says so (upstream: a node_modules link
   * that could not be removed keeps the tree - a recursive delete could walk through the link into the main tree's node_modules).
   */
  function withWorktree(sha, optsOrFn, maybeFn) {
    const [opts, fn] = typeof optsOrFn === 'function' ? [{}, optsOrFn] : [optsOrFn ?? {}, maybeFn];
    const keep = opts.keep ?? (() => false);
    assertSha(sha);
    const tmp = mkdtempSync(join(tmpdir(), 'teamwain-fp-'));
    const wt = join(tmp, 'tree');
    // POUCENI(#1259) upstream: post-checkout from core.hooksPath (husky) would run code from a foreign tree - an empty hooksPath, no fsmonitor.
    const noHooks = mkdtempSync(join(tmpdir(), 'teamwain-nohooks-'));
    const wtGit = (...a) => run('-c', `core.hooksPath=${noHooks}`, '-c', 'core.fsmonitor=false', ...a);
    try { wtGit('worktree', 'add', '--detach', wt, sha); } catch (e) { rmSync(tmp, { recursive: true, force: true }); rmSync(noHooks, { recursive: true, force: true }); throw e; }
    try { return fn(wt); } finally {
      rmSync(noHooks, { recursive: true, force: true });
      if (!keep()) {
        try { wtGit('worktree', 'remove', '--force', wt); } catch { rmSync(wt, { recursive: true, force: true }); wtGit('worktree', 'prune'); }
        rmSync(tmp, { recursive: true, force: true });
      }
    }
  }

  return { run, out, isShallow, head, resolveCommit, recordSha, commitExists, showText, showJson, readHistory, changedNames, deployTags, dirty, withWorktree };
}
