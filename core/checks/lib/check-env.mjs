// Ported from <upstream> scripts/lib/checkEnv.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// check-env.mjs — environment for the `check` / `check:full` checks (run.mjs `runCheck()`).
//
// POUCENI(#1257): kontroly i testy z PR běží s prostředím volajícího (the merge script runs under the captain's `gh` login) — dřív dostaly
// GH_TOKEN / GITHUB_TOKEN / ACTIONS_*_TOKEN a PATH s relativní položkou (`.`, `node_modules/.bin`), přes kterou
// `git`/`npm` šlo vyřešit na soubor z pracovního stromu PR. Proto: bez GIT_*, bez *_TOKEN, PATH jen absolutní položky.
// Test: core/checks/__tests__/check-env.test.mjs. Hodnoty proměnných se nikdy nevypisují (jen jména klíčů).

import path from 'node:path';
import { cleanGitEnv } from '#core/findings/lib/clean-git-env.mjs';

const tokenKey = (k) => /_TOKEN$/i.test(k) || /^(GH|GITHUB)_TOKEN$/i.test(k);

/** Platformní varianta `node:path` (posix / win32) — test tak ověří Windows i na Linuxu. */
const pathFor = (platform) => (platform === 'win32' ? path.win32 : path.posix);

/** PATH bez prázdných a relativních položek (oddělovač a `isAbsolute` podle platformy). */
export function absolutePath(value, { platform = process.platform } = {}) {
  const p = pathFor(platform);
  return String(value ?? '').split(p.delimiter).filter((e) => e !== '' && p.isAbsolute(e)).join(p.delimiter);
}

/**
 * Kopie `env` pro podproces kontroly: `cleanGitEnv(env)` bez klíčů `*_TOKEN` (i `GH_TOKEN`, `GITHUB_TOKEN`, bez ohledu na velikost
 * písmen) a s PATH (`PATH`, na Windows libovolná velikost písmen — `Path`) bez prázdných a relativních položek. Vstup se nemění.
 */
export function checkEnv(env = process.env, { platform = process.platform } = {}) {
  const out = {};
  for (const [k, v] of Object.entries(cleanGitEnv(env))) {
    if (tokenKey(k)) continue;
    const isPath = platform === 'win32' ? /^path$/i.test(k) : k === 'PATH';
    out[k] = isPath ? absolutePath(v, { platform }) : v;
  }
  return out;
}
