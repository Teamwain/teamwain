#!/usr/bin/env node
// scripts/workflows/trusted-project.mjs - the trusted part of the project data, taken from the default branch with `git archive`.
// Generalisation of the upstream step "classifier and area map from origin/master, NOT from the PR checkout" (pr-tests.yml): a PR must not
// change the rules by which it is tested. The config is read from <ref>, validated, and the files it names (`files.*`) are extracted
// together with it into <dest>; the teamwain code (from the pinned ref) then runs with TEAMWAIN_PROJECT_ROOT=<dest>.
//   node scripts/workflows/trusted-project.mjs --ref origin/<defaultBranch> --dest <dir> [--print-digest]
//   node scripts/workflows/trusted-project.mjs --digest-of <dir>      (prints `digest: <sha256>` of a tree; merge-pr uses both through a child process, cwd = its checkout)
// Exit: 0 = extracted, 2 = bad input / the ref has no valid teamwain.config.json (fail closed - the caller falls back to the full suite).
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { CONFIG_FILE, parseProjectConfig, findingsAllowlistPath } from '#core/config/index.mjs';

export const REF_RE = /^(?!-)[A-Za-z0-9_./-]+$/;

/** Paths of the project that steer a check: the config file and every `files.*` entry (files or directories). */
export function trustedPaths(config) {
  return [...new Set([CONFIG_FILE, ...Object.values(config.files ?? {}), findingsAllowlistPath(config)])];
}

const defaultGit = (args, opts = {}) => execFileSync('git', args, { encoding: opts.buffer ? 'buffer' : 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });

/**
 * Digest of a directory tree: every entry with its type and permission bits plus the sha256 of file contents (link targets for symlinks), like
 * the upstream `trusted_digest` of merge-pr.sh. The caller keeps it in memory only - code of a PR runs under the same uid and could rewrite a stored copy.
 */
export function treeDigest(dir) {
  const lines = [];
  const walk = (rel) => {
    for (const name of readdirSync(join(dir, rel)).sort()) {
      const p = rel ? `${rel}/${name}` : name;
      const st = lstatSync(join(dir, p));
      const type = st.isSymbolicLink() ? 'l' : st.isDirectory() ? 'd' : st.isFile() ? 'f' : 'o';
      const mode = (st.mode & 0o7777).toString(8);
      let body = '';
      if (type === 'f') body = createHash('sha256').update(readFileSync(join(dir, p))).digest('hex');
      if (type === 'l') body = readlinkSync(join(dir, p));
      lines.push(`${type} ${mode} ${p} ${body}`);
      if (type === 'd') walk(p);
    }
  };
  walk('');
  return createHash('sha256').update(lines.join('\n')).digest('hex');
}

/** Extracts the trusted subset of `ref` into `dest` (recreated). Returns the list of extracted paths. Throws on any problem. */
export function materialize({ ref, dest, git = defaultGit, untar = (buf, to) => execFileSync('tar', ['-x', '-C', to], { input: buf }) }) {
  if (typeof ref !== 'string' || !REF_RE.test(ref) || ref.includes('..')) throw new Error(`invalid ref: ${JSON.stringify(ref)}`);
  if (!dest) throw new Error('--dest is required');
  const config = parseProjectConfig(JSON.parse(git(['show', `${ref}:${CONFIG_FILE}`])));
  const present = trustedPaths(config).filter((p) => git(['ls-tree', '--name-only', ref, '--', p]).trim() !== '');
  const to = resolve(dest);
  rmSync(to, { recursive: true, force: true });
  mkdirSync(to, { recursive: true });
  untar(git(['archive', '--format=tar', ref, '--', ...present], { buffer: true }), to);
  return present;
}

export function main(argv = process.argv.slice(2), { log = console.log, err = console.error, ...deps } = {}) {
  const opt = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : null; };
  try {
    if (opt('--digest-of')) { log(`digest: ${treeDigest(resolve(opt('--digest-of')))}`); return 0; }
    const paths = materialize({ ref: opt('--ref'), dest: opt('--dest'), ...deps });
    log(`trusted project: ${paths.length} path(s) from ${opt('--ref')}`);
    if (argv.includes('--print-digest')) log(`digest: ${treeDigest(resolve(opt('--dest')))}`);
    return 0;
  } catch (e) {
    err(`trusted-project: ${String(e.message).split('\n')[0]}`);
    return 2;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main();
