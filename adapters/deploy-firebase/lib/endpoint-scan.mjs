// Ported from <upstream> scripts/security/lib/endpoint-scan.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// adapters/deploy-firebase/lib/endpoint-scan.mjs - collection of the endpoints of the project and their evaluation against the data file.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { posix } from 'node:path';
import { listRepoFiles } from '#core/security/files.mjs';
import { analyzeSource, testImports } from './endpoint-find.mjs';
import { evaluate } from './endpoint-registry.mjs';

/**
 * Where the endpoints live: `<codebase root>/src/**` for every configured codebase root (`adapterOptions.deploy-firebase.codebaseRoots`;
 * a trailing `/*` = one codebase per sub-directory). Only what the `tsconfig` really does not compile is skipped (`src/**\/__tests__/**`) and
 * type declarations. Folders `test/`, `tests/` and `*.test.ts` outside `__tests__` are compiled (and would be deployed), so they are scanned.
 */
export function sourceMatcher(codebaseRoots = ['functions']) {
  const esc = (s) => s.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  const roots = codebaseRoots.map((r) => (r.endsWith('/*') ? `${esc(r.slice(0, -2))}/[^/]+` : esc(r)));
  const dir = new RegExp(`^(?:${roots.join('|')})/src/`);
  return (file) => {
    if (!dir.test(file)) return false;
    if (!/\.(ts|tsx|mjs|js)$/.test(file) || /\.d\.ts$/.test(file)) return false;
    if (/(^|\/)__tests__\//.test(file)) return false;
    if (/(^|\/)contract\.check\.ts$/.test(file)) return false;
    return true;
  };
}

/** The default matcher (one codebase root `functions`). */
export const isEndpointSource = sourceMatcher();

const RESOLVE_EXT = ['', '.ts', '.tsx', '.js', '.mjs', '/index.ts', '/index.js'];

/**
 * Všechny endpointy a nerozpoznaná použití v daných souborech (cesty relativní ke `root`). Nečitelný soubor je chyba, ne tiché přeskočení.
 * Produkční soubor, který importuje z `__tests__` / `test/` / `tests/`, je nález (d) a importovaný soubor se také skenuje
 * (`tsc` ho zkompiluje a nasadí, i když ho tsconfig jinak vylučuje).
 * @param {string[]|undefined} known všechny sledované soubory repa (pro dohledání importovaného souboru); bez nich se importovaný soubor nenačte
 */
export function collectEndpoints(root, files, cfg, known = files, isSource = isEndpointSource) {
  const found = [];
  const problems = [];
  const hint = new RegExp(['onCall', 'onRequest', ...(cfg.endpointFactories ?? []), ...(cfg.guardWrappers ?? [])].join('|'));
  const knownSet = new Set(known);
  const queue = [...files];
  const seen = new Set();
  while (queue.length > 0) {
    const file = queue.shift();
    if (seen.has(file)) continue;
    seen.add(file);
    const src = readFileSync(join(root, file), 'utf8');
    // testovací soubor načtený z produkce se skenuje, ale sám dál nepátrá po importech z testů
    const fromTests = !isSource(file);
    if (!fromTests) {
      for (const t of testImports(src)) {
        problems.push({ file, line: t.line, text: `produkční soubor importuje z testovací složky („${t.spec}“): tsc ji zkompiluje a nasadí` });
        if (t.spec.startsWith('.')) {
          const base = posix.normalize(posix.join(posix.dirname(file), t.spec));
          const target = RESOLVE_EXT.map((e) => base + e).find((c) => knownSet.has(c));
          if (target) queue.push(target);
        }
      }
    }
    if (!hint.test(src)) continue;
    const r = analyzeSource(src, file, cfg);
    found.push(...r.endpoints);
    problems.push(...r.problems);
  }
  return { found, problems };
}

/** Kompletní sken repa: { found, red, yellow, stats, byArea }. */
export function scanRepo(root, registry, all = listRepoFiles(root), { codebaseRoots = ['functions'] } = {}) {
  const isSource = sourceMatcher(codebaseRoots);
  const files = all.filter(isSource);
  const { found, problems } = collectEndpoints(root, files, registry, all, isSource);
  const wildRoots = codebaseRoots.filter((r) => r.endsWith('/*')).map((r) => r.slice(0, -2));
  return { found, problems, files: files.length, ...evaluate(found, registry, problems, wildRoots) };
}

