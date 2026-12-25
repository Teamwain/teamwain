#!/usr/bin/env node
// Ported from <upstream> scripts/deploy/scheduler-check.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// The Cloud Scheduler check around the deploy of the functions that have a schedule.
//
//   scheduler-check.mjs --config C --probe                          # only reads the job list (checks the permission BEFORE the batch)
//   scheduler-check.mjs --config C --report                         # every job: state, schedule, last attempt; compared with the build (read only)
//   scheduler-check.mjs --config C --snapshot s3 --only a,b         # BEFORE the deploy: saves the state of the jobs (step id s3)
//   scheduler-check.mjs --config C --verify s3                      # AFTER the deploy: compares; a state difference is put back (pause / resume), exit 1
//   ... --token-env NAME   # variable with the access token (default GCP_ACCESS_TOKEN);  --state-dir DIR  # where the step states live
//
// Permissions: reading = `cloudscheduler.jobs.list`; putting a state back = `cloudscheduler.jobs.pause` + `cloudscheduler.jobs.enable`. When missing, --probe / --snapshot end with an error BEFORE the deploy.
// The logic is lib/scheduler-guard.mjs (unchanged). Generalised: project / region / registry come from the config, the token and the HTTP client from the CALLER, the build is loaded through an
// injected loader (`loadEndpoints`, host/endpoints-loader.mjs) - this module starts no process.
// Exit: 0 = fine, 1 = a check failed / an API error, 2 = usage, config or no client / token.
import { pathToFileURL } from 'node:url';
import { CliUsageError, DEFAULT_TOKEN_ENV, exitCodeOf, loadCliContext, makeLiveClient, safeMessage, splitList, valueOf } from '../lib/cli-support.mjs';
import { readData } from '../lib/options.mjs';
import { listCodebases } from '../lib/codebases.mjs';
import { listSchedulerJobs, setSchedulerJobState } from '../lib/gcp-live.mjs';
import { snapshotScheduler, verifyScheduler, schedulerReport, jobIdFor } from '../lib/scheduler-guard.mjs';
import { readState, updateState } from '../lib/deploy-state.mjs';
import { stateDirOf } from '../lib/state-dir.mjs';

const USAGE = 'usage: scheduler-check.mjs --config C (--probe | --report | --snapshot <id> --only a,b | --verify <id>) [--token-env NAME] [--state-dir DIR]';

/**
 * The schedules of ALL codebases (firebase.json -> listCodebases): each is loaded through `load` (a child process of the host, like plan.mjs). A codebase whose build cannot be loaded is not
 * reported as "not in the build" but as unverified (its jobs). Read only - the modules are loaded, nothing is run or written.
 * @returns `{ endpoints: Map|null, unverified: Map jobId->codebase, failed: [{codebase, why}] }`
 */
export function loadScheduleEndpoints({ root, region, registry, load, cbs = listCodebases(root) } = {}) {
  if (typeof load !== 'function') throw new CliUsageError('no build loader was injected (--report needs the host loader) - nothing was read');
  const endpoints = new Map();
  const unverified = new Map();
  const failed = [];
  for (const cb of cbs) {
    try {
      for (const [name, ep] of Object.entries(load(cb.dir, { requireFresh: false }))) {
        if (!ep.schedule) continue;
        endpoints.set(jobIdFor(name, ep.region?.[0] ?? region), { schedule: ep.schedule, timeZone: ep.timeZone ?? '' });
      }
    } catch (e) {
      failed.push({ codebase: cb.codebase, why: String(e.message).split('\n')[0] });
      for (const f of registry?.functions ?? []) if (f.codebase === cb.codebase && f.trigger === 'schedule') unverified.set(jobIdFor(f.name, region), cb.codebase);
    }
  }
  // All codebases failed -> nothing to compare (null); otherwise the map (the unverified jobs are in `unverified`).
  return { endpoints: failed.length === cbs.length ? null : endpoints, unverified, failed };
}

