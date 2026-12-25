// TypeScript for the symbol tests: the repo's devDependency (node_modules, `npm ci`), or the directory named by TEAMWAIN_TS_ROOT.
// Without it the symbol tests FAIL (review of PR #44) - a skipped test would count as ported parity without running.
import { fileURLToPath } from 'node:url';
import { requireFrom } from '../host/require-from.mjs';
import { loadTypeScript } from '../lib/symbols.mjs';

export function loadTsForTests() {
  const repo = fileURLToPath(new URL('../../..', import.meta.url));
  const roots = process.env.TEAMWAIN_TS_ROOT ? [process.env.TEAMWAIN_TS_ROOT] : [];
  // The repo is the root (not '/'), so a global typescript via NODE_PATH does not mask a missing `npm ci`; TEAMWAIN_TS_ROOT is its own root.
  for (const r of [...roots, repo]) { try { return loadTypeScript({ root: r, roots: ['.'], requireFrom }); } catch { /* next */ } }
  return null;
}
export const NO_TS = 'typescript not found - run `npm ci` (devDependency) or set TEAMWAIN_TS_ROOT to a directory with node_modules/typescript';
