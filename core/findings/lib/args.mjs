// Ported from <upstream> scripts/findings/lib/args.mjs @ 9e9928a761237dd9cd9611c59687ae68c0bf097c (UPSTREAM.md)
// scripts/findings/lib/args.mjs — společné čtení argumentů (add, lint, status, mirror, import).
//
// Jedny nástroje pro dvě repa: `--root <cesta>` (nebo `--root=<cesta>`) vybere repo, nad
// kterým se pracuje. Bez `--root` je to projekt z projectRoot() (TEAMWAIN_PROJECT_ROOT, GITHUB_WORKSPACE, cwd).

import { resolve } from 'node:path';
import { projectRoot } from '#core/config/index.mjs';

export function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const eq = a.indexOf('=');
    if (eq > 0) out[a.slice(2, eq)] = a.slice(eq + 1);
    else out[a.slice(2)] = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true;
  }
  return out;
}

/** Kořen cílového repa z `--root`; jinak repo s nástroji. */
export function rootFrom(args) {
  return typeof args.root === 'string' ? resolve(args.root) : projectRoot();
}
