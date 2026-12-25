// Ported from <upstream> scripts/deploy/lib/context.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// Shared load for the deploy CLIs (C4a, C4c-1 upstream): over ALL codebases of firebase.json. Every codebase has its own build (`<dir>/lib`),
// its own graph and its own fingerprints; the registry is checked against the union and against WHO exports a function (`owners`).
//
// Generalised: the project comes from the call context `ctx = { root, config }` (files.functionsRegistry, files.fingerprintsDir,
// adapterOptions.deploy-firebase), not from constants; the build loader is INJECTED (it runs the project's build in a child process, so it
// lives in host/ - a library does not start processes). `ROOT` / `FUNCTIONS_DIR` / `gitHead` of upstream are not ported: the root is
// `projectRootOf(ctx)`, the git helpers live in git/.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { dataPath, projectRootOf, readData, resolveOptions } from './options.mjs';
import { frozenPlanErrors } from './frozen-check.mjs';
import { checkRegistry } from './registry.mjs';
import { computeFingerprints } from './fingerprint.mjs';
import { scanAll, exportOwners } from './codebases.mjs';

/** Absolute path of the fingerprint file of a codebase (`files.fingerprintsDir`); an error when the config does not name the directory. */
export function fingerprintPath(ctx, codebase) {
  const dir = dataPath(ctx, 'fingerprintsDir');
  if (!dir) throw new Error('files.fingerprintsDir is not configured');
  if (!/^[a-z][a-z0-9-]*$/.test(codebase)) throw new Error(`codebase "${String(codebase).slice(0, 40)}" is not a valid codebase name`);
  return join(dir, `${codebase}.json`);
}

/**
 * Loads the build of every codebase, validates the registry against the builds (deep) and computes the fingerprints.
 *
 * @param ctx            `{ root, config }`
 * @param loadEndpoints  REQUIRED, injected: `(codebaseDir) -> { name: declaration }` (host/endpoints-loader.mjs)
 * @returns `{ endpoints, registry, regErrors, fingerprints, currentCodebase, scans }`; `currentCodebase` = `{ name: the codebase that exports it }`
 */
export function loadAndFingerprint({ ctx, loadEndpoints }) {
  if (typeof loadEndpoints !== 'function') throw new Error('loadEndpoints was not injected (the build loader belongs to host/; fail closed)');
  const root = projectRootOf(ctx);
  const opts = resolveOptions(ctx);
  const registry = readData(ctx, 'functionsRegistry');
  if (!registry) throw new Error('files.functionsRegistry is not configured');
  const scans = scanAll(root, { localPackages: opts.localPackages });
  const owners = exportOwners(scans);
  const endpoints = {};
  const reachable = {};
  const fingerprints = {};
  for (const s of scans) {
    const ep = loadEndpoints(s.dir);
    Object.assign(endpoints, ep);
    Object.assign(reachable, s.reachable);
    Object.assign(fingerprints, computeFingerprints({ repoRoot: root, functionsDir: s.dir, endpoints: ep, registry, codebase: s.codebase, localPackages: opts.localPackages }));
  }
  // The module ids are the registry's own (as in baseline-compare.mjs): the port has no platform.json of the product.
  const modules = new Set((registry.functions ?? []).map((f) => f.module).filter((m) => typeof m === 'string' && m && m !== 'legacy'));
  const regErrors = checkRegistry({
    reg: registry, exportNames: [...owners.keys()], modules, reachable, endpoints,
    pathExists: (p) => existsSync(join(root, p)),
    codebases: scans.map((s) => s.codebase), owners, extraCodebases: opts.extraCodebases,
  });
  regErrors.push(...frozenPlanErrors({ root, cfg: opts.frozen, scans, reg: registry })); // T94q (#1008): a broken locked copy stops the plan
  const currentCodebase = Object.fromEntries([...owners].map(([n, cbs]) => [n, cbs[0]]));
  return { endpoints, registry, regErrors, fingerprints, currentCodebase, scans };
}

/** The baseline file (`{ ... }`) or null when it does not exist. */
export function readBaseline(file) {
  if (!existsSync(file)) return null;
  return JSON.parse(readFileSync(file, 'utf8'));
}
