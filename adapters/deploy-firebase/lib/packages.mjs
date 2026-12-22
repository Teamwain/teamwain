// Ported from <upstream> scripts/deploy/lib/packages.mjs @ 9e9928a761237dd9cd9611c59687ae68c0bf097c (UPSTREAM.md)
// Local packages of the repo (e.g. a shared core) are read from SOURCE, by imported symbol, so a change in an unrelated file of the
// package does not change every function. Generalised: the package map comes from options.localPackages
// (`{ "<package name>": "<package dir relative to the repo root>" }`), not from a constant.
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

/** Packages a codebase uses (a dependency in its package.json): `{ name: absolute src }`. */
export function packagesForCodebase(root, codebaseDir, localPackages = {}) {
  const pj = join(codebaseDir, 'package.json');
  if (!existsSync(pj)) return {};
  const deps = JSON.parse(readFileSync(pj, 'utf8')).dependencies ?? {};
  const out = {};
  for (const [name, dir] of Object.entries(localPackages)) {
    if (deps[name]) out[name] = resolve(root, dir, 'src');
  }
  return out;
}

const stripBom = (s) => (s.charCodeAt(0) === 0xfeff ? s.slice(1) : s);
const stripComments = (s) => stripBom(s).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/[^\n]*/g, '$1');

/** `{ a, b as c, type T }` -> original names (`a`, `b`, `T`). */
function namesFromBraces(inner) {
  return inner.split(',').map((p) => p.trim().replace(/^type\s+/, '')).filter(Boolean)
    .map((p) => p.split(/\s+as\s+/)[0].trim());
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

/**
 * Imports of local packages in a file's text.
 * @returns `[{ pkg, sub, names: string[] | null }]` - `names: null` = the whole package
 */
export function packageImports(text, pkgNames) {
  const src = stripComments(text);
  const out = [];
  for (const pkg of pkgNames) {
    const spec = `['"](${escapeRe(pkg)}(?:/[^'"]*)?)['"]`;
    const sub = (s) => (s.length > pkg.length ? s.slice(pkg.length + 1) : '');
    const clauseRe = '(\\{[^}]*\\}|\\*\\s+as\\s+\\w+|\\w+(?:\\s*,\\s*(?:\\{[^}]*\\}|\\*\\s+as\\s+\\w+))?)';
    for (const m of src.matchAll(new RegExp(`\\bimport\\s+(?:type\\s+)?${clauseRe}\\s*from\\s+${spec}`, 'g'))) {
      const clause = m[1];
      const braces = clause.match(/\{([^}]*)\}/);
      const whole = /\*\s+as\s+/.test(clause) || !braces || /^\s*\w+\s*,/.test(clause);
      out.push({ pkg, sub: sub(m[2]), names: whole ? null : namesFromBraces(braces[1]) });
    }
    for (const m of src.matchAll(new RegExp(`\\bexport\\s+(?:type\\s+)?(\\*|\\{[^}]*\\})\\s+from\\s+${spec}`, 'g'))) {
      out.push({ pkg, sub: sub(m[2]), names: m[1] === '*' ? null : namesFromBraces(m[1].slice(1, -1)) });
    }
    for (const m of src.matchAll(new RegExp(`\\b(?:import|require)\\(\\s*${spec}\\s*\\)`, 'g'))) {
      out.push({ pkg, sub: sub(m[1]), names: null });
    }
  }
  return out;
}

function resolveFile(base, fileSet) {
  for (const c of [`${base}.ts`, join(base, 'index.ts')]) if (fileSet.has(c)) return c;
  return null;
}

const DECL = (name) => new RegExp(
  `\\bexport\\s+(?:declare\\s+)?(?:default\\s+)?(?:async\\s+)?(?:abstract\\s+)?(?:function\\*?|const|let|var|class|type|interface|enum)\\s+${escapeRe(name)}\\b`);

/** Files that define `name` exported from `file` - through `export ... from` and `export * from` (recursively). Empty = not found. */
export function definingFiles(file, name, fileSet, seen = new Set()) {
  if (seen.has(file)) return [];
  seen.add(file);
  const src = stripComments(readFileSync(file, 'utf8'));
  if (DECL(name).test(src)) return [file];
  for (const m of src.matchAll(/\bexport\s+(?:type\s+)?\{([^}]*)\}\s*(?:from\s+['"]([^'"]+)['"])?/g)) {
    for (const part of m[1].split(',').map((p) => p.trim().replace(/^type\s+/, '')).filter(Boolean)) {
      const [orig, alias] = part.split(/\s+as\s+/).map((x) => x.trim());
      if ((alias ?? orig) !== name) continue;
      if (!m[2]) return [file];                          // local `export { name }`
      const t = resolveFile(resolve(dirname(file), m[2]), fileSet);
      if (!t) return [file];
      const r = definingFiles(t, orig, fileSet, seen);
      return r.length ? r : [t];
    }
  }
  for (const m of src.matchAll(/\bexport\s+\*\s+from\s+['"]([^'"]+)['"]/g)) {
    const t = resolveFile(resolve(dirname(file), m[1]), fileSet);
    if (!t) continue;
    const r = definingFiles(t, name, fileSet, seen);
    if (r.length) return r;
  }
  return [];
}

/** Targets of the edges for one package import: the package files the importing file really depends on. An unresolvable name -> the whole entry file. */
export function resolvePackageImport(imp, pkgSrc, fileSet) {
  const entry = resolveFile(imp.sub ? join(pkgSrc, imp.sub) : join(pkgSrc, 'index'), fileSet);
  if (!entry) return [];
  if (!imp.names) return [entry];
  const out = new Set(barelResidue(entry) ? [entry] : []);
  for (const n of imp.names) {
    const r = definingFiles(entry, n, fileSet);
    for (const f of r.length ? r : [entry]) out.add(f);
  }
  return [...out];
}

/**
 * A barrel is a file containing ONLY re-exports (and comments). Code in a barrel would not reach the fingerprint (edges bypass it).
 * @returns the text outside the re-exports (empty = a clean barrel)
 */
export function barelResidue(file) {
  return stripComments(readFileSync(file, 'utf8'))
    .replace(/\bexport\s+(?:type\s+)?(?:\*|\{[^}]*\})\s+from\s+['"][^'"]+['"]\s*;?/g, '')
    .split(/\r?\n/).map((l) => l.trim()).filter(Boolean).join('\n');
}
