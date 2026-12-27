// Ported from <upstream> scripts/security/lib/files.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// core/security/files.mjs — list of project files for the scans (git ls-files, no network; outside git the folder is walked by hand).

import { execFileSync } from 'node:child_process';
import { readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { cleanGitEnv } from '#core/findings/lib/clean-git-env.mjs';

const SKIP_DIRS = new Set(['node_modules', '.git']);

/** Sledované + nové nevyignorované soubory (relativní cesty s `/`). Mimo git repo rekurzivně. `GIT_*` z hooku se maže (záludnost 62): dočasná složka by jinak ukázala soubory skutečného repa. */
export function listRepoFiles(root) {
  try {
    const out = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'], env: cleanGitEnv() });
    return out.toString('utf8').split('\0').filter(Boolean).sort();
  } catch {
    return walk(root, root);
  }
}

function walk(root, dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const abs = join(dir, name);
    if (statSync(abs).isDirectory()) out.push(...walk(root, abs));
    else out.push(relative(root, abs).split('\\').join('/'));
  }
  return out.sort();
}
