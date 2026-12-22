// Ported from <upstream> scripts/deploy/lib/graph.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// Import graph of a codebase source tree and the exports of its index.ts - ONE implementation for every deploy-scope tool.
// The graph sees dynamic `import('./x')`, `require('./x')` and JSON imports as well as static imports.
// Packages from node_modules are not resolved (the lockfile hash covers them); local packages of the repo are read from SOURCE,
// per imported symbol (packages.mjs).
import { existsSync, lstatSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { packageImports, resolvePackageImport } from './packages.mjs';
import { insideRoot, repoRootOf } from './safe-path.mjs';

/** Strip a leading BOM (compared by char code, not by a regex with an invisible character). */
const stripBom = (s) => (s.charCodeAt(0) === 0xfeff ? s.slice(1) : s);

/** All `.ts` files under the source dir except tests and node_modules. */
export function walkSources(srcDirIn) {
  // Always absolute: with a relative path the files would not match `resolve()` results and the graph would silently have no edges.
  const srcDir = resolve(srcDirIn);
  const out = [];
  (function walk(dir) {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) {
        if (e.name === 'node_modules' || e.name === '__tests__') continue;
        walk(p);
      } else if (e.isFile() && e.name.endsWith('.ts')) {
        out.push(p);
      }
    }
  })(srcDir);
  return out;
}

const IMPORT_RES = [
  /(?:import|export)\s+(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/g,
  /\bimport\(\s*['"]([^'"]+)['"]\s*\)/g,
  /\brequire\(\s*['"]([^'"]+)['"]\s*\)/g,
];

/** Relative import specifiers in a text (all three forms). */
export function importSpecifiers(src) {
  const out = [];
  for (const re of IMPORT_RES) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(src))) if (m[1].startsWith('.')) out.push(m[1]);
  }
  return out;
}

/**
 * Candidates `.ts` for the base of an import. `./types.js` is the TS spelling of `./types.ts` (tsc translates it so).
 * POUCENI(#1992) upstream: without mapping `.js` -> `.ts` the import silently missed in the graph and in the fingerprint.
 */
const tsCandidates = (base) => [`${base}.ts`, join(base, 'index.ts'), ...(/\.js$/.test(base) ? [base.replace(/\.js$/, '.ts')] : [])];

/** Resolve a relative import to an existing file (`.ts`, `index.ts`, `.js` -> `.ts`, exact path, `.json`). */
export function resolveImport(from, spec, fileSet, { root = repoRootOf(from) } = {}) {
  const base = resolve(dirname(from), spec);
  for (const c of tsCandidates(base)) if (fileSet.has(c)) return c;
  for (const c of [base, `${base}.json`]) {
    // POUCENI(#1259) upstream: JSON enters the fingerprint - only a regular file (not a symlink) inside the repo, otherwise the import does not resolve.
    if (/\.json$/.test(c) && existsSync(c) && lstatSync(c).isFile() && insideRoot(root, c)) return c;
  }
  return null;
}

/**
 * PORT-OWNED fail-closed (review of PR #44, kept after the upstream change #1259): upstream silently leaves an unresolvable JSON import out of the
 * graph (the fingerprint then lacks it); here a JSON that EXISTS but is a symlink / lies outside the repo is an error, never a silently different
 * fingerprint. A missing JSON is not an error (same as upstream).
 */
function refuseLeakingJson(from, spec, root) {
  const base = resolve(dirname(from), spec);
  for (const c of [base, `${base}.json`]) {
    if (/\.json$/.test(c) && existsSync(c) && !(lstatSync(c).isFile() && insideRoot(root, c))) {
      throw new Error(`fingerprint input resolves outside the project root (symlink): ${c}`);
    }
  }
}

/**
 * Forward import graph: file -> files it imports directly. Nodes are `.ts` files of the source dir and the JSON files they point to.
 * `packages` = `{ package name: absolute src }` (local packages): their source is in the graph and an import from a package leads
 * BY SYMBOL only to the files that define the imported names. `files` stays the codebase source only.
 */
