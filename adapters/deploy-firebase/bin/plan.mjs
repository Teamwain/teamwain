#!/usr/bin/env node
// Ported from <upstream> scripts/deploy/plan.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// What to deploy and how (C4a, D39/D40 upstream). ONLY PRINTS - nothing is deployed.
//
//   plan.mjs --config C                          # against <files.fingerprintsDir>/<codebase>.json of every codebase of firebase.json
//   plan.mjs --config C --baseline <file>        # against another stored fingerprint (repeatable, one per codebase; the codebase of a file = its
//                                                #   `codebase` field, else 'default')
//   plan.mjs --config C --live                   # + the LIVE state of production (read only, REST): LIVE-ONLY functions and the live-vs-registry report
//   plan.mjs --config C --allow-frozen "<reason>"  # consciously allow a change in a frozen function
//   plan.mjs --config C --json                   # the plan as JSON on stdout (read by ci-steps / the window); the notes go to stderr
//   ... --token-env NAME                         # variable with the access token (default GCP_ACCESS_TOKEN; only with --live)
//
// Flow: the build must be fresh -> the registry is checked against the build (deep) -> fingerprints -> compared with the stored ones -> the commands
// are printed in batches of at most `batchSize` (critical ones alone). Nothing is started.
// Generalised: the live client and the token come from the CALLER (no ADC, no google-auth-library, no gcloud; exit 2 without them), the project id, region,
// registry, runtime-account map and build-account list from adapterOptions.deploy-firebase / files.*; the text is English and names no project script.
// `unbind-secrets` and `vendor-core` are project tools: the UNBIND line names the keys only.
// Exit: 0 = the plan is printed; 1 = a change in a frozen function or the registry does not match the code; 2 = a stored fingerprint is missing / in an
// old format, a usage / config problem or no live client / token.
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { CliUsageError, DEFAULT_TOKEN_ENV, exitCodeOf, loadCliContext, makeLiveClient, safeMessage, valueOf } from '../lib/cli-support.mjs';
import { loadEndpoints } from '../host/endpoints-loader.mjs';
import { listCodebases } from '../lib/codebases.mjs';
import { fingerprintPath, loadAndFingerprint, readBaseline } from '../lib/context.mjs';
import { FINGERPRINT_FORMAT, hashesOnly } from '../lib/fingerprint.mjs';
import { compareLive } from '../lib/live.mjs';
import { deployNotes } from '../lib/deploy-notes.mjs';
import { listFunctionDetails, listFunctionStates } from '../lib/gcp-live.mjs';
import { readData } from '../lib/options.mjs';
import { STATUS, planDeploy, staleFormat } from '../lib/plan.mjs';

/** Every value of a repeatable flag (`--baseline a --baseline b`); a flag without a value is a usage error. */
function allValues(argv, name) {
  const out = [];
  argv.forEach((a, i) => {
    if (a === `--${name}`) {
      const v = argv[i + 1];
      if (v === undefined || v.startsWith('--')) throw new CliUsageError(`--${name} needs a value`);
      out.push(v);
    } else if (a.startsWith(`--${name}=`)) out.push(a.slice(name.length + 3));
  });
  return out;
}

/** The build-account list as `{ set, account }`; `set` is null when it is missing or has no functions (the notes then warn, the live report fails closed). */
function buildList(ctx) {
  const m = readData(ctx, 'buildMigrated');
  const ok = m && Array.isArray(m.functions) && m.functions.length > 0;
  return { set: ok ? new Set(m.functions) : null, account: ok ? String(m.buildAccount ?? '') : '' };
}

/** Live part of the report: needs the runtime-account map and the build-account list (a missing one would report false differences = fail closed). */
async function liveReport({ ctx, opts, registry, client, build }) {
  const runtimeSa = readData(ctx, 'runtimeSa');
  if (!runtimeSa) throw new CliUsageError('--live needs files.runtimeSa (the runtime-account map)');
  if (!build.set && opts.buildAccountCheck !== false) throw new CliUsageError('--live needs files.buildMigrated (the build-account list) or adapterOptions.deploy-firebase.buildAccountCheck: false');
  const { project, region, getJson } = client;
  const live = new Set((await listFunctionStates({ project, region, getJson })).keys());
  const details = await listFunctionDetails({ project, region, getJson });
  const report = compareLive({ registry, live: details, runtimeSa, buildAccount: build.account, buildFns: build.set ?? new Set(), projectId: opts.projectId });
  return { live, report };
}

