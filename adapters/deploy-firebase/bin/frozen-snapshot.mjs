#!/usr/bin/env node
// Ported from <upstream> scripts/deploy/frozen-snapshot.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md) - the CLI (WEB-103 upstream).
//   frozen-snapshot.mjs --config C --ref <commit>            generate the locked copy + manifest (paths: adapterOptions.deploy-firebase.frozen)
//   frozen-snapshot.mjs --config C --check                   the copy == the manifest (no git, fast)
//   frozen-snapshot.mjs --config C --check --ref <commit>    + the copy == what <commit> would generate
// `--ref` is the commit that RUNS IN PRODUCTION, so frozen functions run the same code after the deploy as today.
// It writes ONLY files of the project (the copy and the manifest, both inside the project); it touches no cloud, no IAM and no other repository.
// Exit: 0 = done / the copy agrees; 1 = a difference; 2 = bad input / no `frozen` setting.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { CliUsageError, exitCodeOf, loadCliContext, safeMessage, valueOf } from '../lib/cli-support.mjs';
import { checkSnapshotIntegrity, presentFiles, readManifest } from '../lib/frozen.mjs';
import { buildSnapshot, manifestFor, writeSnapshot } from '../lib/frozen-snapshot.mjs';

const REF_RE = /^[A-Za-z0-9._/-]{1,100}$/;

/** Git is injected: `git(args, { cwd, input?, encoding? })`. The default only reads the repository (`rev-parse`, `archive`). */
const realGit = (args, { cwd, input, encoding } = {}) => execFileSync('git', args, { cwd, input, encoding, maxBuffer: 1 << 30 });

/** The tree of `ref` (only what the graph needs) in a temporary directory. */
function checkoutRef(root, ref, cfg, git, tar) {
  const dir = mkdtempSync(join(tmpdir(), 'frozen-snapshot-'));
  const paths = [cfg.srcDir, join(dirname(cfg.srcDir), 'package.json').split('\\').join('/'), ...(cfg.core ? [dirname(cfg.core.srcDir)] : [])];
  tar(git(['archive', '--format=tar', ref, ...paths], { cwd: root }), dir);
  return dir;
}
const realTar = (buf, dir) => execFileSync('tar', ['-x', '-C', dir], { input: buf });

export async function main(argv, { stdout = console.log, stderr = console.error, git = realGit, tar = realTar } = {}) {
  try {
    const { root, opts } = loadCliContext(argv);
    const cfg = opts.frozen;
    if (!cfg) throw new CliUsageError('adapterOptions.deploy-firebase.frozen is not set - this project has no frozen snapshot');
    const ref = valueOf(argv, 'ref');
    if (ref === null || (ref !== undefined && !REF_RE.test(ref))) throw new CliUsageError('--ref needs a commit (letters, digits, . _ / -)');
    const check = argv.includes('--check');
    if (!check && !ref) throw new CliUsageError('usage: --ref <commit> | --check [--ref <commit>]');
    const full = ref ? git(['rev-parse', '--verify', `${ref}^{commit}`], { cwd: root, encoding: 'utf8' }).trim() : null;
    if (check) {
      const manifest = readManifest(root, cfg);
      const errors = checkSnapshotIntegrity({ manifest, present: presentFiles(root, cfg), cfg });
      if (ref && manifest) {
        const tree = checkoutRef(root, full, cfg, git, tar);
        try {
          const want = manifestFor(buildSnapshot(tree, full, cfg), manifest.ref, cfg);
          if (JSON.stringify(want.files) !== JSON.stringify(manifest.files)) errors.push({ fn: '(frozen copy)', msg: `the manifest differs from the copy generated from ${ref}` });
        } finally { rmSync(tree, { recursive: true, force: true }); }
      }
      if (errors.length) { for (const e of errors) stderr(`  ❌ ${e.msg}`); stderr(`❌ frozen copy: ${errors.length} difference(s)`); return 1; }
      stdout(`✅ frozen copy: ${manifest?.files.length ?? 0} files == manifest${manifest ? ` (ref ${manifest.ref.slice(0, 12)})` : ''}${ref ? `, == generated from ${ref}` : ''}`);
      return 0;
    }
    const tree = checkoutRef(root, full, cfg, git, tar);
    try {
      const snap = buildSnapshot(tree, full, cfg);
      writeSnapshot(root, snap, full, cfg);
      stdout(`✅ frozen copy from ${full.slice(0, 12)}: ${Object.keys(snap.files).length} files -> ${cfg.dir}/, manifest ${cfg.manifest}`);
    } finally { rmSync(tree, { recursive: true, force: true }); }
    return 0;
  } catch (e) {
    stderr(`frozen-snapshot: ${safeMessage(e)}`);
    return exitCodeOf(e, 2);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await main(process.argv.slice(2));