// POUCENI(#1276) upstream: a tree without .git (git archive) must pass `root`, otherwise a JSON import is silently lost.
export function buildGraph(srcDirIn, { packages = {}, root } = {}) {
  const srcDir = resolve(srcDirIn);
  const files = walkSources(srcDir);
  const pkgFiles = Object.values(packages).flatMap((d) => walkSources(d));
  const fileSet = new Set([...files, ...pkgFiles]);
  const forward = new Map([...fileSet].map((f) => [f, new Set()]));
  const pkgNames = Object.keys(packages);
  const add = (f, t) => {
    if (!t || t === f) return;
    forward.get(f).add(t);
    if (!forward.has(t)) forward.set(t, new Set());        // JSON: a leaf of the graph
  };
  for (const f of fileSet) {
    const text = readFileSync(f, 'utf8');
    for (const spec of importSpecifiers(text)) {
      const target = resolveImport(f, spec, fileSet, root ? { root } : undefined);
      if (!target) refuseLeakingJson(f, spec, root ?? repoRootOf(f));
      add(f, target);
    }
    for (const imp of packageImports(text, pkgNames)) {
      for (const t of resolvePackageImport(imp, packages[imp.pkg], fileSet)) add(f, t);
    }
  }
  return { files, fileSet, forward };
}

/**
 * Export names of `index.ts` and the file each comes from. Comments are stripped BEFORE parsing: a line comment inside
 * `export { ... }` would otherwise swallow the names after it.
 */
export function exportsFromIndex(srcDirIn) {
  const srcDir = resolve(srcDirIn);
  const indexPath = join(srcDir, 'index.ts');
  let src = stripBom(readFileSync(indexPath, 'utf8'));
  src = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

  const fileSet = new Set(walkSources(srcDir));
  const resolveSpec = (spec) => {
    if (!spec.startsWith('.')) return null;
    const base = resolve(srcDir, spec);
    for (const c of tsCandidates(base)) if (fileSet.has(c)) return c;
    return null;
  };
  const nameOf = (part) => (part.includes(' as ') ? part.split(' as ').pop().trim() : part);

  const out = new Map();
  for (const m of src.matchAll(/export\s*\{([^}]*)\}\s*from\s*['"]([^'"]+)['"]/g)) {
    const from = resolveSpec(m[2]);
    for (const part of m[1].split(',').map((p) => p.trim()).filter(Boolean)) out.set(nameOf(part), from ?? indexPath);
  }
  // `export { a, b };` without `from` and `export const x = ...` point to the index itself.
  for (const m of src.matchAll(/export\s*\{([^}]*)\}\s*;/g)) {
    for (const part of m[1].split(',').map((p) => p.trim()).filter(Boolean)) if (!out.has(nameOf(part))) out.set(nameOf(part), indexPath);
  }
  for (const m of src.matchAll(/export\s+const\s+(\w+)/g)) {
    if (!out.has(m[1])) out.set(m[1], indexPath);
  }
  return out;
}

/** Transitive closure of one file's imports (including itself). */
export function transitiveFiles(entry, forward) {
  const seen = new Set([entry]);
  const queue = [entry];
  while (queue.length) {
    for (const dep of forward.get(queue.shift()) ?? []) {
      if (!seen.has(dep)) { seen.add(dep); queue.push(dep); }
    }
  }
  return seen;
}

/**
 * The "core" of `index.ts`: its text WITHOUT the `export ... from` lines and the files it imports for any other reason than a re-export
 * (initialisation of `firebase-admin` etc.). Every function runs the top-level code of index.ts at startup, so changing the
 * initialisation changes all of them - but adding a new export changes none of the existing ones.
 */
export function indexCore(srcDirIn, forward) {
  const srcDir = resolve(srcDirIn);
  const indexPath = join(srcDir, 'index.ts');
  const text = stripBom(readFileSync(indexPath, 'utf8'));
  // Empty lines and WHOLE-line comments are dropped too, so a comment next to a new export does not "change" every function.
  // Only whole lines: removing `//` mid-line could cut a URL inside a string.
  const core = text.replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/export\s*\{[^}]*\}\s*from\s*['"][^'"]+['"]\s*;?/g, '')
    .split(/\r?\n/).map((l) => l.trimEnd())
    .filter((l) => l.trim() !== '' && !l.trim().startsWith('//'))
    .join('\n');
  const fileSet = new Set(walkSources(srcDir));
  const files = new Set();
  for (const spec of importSpecifiers(core)) {
    const t = resolveImport(indexPath, spec, fileSet);
    if (t) for (const f of transitiveFiles(t, forward)) files.add(f);
  }
  return { text: core, files };
}