/** @returns the exit code. `fetchImpl`, `env`, `loadEndpoints` and the output are injected; there is no default client. */
export async function main(argv, { env = {}, fetchImpl, loadEndpoints, stdout = console.log, stderr = console.error, sleep } = {}) {
  try {
    const { root, config, ctx } = loadCliContext(argv);
    const client = makeLiveClient({ ctx, env, fetchImpl, tokenEnv: valueOf(argv, 'token-env') ?? DEFAULT_TOKEN_ENV, sleep });
    const { project, region } = client;
    const out = (l) => stdout(client.scrub(l));
    const api = {
      listJobs: () => listSchedulerJobs({ project, region, getJson: client.getJson }),
      setState: (jobId, state) => setSchedulerJobState(jobId, state, { project, region, postJson: (url) => client.http({ method: 'POST', url }) }),
    };
    if (argv.includes('--report')) {
      const jobs = await api.listJobs();
      const { endpoints, unverified, failed } = loadScheduleEndpoints({ root, region, registry: readData(ctx, 'functionsRegistry'), load: loadEndpoints });
      for (const f of failed) out(`  ℹ️  codebase ${f.codebase}: build not loaded (${f.why}) - its jobs are unverified`);
      const { lines, mismatches, unverified: nUnverified, paused } = schedulerReport(jobs, endpoints, unverified);
      for (const l of lines) out(`  ${l}`);
      out(`SCHEDULER: ${jobs.length} jobs · mismatches ${mismatches} · unverified ${nUnverified} · paused without an attempt ${paused}`);
      return 0;
    }
    if (argv.includes('--probe')) {
      const jobs = await api.listJobs();
      out(`✅ scheduler: reading the jobs works (${jobs.length} jobs in ${region})`);
      return 0;
    }
    const snap = valueOf(argv, 'snapshot');
    if (snap !== undefined) {
      const names = splitList(valueOf(argv, 'only') ?? '');
      if (!snap || !names.length) throw new CliUsageError('--snapshot <id> needs --only a,b');
      const dir = stateDirOf(argv, config);
      const { jobs } = await snapshotScheduler({ names, region, api });
      updateState(snap, { schedulerNames: names, schedulerBefore: jobs, schedulerVerdict: null }, { dir });
      for (const n of names) out(`   ${n}: ${jobs[n] ? `${jobs[n].id} ${jobs[n].state} ${jobs[n].schedule} ${jobs[n].timeZone}` : 'no job'}`);
      out(`✅ scheduler: the state of ${names.length} functions saved (${snap})`);
      return 0;
    }
    const ver = valueOf(argv, 'verify');
    if (ver !== undefined) {
      if (!ver) throw new CliUsageError('--verify needs a step id');
      const dir = stateDirOf(argv, config);
      const st = readState(ver, { dir });
      if (st.error || !st.state.schedulerBefore) { stderr(`❌ scheduler: ${client.scrub(st.error ?? 'the scheduler snapshot is missing - nothing to compare')}`); return 1; }
      const { ok, results } = await verifyScheduler({ names: st.state.schedulerNames, before: st.state.schedulerBefore, region, api });
      for (const r of results) {
        out(`  ${['ok', 'no-job', 'created'].includes(r.status) ? '✅' : '❌'} ${r.name}: ${r.detail}`);
        for (const a of r.actions) out(`       ${a}`);
      }
      updateState(ver, { schedulerVerdict: { ok } }, { dir });
      if (!ok) { stderr('❌ scheduler: a job changed after the deploy (the state was put back where possible) - see above'); return 1; }
      out('✅ scheduler: unchanged');
      return 0;
    }
    throw new CliUsageError(USAGE);
  } catch (e) {
    stderr(`scheduler-check: ${safeMessage(e)}`);
    return exitCodeOf(e, 1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { loadEndpoints } = await import('../host/endpoints-loader.mjs');
  process.exitCode = await main(process.argv.slice(2), { env: process.env, fetchImpl: globalThis.fetch, loadEndpoints });
}
