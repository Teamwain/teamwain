// Ported from <upstream> scripts/deploy/lib/fingerprint.mjs @ 9e9928a761237dd9cd9611c59687ae68c0bf097c (UPSTREAM.md)
// Function fingerprint: changes exactly when the deployed function would change. Parts: code (closure of the function's file +
// the index.ts core), deps (package.json without dev tooling, lockfile without local packages), extra (registry extraInputs),
// config (the built endpoint declaration), codebase.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { buildGraph, exportsFromIndex, indexCore, transitiveFiles } from './graph.mjs';
import { packagesForCodebase } from './packages.mjs';
import { realInside } from './options.mjs';

/** Version of the fingerprint computation. A different version = not comparable with stored fingerprints. */
export const FINGERPRINT_FORMAT = 3;

const sha = (data) => createHash('sha256').update(data).digest('hex');

/** Content for hashing: BOM removed, LF line ends. Binary files unchanged. */
export function normalizedContent(buf) {
  const isText = !buf.subarray(0, 8000).includes(0);
  if (!isText) return buf;
  let s = buf.toString('utf8');
  if (s.charCodeAt(0) === 0xfeff) s = s.slice(1);
  return Buffer.from(s.replace(/\r\n/g, '\n'), 'utf8');
}

export const fileHash = (abs) => sha(normalizedContent(readFileSync(abs)));

const posix = (p) => p.split(sep).join('/');

function listFiles(abs) {
  if (!existsSync(abs)) return [];
  if (statSync(abs).isFile()) return [abs];
  const out = [];
  for (const e of readdirSync(abs, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === 'dist' || e.name === '.astro') continue;
    out.push(...listFiles(join(abs, e.name)));
  }
  return out;
}

/** Stable JSON: object keys sorted. */
export function canonical(v) {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;
  return JSON.stringify(v);
}

/** Codebase files that go into `deps` whole. `package.json` is handled separately (`packageJsonForDeps`). */
const DEP_FILES = ['tsconfig.json'];

/** Dev dependencies that still affect the deployed artefact: `build` = `tsc`, so the `typescript` version changes `lib/`. They stay in `deps`. */
export const BUILD_TOOLCHAIN = new Set(['typescript']);

const stripBom = (s) => (s.charCodeAt(0) === 0xfeff ? s.slice(1) : s);

/** Package name from a lockfile `packages` key (`node_modules/a/node_modules/@s/b` -> `@s/b`). */
const lockKeyName = (key) => key.slice(key.lastIndexOf('node_modules/') + 'node_modules/'.length);

/** `devDependencies` without the toolchain's exclusion (only the toolchain stays). */
const keptDevDependencies = (dev) => Object.fromEntries(Object.entries(dev ?? {}).filter(([n]) => BUILD_TOOLCHAIN.has(n)));

/** Lockfile v1/v2 `dependencies` tree without `dev: true` entries, recursively. */
function pruneDevTree(deps) {
  for (const [name, entry] of Object.entries(deps)) {
    if (entry?.dev === true && !BUILD_TOOLCHAIN.has(name)) { delete deps[name]; continue; }
    if (entry?.dependencies) pruneDevTree(entry.dependencies);
  }
}

/** `package.json` for `deps`: no `devDependencies` (except the toolchain). Canonical shape - whitespace and key order do not matter. */
export function packageJsonForDeps(text) {
  const pj = JSON.parse(stripBom(text));
  const kept = keptDevDependencies(pj.devDependencies);
  if (Object.keys(kept).length) pj.devDependencies = kept; else delete pj.devDependencies;
  return pj;
}

/**
 * `package-lock.json` without the local packages and without dev dependencies. The integrity of a local package is the hash of its
 * tarball: if it stayed, every change of the shared core would change `deps` of every function. `dev: true` entries and the root
 * `devDependencies` are gone (format 3); `devOptional: true` stays.
 */
