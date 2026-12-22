// Ported from <upstream> scripts/deploy/lib/safe-path.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// Paths only inside the repo and not through a symlink (inputs of the fingerprint, outputs of the rebaseline).

import { existsSync, lstatSync, realpathSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';

/** Nearest ancestor with `.git` (a file or a directory - so a linked worktree too); without one the dirname of the start. */
export function repoRootOf(path) {
  let dir = resolve(path);
  try { if (!lstatSync(dir).isDirectory()) dir = dirname(dir); } catch { dir = dirname(dir); }
  for (let cur = dir; ; cur = dirname(cur)) {
    if (existsSync(join(cur, '.git'))) return cur;
    if (dirname(cur) === cur) return dir;
  }
}

/** realpath of the target; for a missing one the realpath of the nearest existing ancestor + the rest of the path. */
function realOrNearest(target) {
  let cur = resolve(target);
  const rest = [];
  while (!existsSync(cur) && dirname(cur) !== cur) { rest.unshift(cur.slice(dirname(cur).length + 1)); cur = dirname(cur); }
  return join(realpathSync(cur), ...rest);
}

/** The target (after realpath) lies under realpath(root). Fail closed: an error while finding out = false. */
export function insideRoot(root, target) {
  try {
    const r = realpathSync(root);
    const t = realOrNearest(target);
    return t === r || t.startsWith(r.endsWith(sep) ? r : r + sep);
  } catch { return false; }
}

/** Throws when the path is a symlink (lstat). A missing path passes. */
export function assertNotSymlink(path) {
  let st;
  try { st = lstatSync(path); } catch { return; }
  if (st.isSymbolicLink()) throw new Error(`${path} is a symlink - refused`);
}

/** Write target (`--out-prefix`): inside the repo and not a symlink; otherwise throws (fail closed). */
export function checkOutFile(root, file) {
  if (!insideRoot(root, file)) throw new Error(`${file} lies outside the repo`);
  assertNotSymlink(file);
}
