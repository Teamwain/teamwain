// Ported from <upstream> scripts/local-checks.mjs (SMYČKA-1 #924: deployTestsKeep, changedVsMaster) @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// Generalised: which full-only checks the fast run still runs when given files changed comes from the checks file (`keepWhenChanged`),
// the base ref from project.defaultBranch — no PM file names or `origin/master` here.
import { spawnSync } from 'node:child_process';
import { cleanGitEnv } from '#core/findings/lib/clean-git-env.mjs';

/** Names of full-only checks the fast run should still run, given the changed files (pure). `rules` = cfg.keepWhenChanged. */
export function keepChecks(rules, changedFiles) {
  const changed = new Set(changedFiles ?? []);
  return new Set((rules ?? []).filter((r) => (r.files ?? []).some((f) => changed.has(f))).map((r) => r.check));
}

/** Files changed against the default branch (since merge-base with origin/<branch>, incl. uncommitted). A git error = [] (the full gate runs them anyway). */
export function changedVsDefault(root, defaultBranch, spawnFn = spawnSync) {
  const opts = { encoding: 'utf8', env: cleanGitEnv(), cwd: root };
  const base = spawnFn('git', ['merge-base', `origin/${defaultBranch}`, 'HEAD'], opts);
  if (base.status !== 0) return [];
  const diff = spawnFn('git', ['diff', '--name-only', String(base.stdout).trim()], opts);
  return diff.status === 0 ? String(diff.stdout).split('\n').map((l) => l.trim()).filter(Boolean) : [];
}
