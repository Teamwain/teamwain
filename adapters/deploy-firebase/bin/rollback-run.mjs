#!/usr/bin/env node
// Ported from <upstream> scripts/deploy/rollback-run.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// Rollback of v2 functions by switching the Cloud Run traffic to the previous revision (RELEASE-ROLLBACK-1 upstream, from #308).
//
//   rollback-run.mjs --config C --snapshot-out revisions-before.json --only a,b          # a snapshot BEFORE the deploy (read only)
//   rollback-run.mjs --config C --only a,b --snapshot revisions-before.json              # DRY RUN of the rollback to the snapshot revisions (read only)
//   rollback-run.mjs --config C --only a,b --snapshot revisions-before.json --apply      # WRITES: the traffic back to the snapshot revisions
//   rollback-run.mjs --config C --only a,b --check-latest                                # AFTER the deploy: 100 % of traffic on the newest revision? (read only)
//   ... --token-env NAME   # variable with the access token (default GCP_ACCESS_TOKEN)
//
// WRITES ONLY WITH `--apply` (upstream applied by default; here the default is a dry run) and only against a SNAPSHOT: the snapshot is the binding
// to the plan - the revisions the failed deploy replaced - without it the CLI would also "roll back" functions that were never deployed
// (POUCENI #1991 upstream, the same rule as `rollbackRunArgs`). `--apply` with `--dry-run`, or without `--snapshot`, is a usage error. The decision logic
// is lib/rollback.mjs, unchanged. A write is never retried (lib/gcp-live.mjs).
// Token: from the CALLER (`--token-env`, default GCP_ACCESS_TOKEN); no ambient credentials (generalised).
// Permissions: a snapshot = `cloudfunctions.functions.get`; a rollback = `run.services.get/update`, `run.revisions.list`, `run.operations.get` + actAs on
// the runtime account of the service.
// Exit: 0 = all rolled back (or nothing to do), 1 = a function could not be rolled back / an API error, 2 = usage, config or no client / token.
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { CliUsageError, DEFAULT_TOKEN_ENV, exitCodeOf, loadCliContext, makeLiveClient, requireValue, safeMessage, splitList, valueOf } from '../lib/cli-support.mjs';
import { readData } from '../lib/options.mjs';
import { snapshotRevisions, rollbackOne, restoreCommand, getFunction, getService } from '../lib/rollback.mjs';
import { latestTrafficVerdict } from '../lib/fast-verify.mjs';

const USAGE = 'usage: rollback-run.mjs --config C --only a,b [--snapshot <file>] [--snapshot-out <file>] [--apply | --dry-run] [--check-latest] [--token-env NAME]';
const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));

