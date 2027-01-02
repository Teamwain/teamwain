#!/usr/bin/env node
// Ported from <upstream> scripts/deploy/record.mjs @ 9e9928a761237dd9cd9611c59687ae68c0bf097c (UPSTREAM.md)
// After a SUCCESSFUL deploy writes the fingerprints (C4a, D39) into `<files.fingerprintsDir>/<codebase>.json`; the git tag is only printed.
//   node adapters/deploy-firebase/bin/record.mjs --config teamwain.config.json --codebase=X --only a,b,c   # only the really deployed ones
//   node adapters/deploy-firebase/bin/record.mjs --config teamwain.config.json --codebase=X --all --yes    # the whole codebase; without --yes a dry-run
//   ... --dry-run                                                                                          # shows what would be written
//   ... --pr                                                                                               # + record branch, PR and an APPROVED merge (--only only)
// Without --only and without --all the tool ends with an error and writes nothing (T-RECORD-SAFE). It refuses to write when the inputs of
// the fingerprint differ from HEAD - the record would not match the commit written into it. `--pr` never merges without
// `requireApproval(merge-records-pr)`; no approval = the PR stays open and the exit code is 3. Writes only through `safeTarget` (inside the project root).
// Exit: 0 = done / merged; 1 = usage or a precondition (dirty inputs, registry != code, preflight); 2 = config / unknown codebase; 3 = PR open, not merged; 4 = PR not opened.
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { loadAdapters } from '#core/adapters/load.mjs';
import { requireApproval } from '#core/approval/require.mjs';
import { parseProjectConfig } from '#core/config/index.mjs';
import { ghClient } from '#core/github/gh.mjs';
import { ghToken } from '#core/github/token.mjs';
import { loadCodebases } from '../index.mjs';
import { makeRecordGit } from '../git/record-git.mjs';
import { loadEndpoints } from '../host/endpoints-loader.mjs';
import { FINGERPRINT_FORMAT, hashesOnly } from '../lib/fingerprint.mjs';
import { fingerprintInputs, fingerprintPath, fingerprintProject, readBaseline } from '../lib/baseline-compare.mjs';
import { safeTarget } from '../lib/baseline-apply.mjs';
import { projectRootOf, resolveOptions } from '../lib/options.mjs';
import { mergeFunctions, parseRecordArgs, resolveRecordScope, USAGE } from '../lib/record-args.mjs';
import { gitPath, openAndMergeRecordPr, recordFileErrors } from '../lib/record-pr.mjs';
import { formatPreflight, runPreflight } from '../lib/preflight.mjs';

const pad = (x) => String(x).padStart(2, '0');