export function lockWithoutLocalPackages(lockText, localPackages = {}) {
  const lock = JSON.parse(stripBom(lockText));
  for (const name of Object.keys(localPackages)) {
    if (lock.packages) delete lock.packages[`node_modules/${name}`];
    if (lock.dependencies) delete lock.dependencies[name];
  }
  if (lock.packages) {
    for (const [key, entry] of Object.entries(lock.packages)) {
      if (key === '') {
        const kept = keptDevDependencies(entry.devDependencies);
        if (Object.keys(kept).length) entry.devDependencies = kept; else delete entry.devDependencies;
      } else if (entry?.dev === true && !BUILD_TOOLCHAIN.has(lockKeyName(key))) delete lock.packages[key];
    }
  }
  if (lock.dependencies) pruneDevTree(lock.dependencies);
  return lock;
}

/**
 * Function fingerprints.
 *
 * @param repoRoot      repo root (paths in the fingerprint are relative to it)
 * @param functionsDir  codebase dir (contains `src/`, `package-lock.json`)
 * @param endpoints     `{ name: normalised declaration }` from the build
 * @param registry      function registry (codebase, extraInputs) - optional
 * @param codebase      codebase to compute for; without it taken from the registry
 * @param localPackages `{ package name: dir relative to repoRoot }` (options.localPackages)
 * @returns `{ name: { hash, parts } }`
 */
export function computeFingerprints({ repoRoot, functionsDir, endpoints, registry = null, codebase: cbIn = null, localPackages = {} }) {
  const root = resolve(repoRoot);
  const fdir = resolve(functionsDir);
  const src = join(fdir, 'src');
  const packages = packagesForCodebase(root, fdir, localPackages);
  const { forward } = buildGraph(src, { packages });
  const exports = exportsFromIndex(src);
  const core = indexCore(src, forward);
  const regByName = new Map((registry?.functions ?? []).map((f) => [f.name, f]));

  // Nothing outside the project is hashed or read (a symlink leading out is an error, not a silently different fingerprint).
  const guard = (abs) => realInside(root, abs, 'fingerprint input');
  const read = (abs) => { guard(abs); return readFileSync(abs, 'utf8'); };
  const hashCache = new Map();
  const h = (abs) => {
    if (!hashCache.has(abs)) hashCache.set(abs, (guard(abs), fileHash(abs)));
    return hashCache.get(abs);
  };
  const entries = (files) => [...files].map((f) => [posix(relative(root, f)), h(f)])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));

  const lockPath = join(fdir, 'package-lock.json');
  const localPkgMeta = Object.entries(packages).sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, pkgSrc]) => {
    const pdir = dirname(pkgSrc);
    const pj = JSON.parse(read(join(pdir, 'package.json')));
    const tsc = join(pdir, 'tsconfig.json');
    return [name, { peerDependencies: pj.peerDependencies ?? {}, dependencies: pj.dependencies ?? {},
      tsconfig: existsSync(tsc) ? h(tsc) : null }];
  });
  const pjPath = join(fdir, 'package.json');
  const deps = sha(canonical([
    ...(existsSync(pjPath) ? [['package.json', sha(canonical(packageJsonForDeps(read(pjPath))))]] : []),
    ...DEP_FILES.filter((n) => existsSync(join(fdir, n))).map((n) => [n, h(join(fdir, n))]),
    ...(existsSync(lockPath) ? [['package-lock.json', sha(canonical(lockWithoutLocalPackages(read(lockPath), localPackages)))]] : []),
    ...localPkgMeta,
  ]));
  const coreText = sha(normalizedContent(Buffer.from(core.text, 'utf8')));

  const out = {};
  for (const [name, file] of [...exports].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const ep = endpoints[name];
    if (!ep) throw new Error(`${name}: the endpoint declaration from the build is missing - is the build fresh?`);
    const reg = regByName.get(name);
    const code = sha(canonical({ files: entries(new Set([...transitiveFiles(file, forward), ...core.files])), indexCore: coreText }));
    const extraFiles = (reg?.extraInputs ?? []).flatMap((p) => listFiles(join(root, p)));
    const extra = extraFiles.length ? sha(canonical(entries(extraFiles))) : null;
    const config = sha(canonical(ep));
    const codebase = cbIn ?? reg?.codebase ?? 'default';
    const parts = { code, deps, extra, config, codebase };
    out[name] = { hash: sha(canonical(parts)).slice(0, 16), parts };
  }
  return out;
}

/** Just `{ name: hash }` - the shape of a stored fingerprint file. */
export const hashesOnly = (fps) => Object.fromEntries(Object.entries(fps).map(([n, v]) => [n, v.hash]));