/** @returns the exit code. `fetchImpl`, `env`, `sleep`, `summary` and the output are injected; there is no default client. */
export async function main(argv, { env = {}, fetchImpl, stdout = console.log, stderr = console.error, sleep = sleepMs, summary } = {}) {
  const log = stdout;
  const sum = summary ?? ((line) => { if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${line}\n`); });
  try {
    const only = splitList(valueOf(argv, 'only') ?? '');
    const apply = argv.includes('--apply');
    const dryFlag = argv.includes('--dry-run');
    if (!only.length || only.some((n) => !/^[A-Za-z0-9_]+$/.test(n)) || valueOf(argv, 'only') === null) throw new CliUsageError(USAGE);
    if (apply && dryFlag) throw new CliUsageError('--apply and --dry-run exclude each other');
    const snapFile = valueOf(argv, 'snapshot');
    if (snapFile === null) throw new CliUsageError('--snapshot needs a file');
    if (apply && !snapFile) throw new CliUsageError('--apply needs --snapshot <file>: the snapshot taken before the deploy is the binding to the plan (without it nothing is written)');
    const dryRun = !apply;

    const { ctx } = loadCliContext(argv);
    const tokenEnv = valueOf(argv, 'token-env') ?? DEFAULT_TOKEN_ENV;
    const client = makeLiveClient({ ctx, env, fetchImpl, tokenEnv, sleep });
    const { http, project, region } = client;
    const out = (line) => log(client.scrub(line));

    // tovarna-deploy-02 upstream (#1991): whether `firebase deploy` returns a pinned traffic to the new revision itself is unverified, so the deploy job
    // checks after the smoke that the new revision has 100 %; otherwise a red line with the `--to-latest` command. A 403 = unverified, not a failure.
    if (argv.includes('--check-latest')) {
      let bad = 0;
      sum('### Traffic on the newest revision');
      for (const name of only) {
        try {
          const fn = await getFunction({ http, project, region, name });
          const service = fn?.serviceConfig?.service ? await getService({ http, service: fn.serviceConfig.service }) : null;
          const v = latestTrafficVerdict({ name, fn, service, project, region });
          const line = `${v.ok === false ? '❌' : v.fix ? '⚠️' : v.ok ? '✅' : '➖'} ${v.reason}${v.fix ? ` -> after you verify the fix: ${v.fix}` : ''}`;
          out(v.ok === false ? `::error::${line}` : line);
          sum(`- ${line}`);
          if (v.ok === false) bad++;
        } catch (e) {
          if (e.status === 403) { out(`::warning::${name}: the traffic cannot be read (403) - NOT VERIFIED`); sum(`- 🟡 ${name}: 403, not verified`); continue; }
          bad++;
          out(`::error::${name}: the traffic cannot be read - ${e.message}`);
        }
      }
      return bad ? 1 : 0;
    }

    const snapOut = requireValue(argv, 'snapshot-out');
    if (snapOut) {
      const snap = await snapshotRevisions({ http, project, region, names: only });
      writeFileSync(snapOut, `${JSON.stringify(snap, null, 2)}\n`, 'utf8');
      for (const [n, s] of Object.entries(snap)) out(`  ${n}: ${s.revision ?? (s.gen1 ? '1st generation (no traffic rollback)' : 'does not exist yet (NEW)')}`);
      out(`✅ snapshot of ${only.length} functions -> ${snapOut}`);
      return 0;
    }

    const snapshot = snapFile ? JSON.parse(readFileSync(snapFile, 'utf8')) : {};
    const registry = readData(ctx, 'functionsRegistry');
    if (!registry) throw new CliUsageError('files.functionsRegistry is not configured (the trigger of a function decides the rollback warnings)');
    const triggerOf = new Map(registry.functions.map((f) => [f.name, f.trigger]));

    sum(`### Rollback${dryRun ? ' (dry run)' : ''}`);
    let failed = 0;
    const restore = [];
    for (const name of only) {
      try {
        const r = await rollbackOne({ http, project, region, name, snapshot: snapshot[name] ?? null, trigger: triggerOf.get(name) ?? null, dryRun, sleep });
        for (const w of r.warnings) out(`::warning::${w}`);
        const mark = r.action === 'refuse' ? '❌' : r.applied ? '✅' : dryRun && r.action === 'switch' ? '🔎' : '➖';
        out(`${mark} ${r.reason}`);
        sum(`- ${mark} ${client.scrub(r.reason)}`);
        if (r.action === 'refuse') failed++;
        if (r.applied) restore.push(restoreCommand({ service: r.service, project, region }));
      } catch (e) {
        failed++;
        out(`::error::${name}: the rollback failed - ${e.message}`);
        sum(`- ❌ ${name}: ${client.scrub(e.message)}`);
      }
    }
    if (restore.length) {
      // After a rollback the traffic is PINNED to the old revision; after a fix and the next deploy a human must release it (the deploy job checks: --check-latest).
      const hint = ['After the fix put the traffic back on the newest revision:', ...restore.map((c) => `  ${c}`)].join('\n');
      out(hint);
      sum(`\n\`\`\`\n${hint}\n\`\`\``);
    }
    if (failed) {
      out(`::error::${failed} of ${only.length} functions could not be rolled back - check the production state by hand.`);
      return 1;
    }
    out(`Done: ${only.length} functions${dryRun ? ' (dry run, nothing changed)' : ''}.`);
    return 0;
  } catch (e) {
    stderr(`rollback-run: ${safeMessage(e)}`);
    return exitCodeOf(e, 1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2), { env: process.env, fetchImpl: globalThis.fetch });
}
