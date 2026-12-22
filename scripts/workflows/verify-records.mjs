#!/usr/bin/env node
// Ported from <upstream> scripts/deploy/verify-records.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
//
// scripts/workflows/verify-records.mjs - "the fingerprints agree with the plan / the code" (RELEASE-ROLLBACK-1). WRITES NOTHING.
//   node scripts/workflows/verify-records.mjs --records <dir> --plan plan.json --deployed a,b --commit <sha>   # job `records`: artifact vs. deployed tree + plan
//   node scripts/workflows/verify-records.mjs --base-ref origin/<defaultBranch> [--compute]                      # CI over a PR with fingerprints
//   ... --base-ref origin/<defaultBranch> --changed-only    # only writes `any=true|false` to GITHUB_OUTPUT (so the workflow can skip the build)
// Generalisation: the fingerprint directory is `files.fingerprintsDir` (was `deploy/fingerprints`); the logic is `verifyRecords` of the
// `deploy-firebase` adapter; `--compute` hashes the code with the adapter's `fingerprintProject` (needs a build). A project without the
// `firebase` deploy adapter has no fingerprints: exit 0 with a note (deploy-none = nothing to verify).
// Exit: 0 = agrees (or only warnings), 1 = proven mismatch, 2 = bad use / config.
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadProjectConfig, projectRoot } from '#core/config/index.mjs';
import { verifyRecords } from '#adapters/deploy-firebase/lib/verify-records.mjs';

const NAME = /^[A-Za-z0-9_.-]+\.json$/;
const REF = /^(?!-)[A-Za-z0-9_./-]+$/;
const readJson = (f) => JSON.parse(readFileSync(f, 'utf8'));

async function computeCurrent(root, config) {
  // Dynamic: the `--records` job (no build) does not load the adapter's heavy modules.
  const { loadCodebases } = await import('#adapters/deploy-firebase/index.mjs');
  const { loadEndpoints } = await import('#adapters/deploy-firebase/host/endpoints-loader.mjs');
  const { fingerprintProject } = await import('#adapters/deploy-firebase/lib/baseline-compare.mjs');
  const { hashesOnly } = await import('#adapters/deploy-firebase/lib/fingerprint.mjs');
  return hashesOnly(fingerprintProject({ ctx: { root, config }, loadCodebases, loadEndpoints }).fingerprints);
}

export async function main(argv = process.argv.slice(2), { out = console.log, err = console.error, env = process.env, cwd = process.cwd(), git = (root, ...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8' }), compute = computeCurrent } = {}) {
  const opt = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : null; };
  const root = resolve(projectRoot(env, cwd));
  let config;
  try { config = loadProjectConfig(root); } catch (e) { err(`verify-records: ${String(e.message).split('\n')[0]}`); return 2; }
  if (config.adapters.deploy !== 'firebase') { out(`verify-records: adapters.deploy is "${config.adapters.deploy}" - no fingerprints, nothing to verify`); return 0; }
  const fpDir = config.files.fingerprintsDir;
  if (!fpDir) { err('verify-records: files.fingerprintsDir is not configured (fail closed)'); return 2; }
  const files = [];
  let current = null;
  const recordsDir = opt('--records');
  const baseRef = opt('--base-ref');
  if (recordsDir) {
    const dir = join(resolve(recordsDir), fpDir);
    for (const f of (existsSync(dir) ? readdirSync(dir) : []).filter((x) => NAME.test(x)).sort()) {
      const prevFile = join(root, fpDir, f);
      files.push({ codebase: f.replace(/\.json$/, ''), prev: existsSync(prevFile) ? readJson(prevFile) : null, next: readJson(join(dir, f)) });
    }
  } else if (baseRef) {
    if (!REF.test(baseRef) || baseRef.includes('..')) { err('--base-ref: invalid ref'); return 2; }
    const changed = git(root, 'diff', '--name-only', `${baseRef}...HEAD`, '--', fpDir).split('\n').filter(Boolean);
    for (const p of changed) {
      const f = p.slice(fpDir.length + 1);
      if (!NAME.test(f) || !existsSync(join(root, p))) continue; // a deleted fingerprint file is for review, not for this check
      let prev = null;
      try { prev = JSON.parse(git(root, 'show', `${baseRef}:${p}`)); } catch { prev = null; }
      files.push({ codebase: f.replace(/\.json$/, ''), prev, next: readJson(join(root, p)) });
    }
    if (argv.includes('--changed-only')) { if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `any=${files.length > 0}\n`); out(`fingerprints changed against ${baseRef}: ${files.length > 0}`); return 0; }
    if (!files.length) { out(`No fingerprint changed against ${baseRef} - nothing to check.`); return 0; }
    if (argv.includes('--compute')) current = await compute(root, config);
  } else {
    err('usage: verify-records.mjs --records <dir> [--plan plan.json] [--deployed a,b] [--commit sha] | --base-ref <ref> [--compute]');
    return 2;
  }
  // The plan is missing (the artifact is uploaded with if-no-files-found: warn) -> no plan check, only a warning (lib: warnings).
  const planFile = opt('--plan');
  const plan = planFile && existsSync(planFile) ? readJson(planFile) : null;
  const deployedArg = opt('--deployed');
  const deployed = deployedArg != null ? new Set(deployedArg.split(',').map((s) => s.trim()).filter(Boolean)) : null;
  const { errors, warnings, touched } = verifyRecords({ files, commit: opt('--commit'), plan, deployed, current, dir: fpDir });
  if (planFile && !plan) warnings.unshift(`plan ${planFile} is missing - the "plan deployed it" check is skipped`);
  for (const w of warnings) out(`::warning::verify-records: ${w}`);
  out(`Fingerprints: ${files.map((f) => f.codebase).join(', ')} · new fingerprint: ${touched.length ? touched.join(', ') : '-'}`);
  if (errors.length) {
    for (const e of errors) err(`❌ ${e}`);
    err('Fingerprints do NOT agree - the PR must not be merged (the next plan would lie).');
    return 1;
  }
  out(`✅ fingerprints agree${warnings.length ? ' (with a warning)' : ''}${plan ? ' with the plan' : ''}${deployed ? ' and with the list of deployed functions' : ''}${current ? ' and with the code' : ''}.`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().then((c) => { process.exitCode = c; }, (e) => { console.error(`❌ verify-records: ${e.message}`); process.exitCode = 2; });
