#!/usr/bin/env node
// Ported from <upstream> scripts/deploy/admin-deploy.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// AG-C upstream: the deploy of the functions of the account with wide rights (`wideRights` in the runtime-account map) from the server (the workflow `deploy-admin-fn.yml`) - the "deploy of the selected functions on an approval".
// The logic and the conversion of the steps: lib/admin-steps.mjs (pure, tested; ported earlier).
//
//   admin-deploy.mjs --config C --plan plan.json --functions changed            # prints the steps (dry run), runs nothing
//   admin-deploy.mjs --config C --plan plan.json --functions a,b --run          # runs the steps (ONLY in the workflow on the default branch)
//   admin-deploy.mjs --config C --check-only "changed|a,b"                      # only the static check of the names (the guard, BEFORE the approval; no plan, no build, no network)
//   ... --workflow FILE   # the caller workflow of a real run (default deploy-admin-fn.yml);  --state-dir DIR
//
// `--run` writes `deployed-<codebase>.txt` (only the functions the smoke `--since` confirmed) - the job writes the fingerprints from them (record).
// 🔴 `--run` only in GitHub Actions from the named workflow on the default branch of the configured repo (fail closed). Not from a laptop or a server by hand.
// Generalised: the project, the repo and the branch come from the config, the runtime-account map and the registry from `files.*`, the build-account list (optional) from `files.buildMigrated`; this module starts no process:
// `runCmd` (host/run-cmd.mjs) is injected. The names of the wide-rights functions are DATA of the project (no function name of the product is a constant here).
// Exit: 0 = done (also nothing to deploy), 1 = a selection or step error (STOP), 2 = usage / the forbidden environment.
import { appendFileSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { CliUsageError, exitCodeOf, loadCliContext, requireValue, safeMessage, valueOf } from '../lib/cli-support.mjs';
import { readData } from '../lib/options.mjs';
import { buildAdminSteps, checkAdminFunctionsInput, renderAdminSteps, runAdminSteps } from '../lib/admin-steps.mjs';
import { DEFAULT_SCRIPTS } from '../lib/local-steps.mjs';
import { readState, updateState } from '../lib/deploy-state.mjs';
import { stateDirOf } from '../lib/state-dir.mjs';
import { runAllowed } from '../lib/new-fn.mjs';

/** The default caller workflow file of a real run; a project may name another one (`--workflow`). It must start with `deploy-` (the WIF condition of the project). */
export const DEFAULT_ADMIN_WORKFLOW = 'deploy-admin-fn.yml';
const USAGE = 'usage: admin-deploy.mjs --config C --plan <plan.json> --functions changed|a,b [--run] | --check-only "changed|a,b"';
const WORKFLOW_RE = /^deploy-[A-Za-z0-9._-]{1,90}\.ya?ml$/;
const CODEBASE_RE = /^[a-z][a-z0-9-]*$/;

/** @returns the exit code. `runCmd` is injected (no process is started here). */
export async function main(argv, { env = {}, runCmd, stdout = console.log, stderr = console.error } = {}) {
  try {
    const { root, config, ctx, opts } = loadCliContext(argv);
    const map = readData(ctx, 'runtimeSa');
    const registry = readData(ctx, 'functionsRegistry');
    if (!map || !registry) throw new CliUsageError('files.runtimeSa and files.functionsRegistry must be configured');

    // POUCENI(#1226 upstream): a name outside the wide-rights set would be refused by the selection AFTER the approval was spent - the check in the guard spends nothing.
    if (argv.includes('--check-only')) {
      if (argv.includes('--run')) throw new CliUsageError('--check-only does not go with --run');
      const raw = valueOf(argv, 'check-only') ?? requireValue(argv, 'check-only');
      const errs = checkAdminFunctionsInput(raw, { map, registry, registryFile: config.files?.functionsRegistry });
      for (const e of errs) stderr(`❌ ${e}`);
      if (errs.length) return 1;
      stdout('✅ functions: the names match the wide-rights functions in the registry');
      return 0;
    }

    const planFile = valueOf(argv, 'plan');
    const functions = valueOf(argv, 'functions');
    const run = argv.includes('--run');
    if (!planFile || functions == null) throw new CliUsageError(USAGE);
    const workflow = valueOf(argv, 'workflow') ?? DEFAULT_ADMIN_WORKFLOW;
    if (!WORKFLOW_RE.test(workflow)) throw new CliUsageError('--workflow must be a workflow file name starting with deploy-');
    if (run && !runAllowed(env, { repo: config.project.repo, branch: config.project.defaultBranch, workflow })) {
      stderr(`❌ --run only in GitHub Actions from ${workflow} on refs/heads/${config.project.defaultBranch} (${config.project.repo}). Nothing was run.`);
      return 2;
    }

    const plan = JSON.parse(readFileSync(resolve(planFile), 'utf8'));
    const listDoc = readData(ctx, 'buildMigrated');
    const migrated = new Set(Array.isArray(listDoc?.functions) ? listDoc.functions : []);
    const scripts = { ...DEFAULT_SCRIPTS };
    const r = buildAdminSteps({ plan, registry, map, buildMigrated: migrated, functions, project: opts.projectId, scripts });
    if (r.errors.length) {
      for (const e of r.errors) stderr(`❌ ${e}`);
      stderr('STOP: nothing is deployed.');
      return 1;
    }
    if (!r.steps.length) { stdout('The plan has no wide-rights function to deploy.'); return 0; }
    stdout(renderAdminSteps(r, { project: opts.projectId, scripts }));
    if (!run) return 0;

    if (typeof runCmd !== 'function') throw new CliUsageError('no process runner was injected - nothing was run');
    // The scheduler check needs to read Cloud Scheduler: a missing permission must show NOW, not after the first deploy (as the local deploy upstream).
    if (r.guarded.length && runCmd({ cmd: 'node', args: [scripts.schedulerCheck, '--probe'] })) {
      stderr('❌ STOP: the scheduler check has no access to Cloud Scheduler - nothing was deployed.');
      return 1;
    }
    const stateDir = stateDirOf(argv, config);
    const res = runAdminSteps(r.steps, { runCmd, project: opts.projectId, scripts, log: stdout, updateState: (id, p) => updateState(id, p, { dir: stateDir }), readState: (id) => readState(id, { dir: stateDir }) });
    for (const [cb, names] of Object.entries(res.deployed)) {
      if (!CODEBASE_RE.test(cb)) throw new Error(`invalid codebase ${cb}`);
      appendFileSync(resolve(root, `deployed-${cb}.txt`), names.map((n) => `${n}\n`).join(''));
    }
    if (!res.ok) {
      stderr(`❌ STOP: step ${res.failed.step}/${r.steps.length} failed (${safeMessage(res.failed.reason)}). The next steps did not start.`);
      stderr(`Confirmed by the smoke (the fingerprints are written for them only): ${Object.values(res.deployed).flat().join(', ') || 'nothing'}`);
      return 1;
    }
    stdout(`✅ Done: ${r.steps.length} steps.`);
    return 0;
  } catch (e) {
    stderr(`admin-deploy: ${safeMessage(e)}`);
    return exitCodeOf(e, 1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { makeRunCmd } = await import('../host/run-cmd.mjs');
  process.exitCode = await main(process.argv.slice(2), { env: process.env, runCmd: makeRunCmd({ cwd: process.cwd(), env: process.env }) });
}
