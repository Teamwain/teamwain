#!/usr/bin/env node
// Ported from <upstream> scripts/deploy/rebaseline.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// Recomputes the fingerprints of a DEPLOYED commit with the current computation (D96 b). Nothing is deployed. Dry-run by default.
//   node adapters/deploy-firebase/bin/rebaseline.mjs --config teamwain.config.json --ref deploy/default/2026-10-06-1530 [--write]
// When: after a change of FINGERPRINT_FORMAT - the stored fingerprints describe production but with the old computation.
// Steps: `git worktree add --detach` into a temp dir (no hooks) -> `node_modules` of every codebase COPIED from the main tree (a worktree has none) ->
// the codebase build (`npm run build` with an empty HOME, the only command started) -> fingerprints -> (with --write) the files of `files.fingerprintsDir`.
// node_modules are those of the MAIN tree, not of --ref (a copy, not a link: the build of --ref cannot write into them): the fingerprint does not
// read them (deps come from the --ref lockfile), only the build and the declarations do.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseProjectConfig } from '#core/config/index.mjs';
import { loadCodebases } from '../index.mjs';
import { makeGit } from '../git/baseline-git.mjs';
import { loadEndpoints } from '../host/endpoints-loader.mjs';
import { FINGERPRINT_FORMAT, hashesOnly } from '../lib/fingerprint.mjs';
import { fingerprintPath, fingerprintProject } from '../lib/baseline-compare.mjs';
import { projectRootOf } from '../lib/options.mjs';
import { safeTarget } from '../lib/baseline-apply.mjs';
import { copyNodeModules, treeCodeEnv } from '../lib/ref-build.mjs';

const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
/** The one command this tool starts: the build of a codebase. */
export const defaultBuild = (dir) => {
  const tree = treeCodeEnv();             // the build of a foreign tree: allow-listed environment + an empty HOME (POUCENI #1278 upstream)
  try { return execFileSync(npm, ['run', 'build'], { cwd: dir, env: tree.env, stdio: ['ignore', 'ignore', 'inherit'], shell: process.platform === 'win32' }); } finally { tree.cleanup(); }
};

export function parseArgs(argv) {
  const opt = (n) => { const eq = argv.find((a) => a.startsWith(`${n}=`)); if (eq) return eq.slice(n.length + 1); const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : null; };
  return { config: opt('--config') ?? 'teamwain.config.json', ref: opt('--ref'), write: argv.includes('--write') };
}

/** Run with injected pieces (tests): returns the exit code. */
export async function main(argv, deps = {}) {
  const { stdout = console.log, stderr = console.error, makeGitFor = makeGit, loadEndpointsFn = loadEndpoints, build = defaultBuild, now = () => new Date().toISOString() } = deps;
  const { config, ref, write } = parseArgs(argv);
  if (!ref) { stderr('usage: rebaseline.mjs --config <file> --ref <commit|tag> [--write]'); return 2; }
  const file = resolve(config);
  let ctx;
  try { ctx = { root: dirname(file), config: parseProjectConfig(JSON.parse(readFileSync(file, 'utf8'))) }; } catch (e) { stderr(`rebaseline: ${e.message.split('\n')[0]}`); return 2; }
  const root = projectRootOf(ctx);
  const git = makeGitFor(root);
  const exitCode = 0;
  try {
    const sha = git.resolveCommit(ref);                                  // the ref is validated (no leading -)
    const result = git.withWorktree(sha, (wt) => {
      const wtCtx = { ...ctx, root: wt };
      for (const cb of loadCodebases(wtCtx)) {
        const main = join(root, cb.rel, 'node_modules'); const dest = join(cb.dir, 'node_modules');
        if (!existsSync(main)) throw new Error(`${cb.rel}/node_modules is missing in the main tree - install the dependencies first`);
        if (!existsSync(dest)) {
          // POUCENI(#1278) upstream: a COPY of node_modules (not a symlink) - the build of --ref must not write into the dependencies of the main tree.
          const { ms, bytes } = copyNodeModules(main, dest);
          stdout(`${cb.rel}/node_modules copied (${(bytes / 1048576).toFixed(0)} MB, ${ms} ms)`);
        }
        stdout(`build ${cb.codebase} (${cb.rel})...`);
        build(cb.dir);
      }
      return fingerprintProject({ ctx: wtCtx, loadCodebases, loadEndpoints: loadEndpointsFn });
    });
    if (result.errors.length) { stderr(`records != code in the tree ${sha.slice(0, 8)} (${result.errors.length}) - nothing written\n${result.errors.slice(0, 5).join('\n')}`); return 1; }
    const all = hashesOnly(result.fingerprints);
    const recordedAt = now();
    for (const cb of [...new Set(Object.values(result.currentCodebase))].sort()) {
      const functions = Object.fromEntries(Object.entries(all).filter(([n]) => result.currentCodebase[n] === cb).sort(([a], [b]) => (a < b ? -1 : 1)));
      const target = fingerprintPath(ctx, cb);
      safeTarget(ctx, target);          // review of PR #44: nearest existing ancestor (a new fingerprints dir), dangling symlink refused
      const rec = { commit: sha, recordedAt, codebase: cb, format: FINGERPRINT_FORMAT, note: `rebaseline ${ref}`, functions };
      if (write) { mkdirSync(dirname(target), { recursive: true }); writeFileSync(target, `${JSON.stringify(rec, null, 2)}\n`, 'utf8'); }
      stdout(`${write ? 'written' : '(dry-run) would write'} ${target}: ${Object.keys(functions).length} functions (format ${FINGERPRINT_FORMAT}, commit ${sha.slice(0, 8)})`);
    }
  } catch (e) { stderr(`rebaseline: ${e.message}`); return e.exitCode ?? 2; }
  return exitCode;
}

if (import.meta.url === `file://${process.argv[1]}`) process.exitCode = await main(process.argv.slice(2));
