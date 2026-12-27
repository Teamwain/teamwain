// Git writes of `record --pr` (T2e3b). Together with baseline-git.mjs this folder is the only place of the adapter that starts a process
// (`git` only, argv without a shell, no GIT_* variables); lib/ stays free of processes and network. The only things written are a NEW
// record branch, one commit of the NAMED files and its push - never a checkout of files, reset, rebase or a push to another ref.
import { assertSafePath, assertSafeRef, makeGit } from './baseline-git.mjs';

export function makeRecordGit(cwd) {
  const g = makeGit(cwd);
  const ok = (...a) => { try { g.run(...a); return true; } catch { return false; } };

  /** Before the write: HEAD must be contained in origin/<base>, else the PR would carry foreign commits and the fingerprint would not match the base. @returns error texts */
  function preflight(base) {
    assertSafeRef(base, 'base branch');
    const errors = [];
    if (!ok('fetch', '-q', 'origin', '--end-of-options', base)) return [`git fetch origin ${base} failed`];
    if (!ok('merge-base', '--is-ancestor', 'HEAD', `origin/${base}`)) errors.push(`HEAD is not part of origin/${base} - --pr would take foreign commits into the PR. Deploy and record from a commit that is already on ${base}.`);
    return errors;
  }
  const currentRef = () => { const r = g.out('rev-parse', '--abbrev-ref', 'HEAD'); return r === 'HEAD' ? g.out('rev-parse', 'HEAD') : r; };
  const headSha = () => g.out('rev-parse', 'HEAD');
  const createBranch = (branch) => { assertSafeRef(branch, 'branch'); g.run('switch', '-c', branch); };
  /** Commit of ONLY the named files (not `add -u`, not `-A`): `--` + paths = nothing else that was already staged. */
  const commitFiles = (paths, message) => {
    const safe = paths.map(assertSafePath);
    g.run('add', '--', ...safe);
    g.run('commit', '-m', message, '--', ...safe);
  };
  const push = (branch) => { assertSafeRef(branch, 'branch'); g.run('push', '-u', 'origin', branch); };
  // A detached HEAD was recorded as a sha: `switch --detach` goes back to it.
  const switchTo = (ref) => { assertSafeRef(ref, 'ref'); g.run('switch', ...(/^[0-9a-f]{40}$/.test(ref) ? ['--detach'] : []), ref); };
  return { preflight, currentRef, headSha, createBranch, commitFiles, push, switchTo, git: g };
}
