// Ported from <upstream> scripts/deploy/lib/codebases.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// A codebase as a dimension of the deploy tools. The source of truth for which codebases exist is `firebase.json` -> `functions[]`
// (`codebase` + `source`), not the registry: the registry says where a function SHOULD live, firebase.json says what Firebase deploys.
//
// Every codebase has its own `src/index.ts`, its own import graph and its own build (`lib/`). A function belongs to the codebase whose
// `index.ts` exports it - exactly one (two would deploy it twice, the last one wins).
import { readFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { buildGraph, exportsFromIndex, indexCore } from './graph.mjs';
import { secretsUsedByFunction } from './secrets-used.mjs';
import { packagesForCodebase } from './packages.mjs';

const posix = (p) => p.split(sep).join('/');

/** Codebases of `<root>/firebase.json`: `[{ codebase, dir (absolute), source (relative), root }]`. */
export function listCodebases(root) {
  const raw = readFileSync(join(root, 'firebase.json'), 'utf8');
  const cfg = JSON.parse(raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw);
  const fns = Array.isArray(cfg.functions) ? cfg.functions : [cfg.functions];
  return fns.map((f) => ({ codebase: f.codebase ?? 'default', dir: resolve(root, f.source), source: posix(f.source), root: resolve(root) }));
}

/**
 * Graph, exports, the `index.ts` core and the reachable keys of one codebase.
 * @param localPackages `{ package name: dir relative to the root }` (adapterOptions.deploy-firebase.localPackages)
 */
export function scanCodebase(cb, { localPackages = {} } = {}) {
  const src = join(cb.dir, 'src');
  // C5a upstream: the source of the core is part of the graph (D96 b) - for the reachable keys and for the same view as the fingerprint.
  const { forward } = buildGraph(src, { packages: cb.root ? packagesForCodebase(cb.root, cb.dir, localPackages) : {} });
  const exports = exportsFromIndex(src);
  const core = indexCore(src, forward);
  const reachable = secretsUsedByFunction({ srcDir: src, exports, forward, extraFiles: [...core.files] });
  return { ...cb, src, forward, exports, core, reachable };
}

export const scanAll = (root, opts = {}) => listCodebases(root).map((cb) => scanCodebase(cb, opts));

/** `name -> [codebase...]` - who exports the function. More than one = a registry error. */
export function exportOwners(scans) {
  const out = new Map();
  for (const s of scans) {
    for (const name of s.exports.keys()) {
      if (!out.has(name)) out.set(name, []);
      out.get(name).push(s.codebase);
    }
  }
  return out;
}

/** Fingerprint inputs of a codebase relative to the repo root (for the "build == HEAD" check of the records CLI). */
export function fingerprintInputs(root, cb) {
  const d = posix(relative(root, cb.dir));
  return [`${d}/src`, `${d}/package.json`, `${d}/package-lock.json`, `${d}/tsconfig.json`, `${d}/vendor`];
}