/** The human-readable plan. `baselines` = `[{ file, data }]`. */
function printPlan({ plan, baselines, baselineFile, allowFrozen, report, live, notes, log, errLog }) {
  log(`Deploy plan against ${baselineFile}`);
  for (const { data } of baselines) log(`  stored fingerprint [${data.codebase ?? 'default'}]: commit ${data.commit ?? '?'}, recorded ${data.recordedAt ?? '?'}`);
  for (const st of [STATUS.new, STATUS.moved, STATUS.changed, STATUS.baselineOnly, STATUS.liveOnly]) {
    const list = plan.rows.filter((r) => r.status === st);
    const label = (r) => r.name + (r.from ? ` (${r.from} → ${r.codebase})` : '') + (r.class !== 'normal' ? ` [${r.class}]` : '');
    if (list.length) log(`\n${st} (${list.length}): ${list.map(label).join(', ')}`);
  }
  const perCb = {};
  for (const r of plan.rows.filter((x) => x.status === STATUS.changed)) perCb[r.codebase] = (perCb[r.codebase] ?? 0) + 1;
  if (Object.keys(perCb).length > 1) log(`  CHANGED per codebase: ${Object.entries(perCb).map(([k, v]) => `${k} ${v}`).join(' · ')}`);
  if (plan.errors.length) {
    for (const e of plan.errors) errLog(`\n❌ ${e}`);
    errLog('\nThe commands are not printed while the error lasts.');
    return;
  }
  if (allowFrozen) log(`\n⚠️  a change in a frozen function is CONSCIOUSLY allowed: "${allowFrozen}"`);
  if (plan.steps.length) {
    log('\n── Commands (PowerShell, from the project root; run by the owner) ──');
    plan.steps.forEach((s, i) => {
      const head = s.kind === 'critical' ? `🔴 ${s.note}` : s.kind === 'move' ? `🔀 ${s.note}` : `batch (${s.names.length}) [${s.codebase}]`;
      log(`\n# ${i + 1}/${plan.steps.length} ${head}`);
      log(s.command);
    });
    log('\n⚠️  Answer NO to the CLI prompt about deleting functions. Never --force.');
    log('After a success: record.mjs --codebase=<cb> for every touched codebase with --only <deployed functions> (--all --yes only after a full deploy; without them record.mjs writes nothing)');
  }
  if (report) {
    log('\n── Live vs the registry (read only; secret values are not read, env only the names) ──');
    for (const l of report.lines) log(`  ${l}`);
    for (const u of report.unbind) log(`  UNBIND ${u.name}: ${u.keys.join(', ')} (the registry binds none of them; unbind before the key is switched off)`);
    log('\nPinned key versions (key → function → version; for the rotation):');
    if (!report.pins.length) log('  (no live function binds a secret)');
    for (const p of report.pins) log(`  ${p.key} → ${p.fn} → v${p.version}`);
    log(`\nLIVE DIFFERENCES: ${report.diffs}`);
  }
  for (const l of notes.lines) log(`\n${l}`);
  const s = plan.summary;
  log(`\nSummary: NEW ${s[STATUS.new] ?? 0} · MOVED ${s[STATUS.moved] ?? 0} · CHANGED ${s[STATUS.changed] ?? 0} · UNCHANGED ${s[STATUS.same] ?? 0}`
    + ` · BASELINE-ONLY ${s[STATUS.baselineOnly] ?? 0}${live ? ` · LIVE-ONLY ${s[STATUS.liveOnly] ?? 0}` : ''} · steps ${plan.steps.length}`);
}

