#!/usr/bin/env node
// Ported from <upstream> scripts/deploy/ci-steps.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// From the output of the plan (`plan.json`: `{ rows, steps, errors, exitCode }`) selects the steps for the deploy workflow. DEPLOYS NOTHING and
// touches no network (no client is needed, nothing to inject).
//
//   ci-steps.mjs --config C --plan plan.json --codebase all --only a,b --include-critical false --tsv steps.tsv
//   ci-steps.mjs --config C --plan plan.json --mode fast --server true --include-critical true --tsv steps.tsv
//     (SPEED-3-FAST upstream: an account group in commands of at most batchSize functions, critical groups of criticalBatchSize, the order of lib/fast-steps.mjs;
//      `--server true` = only accounts the deployer has actAs on, the others go to SKIPPED)
//   `--server true` (both modes, DEPLOY-BATCH-SKIP-1 #991): the plan first goes through lib/server-scope.mjs (the rule `serverDeployBlocker`, as the window
//     and check-secrets) - a function outside the server goes to "PŘESKOČENO (goes another way: ...)", a blocked function in --only = exit 1, a missing
//     build-account list = exit 1 (fail closed).
//   ci-steps.mjs --config C --check-only "a,b"    only the check of the `only` input before the approval (job frozen-gate): exit 0 / 1
//
// `--tsv` output: one line per step `kind<TAB>codebase<TAB>names (commas)<TAB>--only argument` - UNCHANGED (the workflow reads it; the line-by-line
// bash loop has no `jq`). Statuses: the plan uses the statuses of lib/plan.mjs (`NEW`, `CHANGED`...); fast mode converts them to the core's statuses
// for lib/fast-steps.mjs (a port seam - upstream used one status set for both).
// Generalised: map, registry, build-account list and the batch sizes come from files.* and adapterOptions.deploy-firebase; `--appcopy-account KEY`
// names the app-copy runtime account (project data, only for the route text of a skipped function).
// Exit: 0 = selected (also zero steps), 1 = a selection error (frozen, a typo in --only, ...), 2 = usage or config.
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { UNIT_STATUS } from '#core/adapters/contract.mjs';
import { CliUsageError, exitCodeOf, loadCliContext, requireValue, safeMessage, splitList, valueOf } from '../lib/cli-support.mjs';
import { readData } from '../lib/options.mjs';
import { STATUS } from '../lib/plan.mjs';
import { selectSteps } from '../lib/server-steps.mjs';
import { buildFastSteps } from '../lib/fast-steps.mjs';
import { checkOnlyCli, formatSkipped, partitionServerScope } from '../lib/server-scope.mjs';

/** plan.mjs status -> the core's status (rows already in the core's form pass unchanged). */
const TO_UNIT = {
  [STATUS.new]: UNIT_STATUS.new, [STATUS.moved]: UNIT_STATUS.moved, [STATUS.changed]: UNIT_STATUS.changed,
  [STATUS.same]: UNIT_STATUS.same, [STATUS.baselineOnly]: UNIT_STATUS.baselineOnly, [STATUS.liveOnly]: UNIT_STATUS.liveOnly,
};
const toUnitPlan = (plan) => ({ ...plan, rows: (plan.rows ?? []).map((r) => ({ ...r, status: TO_UNIT[r.status] ?? r.status })) });

/** The map and the build-account list for the server scope; `error` when the list is missing / empty (fail closed). */
function serverInputs(ctx) {
  const map = readData(ctx, 'runtimeSa');
  if (!map) throw new CliUsageError('--server needs files.runtimeSa (the runtime-account map)');
  const mig = readData(ctx, 'buildMigrated');
  const ok = mig && Array.isArray(mig.functions) && mig.functions.length;
  return { map, buildMigrated: ok ? new Set(mig.functions) : null, error: ok ? null : 'the build-account list (files.buildMigrated) is missing or empty' };
}