/** Run with injected pieces (tests): returns the exit code. */
export async function main(argv, deps = {}) {
  const { stdout = console.log, stderr = console.error, loadEndpointsFn = loadEndpoints, makeGitFor = makeRecordGit, env = process.env,
    ghFor = (config) => ghClient({ token: ghToken(env), repo: config.project.repo }), adaptersFor = loadAdapters, approval = requireApproval, now = () => new Date() } = deps;
  const args = parseRecordArgs(argv);
  if (args.help) { stdout(USAGE); return 0; }
  if (args.errors.length) { stderr(`${args.errors.map((e) => `ERROR ${e}`).join('\n')}\n\n${USAGE}`); return 1; }
  const { codebase, only } = args;
  const file = resolve(args.config);
  let ctx;
  try { ctx = { root: dirname(file), config: parseProjectConfig(JSON.parse(readFileSync(file, 'utf8'))) }; } catch (e) { stderr(`record: ${String(e.message).split('\n')[0]}`); return 2; }
  try {
    const root = projectRootOf(ctx);
    const opts = resolveOptions(ctx);
    const scans = loadCodebases(ctx);
    const scan = scans.find((x) => x.codebase === codebase);
    if (!scan) { stderr(`ERROR codebase '${codebase}' is not in the project (${scans.map((x) => x.codebase).join(', ')})`); return 2; }
    const git = makeGitFor(root);
    const fp = fingerprintProject({ ctx, loadCodebases, loadEndpoints: loadEndpointsFn });
    if (fp.errors.length) { stderr(`ERROR the registry does not match the code (${fp.errors.length}): ${fp.errors.slice(0, 3).join('; ')}`); return 1; }
    // Only the functions this codebase exports (C4c-1) - a function moved away does not belong in the record.
    const current = hashesOnly(Object.fromEntries(Object.entries(fp.fingerprints).filter(([n]) => fp.currentCodebase[n] === codebase)));
    const dirty = git.git.dirty(fingerprintInputs(ctx, scans));
    if (dirty) { stderr(`ERROR the fingerprint inputs differ from HEAD - the record would not match the written commit:\n${dirty.split('\n').map((l) => `   ${l}`).join('\n')}`); return 1; }

    const scope = resolveRecordScope(args, Object.keys(current));
    if (scope.errors.length) { stderr(scope.errors.map((e) => `ERROR ${e}`).join('\n')); return 2; }
    if (scope.note) stdout(scope.note);
    const wantPr = args.pr && scope.write;
    if (args.pr && !scope.write) stdout('(--pr is not used in a dry-run - nothing is written, nothing is created)');
    const base = ctx.config.project.defaultBranch;
    if (wantPr) {
      // BEFORE the write: do not write a file that then cannot go into a PR (missing dependencies of the push checks, HEAD outside the base branch).
      const pre = runPreflight(root, { mode: 'push', codebases: scans, extra: opts.preflight });
      if (pre.problems.length) { stderr(`${formatPreflight(pre)}\nERROR --pr: the push would fail - nothing written, nothing pushed.`); return 1; }
      const problems = git.preflight(base);
      if (problems.length) { stderr(problems.map((e) => `ERROR --pr: ${e}`).join('\n')); return 1; }
    }
    const target = safeTarget(ctx, fingerprintPath(ctx, codebase));
    // Review of PR #56: validate the record path BEFORE writing (a bad codebase name must not leave a written file behind), and never
    // write through a symlink - not even one inside the project (it would overwrite another file of the project).
    const relTarget = gitPath(relative(root, target));
    const bad = recordFileErrors([relTarget], ctx.config.files.fingerprintsDir, codebase);
    if (bad.length) { stderr(bad.map((e) => `ERROR ${e}`).join('\n')); return 2; }
    for (const p of [target, dirname(target)]) if (lstatSync(p, { throwIfNoEntry: false })?.isSymbolicLink()) { stderr(`ERROR ${gitPath(relative(root, p))} is a symlink - refused`); return 2; }
    const prev = readBaseline(target);
    const functions = mergeFunctions({ prev: prev?.functions, current, only });
    const commit = git.git.head();
    const at = now();
    const record = { commit, recordedAt: at.toISOString(), codebase, format: FINGERPRINT_FORMAT, functions };
    const tag = `deploy/${codebase}/${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}-${pad(at.getHours())}${pad(at.getMinutes())}`;
    const rel = gitPath(relative(root, target));
    if (!scope.write) stdout(`(dry-run, nothing written) would write ${rel}: ${Object.keys(functions).length} functions, commit ${commit}${only ? `, --only ${only.length}` : ''}`);
    else {
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, `${JSON.stringify(record, null, 2)}\n`, 'utf8');
      stdout(`written ${rel}: ${Object.keys(functions).length} functions, commit ${commit}${only ? ` (updated ${only.length})` : ''}`);
    }
    if (wantPr) {
      const adapters = await adaptersFor(ctx.config);
      const r = await openAndMergeRecordPr({ git, gh: ghFor(ctx.config), requireApproval: (step, n, o) => approval(step, n, { ...o, adapters, root, usedBy: 'record' }),
        files: [rel], fingerprintsDir: ctx.config.files.fingerprintsDir, codebase, base, tag, log: stdout });
      r.reasons.forEach((x) => stdout(`   - ${x}`));
      if (r.status === 'merged') stdout(`record PR merged: ${r.url}`);
      else if (r.status === 'waiting') stderr(`The record PR is open and NOT merged: ${r.url}`);
      else stderr(`ERROR the record PR could not be opened (branch ${r.branch}); the record is written - open the PR by hand.`);
      stdout(`\nTag (RUN IT YOURSELF after the merge, the tool does not run it):\n  git tag ${tag} ${commit}`);
      return { merged: 0, waiting: 3 }[r.status] ?? 4;
    }
    if (!args.noNextStep && scope.write) {
      stdout(`\nNext step (RUN IT YOURSELF, the tool does not run it):\n  git add ${rel} && git commit -m "deploy(${codebase}): fingerprints after deploy"\n  git tag ${tag} ${commit}`);
    }
    return 0;
  } catch (e) { stderr(`record: ${String(e.message).split('\n')[0]}`); return e.exitCode ?? 2; }
}

if (import.meta.url === `file://${process.argv[1]}`) process.exitCode = await main(process.argv.slice(2));