/** @returns the exit code. `fetchImpl`, `env`, `sleep`, `loadEndpointsFn` and the output are injected; there is no default live client. */
export async function main(argv, { env = {}, fetchImpl, sleep, loadEndpointsFn = loadEndpoints, stdout = console.log, stderr = console.error } = {}) {
  try {
    const { ctx, opts, root } = loadCliContext(argv);
    const frozenArg = valueOf(argv, 'allow-frozen');
    if (frozenArg === null) throw new CliUsageError('--allow-frozen needs a reason');
    const allowFrozen = frozenArg ?? null;
    const wantLive = argv.includes('--live');
    // The client first: a missing client / token must stop the run before anything is computed (exit 2, nothing read).
    const client = wantLive ? makeLiveClient({ ctx, env, fetchImpl, tokenEnv: valueOf(argv, 'token-env') ?? DEFAULT_TOKEN_ENV, sleep }) : null;

    const explicit = allValues(argv, 'baseline').map((f) => resolve(f));
    let baselineFiles = explicit;
    if (!explicit.length) {
      try { baselineFiles = listCodebases(root).map((c) => fingerprintPath(ctx, c.codebase)); } catch (e) { throw new CliUsageError(`codebases: ${String(e.message).split('\n')[0]}`); }
    }
    // Merge of the stored fingerprints: name -> hash and name -> the codebase it is stored under (C4c-1 upstream).
    const baselines = baselineFiles.map((f) => ({ file: f, data: readBaseline(f) })).filter((b) => b.data);
    const baselineHashes = {};
    const baselineCodebase = {};
    for (const { data } of baselines) {
      const cb = data.codebase ?? 'default';
      for (const [n, h] of Object.entries(data.functions ?? {})) { baselineHashes[n] = h; baselineCodebase[n] = cb; }
    }
    const baselineFile = baselines.map((b) => b.file).join(', ') || baselineFiles.join(', ');
    if (!baselines.length) {
      stderr(`❌ the stored fingerprint does not exist (${baselineFile}).`);
      stderr('   A baseline is written by record.mjs only AFTER a deploy that provably matches one commit. Until then you can only plan against another file: --baseline <file>.');
      return 2;
    }
    // Fingerprints of different formats are not comparable (C5a upstream): the comparison would report "all CHANGED" and look like a real wave.
    const stale = staleFormat(baselines);
    if (stale.length) {
      for (const { file, data } of stale) stderr(`❌ ${file}: the fingerprint has format ${data.format ?? 1}, the tools compute format ${FINGERPRINT_FORMAT}.`);
      stderr('   Recompute the fingerprints of the deployed commit with the current computation (deploys nothing): rebaseline.mjs --ref <commit or tag of the deployed state>');
      return 2;
    }

    const { fingerprints, regErrors, registry, currentCodebase } = loadAndFingerprint({ ctx, loadEndpoints: loadEndpointsFn });
    if (regErrors.length) {
      for (const e of regErrors) stderr(`  ❌ ${e.fn ?? ''}: ${e.msg ?? e}`);
      stderr('❌ the registry does not match the code - run the registry check (--deep, --fix) first');
      return 1;
    }

    const build = buildList(ctx);
    const lr = client ? await liveReport({ ctx, opts, registry, client, build }) : { live: null, report: null };
    const plan = planDeploy({ current: hashesOnly(fingerprints), baseline: baselineHashes, registry, live: lr.live, allowFrozen, currentCodebase, baselineCodebase,
      options: { projectId: opts.projectId, batchSize: opts.batchSize, discoveryTimeout: opts.discoveryTimeout } });
    // Notes the plan does not solve (the SSR bundle, a build account outside the list). With --json they go to stderr: stdout is the plan only.
    const notes = deployNotes({ plan, registry, buildMigrated: build.set, webPrefix: opts.webPrefix });
    const out = client ? client.scrub : (t) => t;
    if (argv.includes('--json')) {
      stdout(JSON.stringify({ ...plan, live: lr.report }, null, 2));
      for (const l of notes.lines) stderr(l);
      return plan.exitCode;
    }
    printPlan({ plan, baselines, baselineFile, allowFrozen, report: lr.report, live: lr.live, notes, log: (t) => stdout(out(t)), errLog: (t) => stderr(out(t)) });
    return plan.exitCode;
  } catch (e) {
    stderr(`plan: ${safeMessage(e)}`);
    return exitCodeOf(e, 1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2), { env: process.env, fetchImpl: globalThis.fetch });
}