/** @returns the exit code */
export function main(argv, { stdout = console.log, stderr = console.error } = {}) {
  try {
    const { ctx, opts } = loadCliContext(argv);
    const appcopyAccount = valueOf(argv, 'appcopy-account') ?? null; // project data: the key of the app-copy runtime account (only for the route text)
    // #991: `--check-only "<only>"` = a static check of the input only (frozen-gate job, before the approval; no plan, no build, no GCP).
    if (valueOf(argv, 'check-only') !== undefined) {
      if (argv.includes('--plan')) throw new CliUsageError('--check-only does not combine with --plan');
      const r = checkOnlyCli(requireValue(argv, 'check-only'), { ...serverInputs(ctx), appcopyAccount });
      for (const l of r.out) stdout(l);
      for (const l of r.err) stderr(l);
      return r.code;
    }
    const planFile = valueOf(argv, 'plan');
    if (!planFile) throw new CliUsageError('usage: ci-steps.mjs --config C --plan <plan.json> [--codebase all|<cb>] [--only a,b] [--include-critical true|false] [--mode batch|fast] [--server true] [--tsv <file>]');

    const fullPlan = JSON.parse(readFileSync(resolve(planFile), 'utf8'));
    const only = splitList(valueOf(argv, 'only') ?? '');
    const mode = valueOf(argv, 'mode') || 'batch';
    if (!['batch', 'fast'].includes(mode)) throw new CliUsageError('--mode: batch | fast');
    const server = valueOf(argv, 'server') === 'true';
    const codebase = valueOf(argv, 'codebase') || 'all';
    const includeCritical = valueOf(argv, 'include-critical') === 'true';

    let scope = { plan: fullPlan, skipped: [], errors: [] };
    if (server) {
      const { map, buildMigrated, error } = serverInputs(ctx);
      scope = error ? { plan: fullPlan, skipped: [], errors: [`${error} - the step selection for the server cannot run without it (fail closed)`] }
        : partitionServerScope({ plan: fullPlan, map, buildMigrated, only: only.length ? only : null, codebase, appcopyAccount });
    }
    if (scope.errors.length) { for (const e of scope.errors) stderr(`❌ ${e}`); return 1; }

    const { steps, skipped, errors } = mode === 'fast'
      ? (() => {
        const registry = readData(ctx, 'functionsRegistry');
        const map = readData(ctx, 'runtimeSa');
        if (!registry || !map) throw new CliUsageError('--mode fast needs files.functionsRegistry and files.runtimeSa');
        // As upstream: no canary and no build-account list here (the server partition above already left out what the server must not deploy).
        const r = buildFastSteps({ plan: toUnitPlan(scope.plan), map, registry, codebase, only: only.length ? only : null, includeCritical, actAsOnly: server,
          maxPerCommand: opts.batchSize, maxCritical: opts.criticalBatchSize });
        return { ...r, skipped: r.skipped.map((x) => ({ kind: x.reason, codebase: '-', names: x.names })) };
      })()
      : selectSteps({ plan: scope.plan, codebase, only: only.length ? only : null, includeCritical });

    if (errors.length) { for (const e of errors) stderr(`❌ ${e}`); return 1; }
    stdout(`Steps to deploy: ${steps.length}`);
    steps.forEach((s, i) => stdout(`  ${i + 1}. [${s.codebase}] ${s.kind}${s.phase ? `/${s.phase}` : ''}${s.account ? ` ${s.account}` : ''}: ${s.names.join(', ')}`));
    for (const s of skipped) stdout(`  ⏭️  PŘESKOČENO (${mode === 'fast' ? s.kind : 'critical without --include-critical'}) [${s.codebase}]: ${s.names.join(', ')}`);
    for (const line of formatSkipped(scope.skipped)) stdout(line);

    const tsv = valueOf(argv, 'tsv');
    if (tsv) writeFileSync(tsv, steps.map((s) => [s.kind, s.codebase, s.names.join(','), s.only].join('\t')).join('\n') + (steps.length ? '\n' : ''), 'utf8');
    return 0;
  } catch (e) {
    stderr(`ci-steps: ${safeMessage(e)}`);
    return exitCodeOf(e, 1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main(process.argv.slice(2));
