// Ported from <upstream> scripts/deploy/lib/preflight.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// Check of the environment BEFORE a manual batch from a laptop (AC manual batch, 13 Oct 2026).
//
// Why: the batch of 13 Oct failed halfway on a missing node_modules of a hosting tree and the push of the fingerprints stopped on a missing
// node_modules of another tree. Both could have been seen beforehand, in a second, without a network. Only the disk is read: every tree that a
// build / predeploy / pre-push needs must have a non-empty `node_modules`, and the vendored platform core (pitfall 61) must match the tarball.
// Generalised: the trees outside the codebases come from the config (`adapterOptions.deploy-firebase.preflight`), not from a hard-coded PM list.
//
// PURE functions over the file system (no network, no git), paths via path.join - they run on Windows too.

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const DIR_RE = /^(?!\/)(?!.*(^|\/)\.\.(\/|$))[A-Za-z0-9._/-]+$/;
const MODES = ['deploy', 'push', 'all'];

/** `npm ci` always writes `.package-lock.json`; without it one entry is enough (a junction to the main repo, pitfall 64). */
export function hasInstalledModules(treeDir) {
  const nm = join(treeDir, 'node_modules');
  if (!existsSync(nm)) return false;
  if (existsSync(join(nm, '.package-lock.json'))) return true;
  try { return readdirSync(nm).some((n) => !n.startsWith('.')); } catch { return false; }
}

/** The command that installs node_modules (the root has `npm ci`, the others `npm --prefix <x> ci`). The dir is validated: it goes into text a human pastes. */
export function installCommand(dir) {
  if (dir !== '.' && !DIR_RE.test(dir)) throw new Error(`not a safe tree directory: ${JSON.stringify(String(dir).slice(0, 60))}`);
  return dir === '.' ? 'npm ci' : `npm --prefix ${dir} ci`;
}

/**
 * Trees to check. `mode`: 'deploy' (build + predeploy + hosting), 'push' (pre-push), 'all' (both - before a manual batch, because
 * `record --pr` and a push follow it).
 * @param codebases `[{ rel, codebase }]` (loadCodebases) - each is a deploy tree
 * @param extra     `{ deployTrees: [{ dir, why }], pushTrees: [{ dir, why }] }` from the config
 * @returns [{ dir, why }] only those that have a package.json (a tree without it installs nothing)
 */
export function treesFor(root, mode = 'all', { codebases = [], extra = {} } = {}) {
  if (!MODES.includes(mode)) throw new Error(`unknown preflight mode "${mode}"`);
  const out = new Map();
  const add = (dir, why) => {
    installCommand(dir);                                              // validates the directory taken from data
    if (existsSync(join(root, dir, 'package.json'))) out.set(dir, out.has(dir) ? `${out.get(dir)}; ${why}` : why);
  };
  if (mode === 'deploy' || mode === 'all') {
    add('.', 'root: tools and tests');
    for (const cb of codebases) add(cb.rel, `codebase ${cb.codebase}: predeploy build`);
    for (const t of extra.deployTrees ?? []) add(t.dir, t.why);
  }
  if (mode === 'push' || mode === 'all') for (const t of extra.pushTrees ?? []) add(t.dir, t.why);
  return [...out].map(([dir, why]) => ({ dir, why }));
}

/**
 * Vendored core (pitfall 61): installed copy <-> tarball <-> integrity in the lockfile, for every codebase that uses the core.
 * Uses the functions of the project's vendoring tool WITHOUT building the core; they are injected (they are project code).
 * @param vendor  `{ PKG_NAME, VENDOR_FILE, tarballContent, installedDiff, lockIntegrity, prepareFix? }` - `prepareFix(codebase)` = the command
 *                that rebuilds the tarball and unpacks it cleanly (upstream `vendor-core.mjs --prepare --codebase=<name>`), default is a plain hint
 */
export function checkVendoredCore(root, codebases, vendor) {
  const problems = [];
  const { PKG_NAME, VENDOR_FILE, tarballContent, installedDiff, lockIntegrity } = vendor;
  for (const cb of codebases) {
    const dir = join(root, cb.rel);
    const pkgPath = join(dir, 'package.json');
    if (!existsSync(pkgPath)) continue;
    const dep = JSON.parse(readFileSync(pkgPath, 'utf8').replace(/^\ufeff/, '')).dependencies?.[PKG_NAME];
    if (!dep) continue;
    // DLUH-135 cut 1 upstream (#1247): the copy AND a missing tarball are fixed by the prepare mode of the vendoring tool (lockfile and package.json stay).
    const fix = vendor.prepareFix?.(cb.codebase) ?? 'run the vendoring tool of the project in prepare mode';
    const tgz = join(dir, 'vendor', VENDOR_FILE);
    if (!existsSync(tgz)) { problems.push({ dir: cb.rel, problem: `vendor/${VENDOR_FILE} is missing`, fix }); continue; }
    if (!hasInstalledModules(dir)) continue; // a missing node_modules is already reported by the tree check
    // DLUH-135 cut 4 upstream: the tarball is built on every build, so any core `integrity` in the lockfile = EINTEGRITY in Cloud Build.
    if (lockIntegrity(dir)) problems.push({ dir: cb.rel, problem: 'package-lock.json has an integrity of the core (npm ci would fail on EINTEGRITY; the tarball is built by prepare)', fix: 'run the vendoring tool of the project' });
    const diff = installedDiff(dir, tarballContent(tgz));
    if (diff.length) problems.push({ dir: cb.rel, problem: `installed copy of ${PKG_NAME} != tarball (pitfall 61: ${diff.slice(0, 3).join(', ')}${diff.length > 3 ? ', ...' : ''})`, fix });
  }
  return problems;
}

/** The whole preflight. @returns `{ problems: [{ dir, problem, fix }], checked: [dir...] }` (empty `problems` = fine). */
export function runPreflight(root, { mode = 'all', codebases = [], extra = {}, vendor = null } = {}) {
  const trees = treesFor(root, mode, { codebases, extra });
  const problems = [];
  for (const t of trees) {
    if (!hasInstalledModules(join(root, t.dir))) problems.push({ dir: t.dir, problem: `node_modules is missing (${t.why})`, fix: installCommand(t.dir) });
  }
  if (vendor && (mode === 'deploy' || mode === 'all')) problems.push(...checkVendoredCore(root, codebases, vendor));
  return { problems, checked: trees.map((t) => t.dir) };
}

/** Text for the terminal; no problems -> a single OK line. */
export function formatPreflight({ problems, checked }) {
  if (!problems.length) return `preflight OK: node_modules and the vendored core are in order (${checked.join(', ')})`;
  const out = [`preflight FAILED: ${problems.length} problems - the batch would fail halfway. Fix them and run again:`];
  for (const p of problems) out.push(`   - ${p.dir}: ${p.problem}\n       -> ${p.fix}`);
  return out.join('\n');
}
