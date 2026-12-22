// Ported from <upstream> scripts/deploy/lib/ref-build.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// Environment and dependencies for tree code (build of `--ref`, load of `lib/index.js` of a codebase).
//
// Tree code (PR / window / `--ref`) must not read the home of the window's user (ADC, WIF, ~/.npmrc, CLI logins, gh token) and must
// not write into the `node_modules` of the main tree. The isolated HOME helper is core/checks/lib/isolated-home.mjs.

import { cpSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createIsolatedHome, isolatedEnv } from '#core/checks/lib/isolated-home.mjs';
import { childEnv } from './child-env.mjs';

/**
 * Environment for a child process with tree code: the `childEnv()` allow-list + a fresh empty HOME (XDG_*, npm userconfig).
 * On win32 (`createIsolatedHome` returns null) `childEnv()` unchanged and `cleanup` is a no-op.
 * A failure to create the HOME throws (fail closed) - never a run with the real HOME.
 */
export function treeCodeEnv(env = process.env, { platform = process.platform } = {}) {
  const base = childEnv(env);
  const home = createIsolatedHome({ platform });
  if (!home) return { env: base, cleanup: () => {} };
  return { env: isolatedEnv(base, home), cleanup: home.cleanup };
}

/** Size of the files in a directory (bytes); links are not followed. */
function dirBytes(dir) {
  let sum = 0;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) sum += dirBytes(p);
    else if (e.isFile()) sum += statSync(p).size;
  }
  return sum;
}

/**
 * A COPY of the `node_modules` of the main tree into `dest` (not a symlink / junction / hardlink).
 * POUCENI(#1278) upstream: the build of `--ref` and its postbuild must not write into the dependencies of the main tree, which run with the window's login.
 * `verbatimSymlinks`: relative links (`.bin`) stay relative, so inside the copy. Returns `{ ms, bytes }` for the log.
 */
export function copyNodeModules(main, dest) {
  if (!existsSync(main)) throw new Error(`${main} is missing - run npm install first`);
  const t0 = Date.now();
  cpSync(main, dest, { recursive: true, verbatimSymlinks: true });
  return { ms: Date.now() - t0, bytes: dirBytes(dest) };
}
