#!/usr/bin/env node
// Ported from <upstream> deploy/server/rollback/iam-pm-{deployer}.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md) - the CHECK only (T4g #171). READ-ONLY.
//   iam-rollback-check.mjs --config C [--deployer EMAIL] [--token-env NAME]
// Does the deployer account hold what a rollback in the deploy window needs (roles/run.developer on the project, actAs on every runtime account of `files.runtimeSa`)?
// It READS IAM policies (`:getIamPolicy`) with the token of the variable named by `--token-env` (default GCP_ACCESS_TOKEN) and the HTTP client of the caller; it never adds a binding.
// A missing binding prints the command for the owner (text only) - see docs/adaptery.md. Exit: 0 = all present, 1 = something missing / not readable, 2 = usage, config or no client / token.
import { pathToFileURL } from 'node:url';
import { CliUsageError, DEFAULT_TOKEN_ENV, exitCodeOf, loadCliContext, makeLiveClient, requireValue, safeMessage } from '../lib/cli-support.mjs';
import { readData } from '../lib/options.mjs';
import { checkRollbackIam, policyApi, resultTable } from '../lib/iam-rollback.mjs';

const EMAIL_RE = /^[a-z0-9][a-z0-9-]{4,28}[a-z0-9]@[a-z][a-z0-9-]{4,28}[a-z0-9]\.iam\.gserviceaccount\.com$/;

export async function main(argv, { env = {}, fetchImpl, stdout = console.log, stderr = console.error, sleep } = {}) {
  let scrub;
  try {
    const { ctx, config, opts } = loadCliContext(argv);
    const live = makeLiveClient({ ctx, env, fetchImpl, tokenEnv: requireValue(argv, 'token-env') ?? DEFAULT_TOKEN_ENV, sleep });
    scrub = live.scrub;
    const deployer = requireValue(argv, 'deployer') ?? config.workflows?.deployerSa;
    if (deployer !== undefined && !EMAIL_RE.test(String(deployer))) throw new CliUsageError('the deployer must be a service-account e-mail (--deployer or workflows.deployerSa)');
    const res = await checkRollbackIam({ project: opts.projectId, deployerEmail: deployer, runtimeSa: readData(ctx, 'runtimeSa'), api: policyApi(live.readPost) });
    stdout(scrub(`# Rollback IAM check - ${deployer ?? '?'} in ${opts.projectId} (READ-ONLY: nothing is changed)\n${resultTable(res.rows)}`));
    for (const s of res.skipped) stdout(`- left out ${s.id}: ${s.reason}`);
    const fixes = res.rows.filter((r) => r.fix).map((r) => r.fix);
    if (fixes.length) stdout(scrub(['', 'For the owner (a cloud shell; this tool only prints, a human runs):', ...fixes].join('\n')));
    return res.ok ? 0 : 1;
  } catch (e) {
    stderr(`iam-rollback-check: ${safeMessage(e, scrub)}`);
    return exitCodeOf(e, 1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await main(process.argv.slice(2), { env: process.env, fetchImpl: globalThis.fetch });
