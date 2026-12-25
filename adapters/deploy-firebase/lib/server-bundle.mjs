// Ported from <upstream> scripts/deploy/lib/server-bundle.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// The SSR bundle of the web for a function that serves SSR pages from a COPY of the web build.
//
// WHY (upstream, WEB-009): the function fingerprint (`extraInputs` of the registry) follows the web SOURCE, not that copy, so the plan says
// "CHANGED" even when the web build or the copy step did not run. The fast deploy uses a firebase config WITHOUT `predeploy`, so neither
// step runs for it and an OLD bundle gets deployed as a new one. The server window does both in its workflow; this guards a local run.
//
// The functions are pure (paths are supplied), except for the file reads in `checkServerBundle`. Only node: built-ins.
// Generalised: the layout of the product (the web source prefix of `extraInputs`, the web build directory, its copy and the commands that
// refresh them) was a constant upstream; here it is project data the CALLER passes - there is no built-in layout.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

/** Functions of `names` that serve the SSR bundle of the web (their `extraInputs` point into the web source prefix). */
export function functionsNeedingServerBundle(registry, names, { webPrefix } = {}) {
  if (typeof webPrefix !== 'string' || !webPrefix) throw new Error('functionsNeedingServerBundle: webPrefix (the source prefix of extraInputs) is required');
  const wanted = new Set(names);
  return registry.functions
    .filter((f) => wanted.has(f.name) && (f.extraInputs ?? []).some((p) => p.replace(/\\/g, '/').startsWith(webPrefix)))
    .map((f) => f.name)
    .sort();
}

/** All files under `dir` as Map(relative path -> { size, mtimeMs, full }); no `node_modules`, no `.git`. */
function walk(dir, base = dir, out = new Map()) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === '.git') continue;
    const full = join(dir, e.name);
    if (e.isDirectory()) walk(full, base, out);
    else if (e.isFile()) {
      const st = statSync(full);
      out.set(full.slice(base.length + 1).replace(/\\/g, '/'), { size: st.size, mtimeMs: st.mtimeMs, full });
    }
  }
  return out;
}

const sha = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');

/** The newest mtime of the sources (files and folders of `extraInputs`); missing paths are skipped. */
function newestMtime(root, paths) {
  let newest = 0;
  for (const p of paths) {
    const full = join(root, p);
    if (!existsSync(full)) continue;
    const st = statSync(full);
    if (st.isFile()) newest = Math.max(newest, st.mtimeMs);
    else for (const f of walk(full).values()) newest = Math.max(newest, f.mtimeMs);
  }
  return newest;
}

/**
 * Checks that the copy is a fresh copy of a fresh web build; both directories are required parameters.
 * @param root     repo root
 * @param sources  `extraInputs` of the function (web source) - the build must not be older than the newest of them
 * @returns `{ ok, problems: string[] }`; `problems` are sentences for a human
 */
export function checkServerBundle({ root, sources = [], distDir, copyDir }) {
  if (!distDir || !copyDir) throw new Error('checkServerBundle: distDir and copyDir are required (project layout; no built-in default)');
  const problems = [];
  const dist = join(root, distDir);
  const copy = join(root, copyDir);
  if (!existsSync(dist)) problems.push(`${distDir} does not exist - the web build did not run`);
  if (!existsSync(copy)) problems.push(`${copyDir} does not exist - the copy step did not run`);
  if (problems.length) return { ok: false, problems };

  const a = walk(dist);
  const b = walk(copy);
  const missing = [...a.keys()].filter((k) => !b.has(k));
  const extra = [...b.keys()].filter((k) => !a.has(k));
  const changed = [...a.keys()].filter((k) => b.has(k) && (a.get(k).size !== b.get(k).size || sha(a.get(k).full) !== sha(b.get(k).full)));
  if (missing.length || extra.length || changed.length) {
    const sample = [...missing, ...extra, ...changed].slice(0, 3).join(', ');
    problems.push(`${copyDir} differs from ${distDir} (missing ${missing.length}, extra ${extra.length}, different content ${changed.length}; e.g. ${sample}) - run the copy step`);
  }
  const newestDist = Math.max(0, ...[...a.values()].map((f) => f.mtimeMs));
  const newestSrc = newestMtime(root, sources);
  if (newestSrc > newestDist) {
    problems.push(`the web source is newer than ${distDir} - the web build is old (build the web, then copy it)`);
  }
  return { ok: problems.length === 0, problems };
}
