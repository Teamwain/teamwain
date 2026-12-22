#!/usr/bin/env node
// Ported from <upstream> scripts/deploy/new-fn-deploy.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// NEW-FUNCTION-1 upstream (#648): the FIRST deploy of a NEW function from the server (the new-function workflow). The logic is lib/new-fn.mjs (pure, tested); the steps are shared with the admin deploy.
//
//   new-fn-deploy.mjs --config C --plan plan.json --function fnA            # prints the steps (dry run), runs nothing
//   new-fn-deploy.mjs --config C --plan plan.json --function fnA --run      # deploys, switches the build account, writes the list
//   new-fn-deploy.mjs --config C --plan plan.json --function a,b,c [--run]  # #1084 upstream: a list = the functions one by one in ONE run
//   new-fn-deploy.mjs --config C --verify-list <new file> --deployed fn1    # the records job: only the deployed function was added to the list
//   new-fn-deploy.mjs --config C --verify-request --function a,b --list-hash <h> --request-sha <sha>   # the guard: the list = the approved request
//   ... --token-env NAME   # variable with the access token (default GCP_ACCESS_TOKEN);  --workflow FILE  # the caller workflow of a real run (default deploy-new-fn.yml);  --state-dir DIR
//
// Order of `--run`: snapshot of revisions -> firebase deploy (as the admin deployer, which has actAs on the compute account) -> smoke --since -> PATCH buildConfig.serviceAccount = the build account
// (waits for the operation, verifies) -> the name into the build-account list (the workflow makes a PR) -> `deployed-<codebase>.txt` (the records job writes the fingerprints from it).
// 🔴 `deployed-*.txt` appears only AFTER a successful migration: when it fails, no fingerprints are written, the function stays NEW / CHANGED in the plan and the workflow can run again.
// The steps of ALL functions are built first (an error in any = nothing is deployed), then they are deployed one by one; the first error = STOP, the finished functions keep their list entry and file.
// 🔴 `--run` only in GitHub Actions from the named workflow on the default branch of the configured repo (fail closed).
// Generalised: the project, the region, the repo and the branch come from the config, the build account from the build-account list, the token and the HTTP client from the CALLER; this module starts no
// process - `runCmd` (host/run-cmd.mjs) and the build loader (`loadEndpoints`) are injected, git is injected too.
// Exit: 0 = done, 1 = a selection or step error (STOP), 2 = usage / the forbidden environment / no client or token.
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { clientOf } from '#core/train/cli/common.mjs';
import { NF_MAX_FUNCTIONS, verifyRunList } from '#core/train/newfn-approval.mjs';
import { CliUsageError, DEFAULT_TOKEN_ENV, exitCodeOf, loadCliContext, makeLiveClient, requireValue, safeMessage, splitList, valueOf } from '../lib/cli-support.mjs';
import { dataPath, readData } from '../lib/options.mjs';
import { listCodebases } from '../lib/codebases.mjs';
import { renderAdminSteps, runAdminSteps } from '../lib/admin-steps.mjs';
import { DEFAULT_SCRIPTS } from '../lib/local-steps.mjs';
import { readState, updateState } from '../lib/deploy-state.mjs';
import { stateDirOf } from '../lib/state-dir.mjs';
import { newFunctionsAt } from '../lib/new-fn-names.mjs';
import { DEFAULT_WORKFLOW, addToMigratedList, buildAccountOf, buildNewFnSteps, runAllowed, runMigrate, verifyMigratedList } from '../lib/new-fn.mjs';

const USAGE = 'usage: new-fn-deploy.mjs --config C --plan <plan.json> --function <name|a,b,c> [--run] | --verify-list <file> --deployed <names> | --verify-request --function a,b --list-hash H --request-sha SHA';
const WORKFLOW_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}\.ya?ml$/;
const NAME_RE = /^[A-Za-z0-9_]+$/;

/**
 * The guard of the new-function workflow (#1084 upstream, point 7): more names, or a filled hash / SHA = a list from an approved request -> verified against git at the SHA of the request.
 * One name without a hash = the manual path (a manual approval line), unchanged. `namesAt` / `onMaster` / `statusesAt` are injected (tests without git and network).
 * @returns { ok, reason }
 */
export async function verifyRequest({ functions, h = '', sha = '', namesAt, onMaster, statusesAt }) {
  const names = String(functions ?? '').split(',').filter(Boolean);
  if (names.length === 1 && !h && !sha) return { ok: true, reason: 'one name without a hash - the manual approval' };
  const r = await verifyRunList({ names, h, sha, namesAt, onMaster, statusesAt });
  return r.ok ? { ok: true, reason: `the list ${names.join(', ')} = the approved request ${sha.slice(0, 12)} (h=${h})` } : r;
}

/** `git show <ref>:<path>` through the injected `git(args) -> { status, stdout }`; a failure throws (fail closed). */
const gitShow = (git, ref) => (path) => {
  const r = git(['show', `${ref}:${path}`]);
  if (r.status !== 0) throw new Error(`${path}: cannot be read at ${String(ref).slice(0, 12)}`);
  return r.stdout;
};

/** @returns the exit code. */
export async function main(argv, { env = {}, fetchImpl, loadEndpoints, runCmd, git, makeGh, stdout = console.log, stderr = console.error, sleep } = {}) {
  try {
    const { root, config, ctx, opts } = loadCliContext(argv);
    const listFile = dataPath(ctx, 'buildMigrated');
    if (!listFile) throw new CliUsageError('files.buildMigrated (the build-account list) is not configured');
    const verifyList = valueOf(argv, 'verify-list');
    // The check of the list in the records job (no cloud): only the deployed function was ADDED and the format is right.
    if (verifyList !== undefined) {
      if (!verifyList) throw new CliUsageError('--verify-list needs a file');
      const r = verifyMigratedList({ base: JSON.parse(readFileSync(listFile, 'utf8')), nextText: readFileSync(resolve(verifyList), 'utf8'), deployed: requireValue(argv, 'deployed') });
      for (const e of r.errors) stderr(`❌ ${e}`);
      if (!r.errors.length) stdout('✅ the build-account list: only the deployed function was added, the format is right');
      return r.errors.length ? 1 : 0;
    }
    if (argv.includes('--verify-request')) {
      if (typeof git !== 'function') throw new CliUsageError('no git runner was injected - nothing was verified');
      const namesAt = async (ref) => (await newFunctionsAt({ config, read: gitShow(git, ref) })).candidates.slice(0, NF_MAX_FUNCTIONS);
      const gh = clientOf({ makeGh }, env);
      const r = await verifyRequest({ functions: requireValue(argv, 'function'), h: valueOf(argv, 'list-hash') ?? '', sha: valueOf(argv, 'request-sha') ?? '',
        namesAt, onMaster: async (sha) => git(['merge-base', '--is-ancestor', sha, 'HEAD']).status === 0,
        // the status of the tap on the SHA of the request (read only, `statuses: read` in the guard job) - the second guard (#1087 upstream)
        statusesAt: async (sha) => gh.paginate(`/commits/${sha}/statuses`, { strict: true }) });
      stdout(`${r.ok ? '✅' : '❌'} ${r.reason}`);
      if (!r.ok) stderr('STOP: the list does not match the approved request - nothing is verified or spent, a new approval is needed.');
      return r.ok ? 0 : 1;
    }

    const planFile = valueOf(argv, 'plan');
    const fns = splitList(valueOf(argv, 'function') ?? '');
    const run = argv.includes('--run');
    if (!planFile || !fns.length || fns.some((f) => !NAME_RE.test(f)) || new Set(fns).size !== fns.length) throw new CliUsageError(USAGE);
    const workflow = valueOf(argv, 'workflow') ?? DEFAULT_WORKFLOW;
    if (!WORKFLOW_RE.test(workflow)) throw new CliUsageError('--workflow must be a workflow file name');
    if (run && !runAllowed(env, { repo: config.project.repo, branch: config.project.defaultBranch, workflow })) {
      stderr(`❌ --run only in GitHub Actions from ${workflow} on refs/heads/${config.project.defaultBranch} (${config.project.repo}). Nothing was run.`);
      return 2;
    }
    const plan = JSON.parse(readFileSync(resolve(planFile), 'utf8'));
    const registry = readData(ctx, 'functionsRegistry');
    const map = readData(ctx, 'runtimeSa');
    const listDoc = readData(ctx, 'buildMigrated');
    if (!registry || !map || !listDoc) throw new CliUsageError('files.functionsRegistry, files.runtimeSa and files.buildMigrated must be configured');
    if (!Array.isArray(listDoc.functions)) throw new Error('the build-account list has no `functions` array');
    const buildAccount = buildAccountOf(listDoc);
    const migrated = new Set(listDoc.functions);
    const stateDir = stateDirOf(argv, config);
    const scripts = { ...DEFAULT_SCRIPTS };

    // The steps of ALL functions first (a dry run too): an error in any = STOP, nothing is deployed. The runtime account from CODE is checked BEFORE the deploy (the declarations of the build of the codebase).
    const prepared = [];
    for (const [i, fn] of fns.entries()) {
      let endpoints = null;
      try {
        const cb = listCodebases(root).find((c) => c.codebase === plan.rows.find((x) => x.name === fn)?.codebase);
        if (cb) {
          if (typeof loadEndpoints !== 'function') throw new CliUsageError('no build loader was injected - the runtime account cannot be checked from the build');
          endpoints = loadEndpoints(cb.dir);
        }
      } catch (e) { if (e instanceof CliUsageError) throw e; stderr(`❌ the build declarations cannot be loaded: ${String(e.message).split('\n')[0]}`); }
      const r = buildNewFnSteps({ name: fn, plan, registry, map, buildMigrated: migrated, endpoints, project: opts.projectId, scripts });
      if (r.errors.length) {
        for (const e of r.errors) stderr(`❌ ${e}`);
        stderr('STOP: nothing is deployed.');
        return 1;
      }
      // The state of the steps is by `stateId`: for a list the ids are told apart by the function (d1 -> d1f2), so the snapshots never overwrite each other.
      if (fns.length > 1) r.steps = r.steps.map((s) => ({ ...s, stateId: `${s.stateId}f${i + 1}` }));
      stdout(renderAdminSteps(r, { project: opts.projectId, scripts }).replace('Wide-rights deploy', `First deploy of the new function ${fn}`));
      stdout(`\n# after the deploy: PATCH buildConfig.serviceAccount -> ${buildAccount}, writing ${fn} into the build-account list\n`);
      prepared.push({ fn, r });
    }
    if (!run) return 0;

    if (typeof runCmd !== 'function') throw new CliUsageError('no process runner was injected - nothing was run');
    const client = makeLiveClient({ ctx, env, fetchImpl, tokenEnv: valueOf(argv, 'token-env') ?? DEFAULT_TOKEN_ENV, sleep });
    const tokenArgs = valueOf(argv, 'token-env') ? ['--token-env', valueOf(argv, 'token-env')] : [];
    const scrub = client.scrub;
    if (prepared.some(({ r }) => r.guarded.length)) {
      const e = runCmd({ cmd: 'node', args: [scripts.schedulerCheck, '--probe', ...tokenArgs] });
      if (e) { stderr('❌ STOP: the scheduler check has no access to Cloud Scheduler - nothing was deployed.'); return 1; }
    }
    const done = [];
    for (const { fn, r } of prepared) {
      const left = fns.slice(fns.indexOf(fn) + 1);
      const tail = `${done.length ? ` Done: ${done.join(', ')}.` : ''}${left.length ? ` Not started: ${left.join(', ')}.` : ''}`;
      const res = runAdminSteps(r.steps, { runCmd, project: opts.projectId, scripts, log: stdout, updateState: (id, p) => updateState(id, p, { dir: stateDir }), readState: (id) => readState(id, { dir: stateDir }) });
      if (!res.ok) {
        stderr(`❌ STOP: ${fn}: step ${res.failed.step}/${r.steps.length} failed (${scrub(res.failed.reason)}). The build account is not migrated, the fingerprints are not written.${tail}`);
        return 1;
      }
      try {
        const expectRuntimeSa = map.accounts[map.functions[fn].target].email;
        await runMigrate({ project: opts.projectId, region: opts.region, fn, buildAccount, expectRuntimeSa, patch: (url, body) => client.http({ method: 'PATCH', url, body }), getJson: client.getJson, sleep, log: stdout });
      } catch (e) {
        stderr(`❌ STOP: ${safeMessage(e, scrub)}`);
        stderr(`The function ${fn} is deployed, but its build account did not change or it runs under a wrong runtime account. Neither the list nor the fingerprints are written for it; fix the cause, then a new request / a new run (the deploy and the migration are repeatable).${tail}`);
        return 1;
      }
      writeFileSync(listFile, addToMigratedList(JSON.parse(readFileSync(listFile, 'utf8')), fn));
      stdout(`✅ ${fn} written into the build-account list (the workflow makes a PR from it).`);
      for (const [cb, names] of Object.entries(res.deployed)) {
        if (!/^[a-z][a-z0-9-]*$/.test(cb)) throw new Error(`invalid codebase ${cb}`);
        appendFileSync(resolve(root, `deployed-${cb}.txt`), names.map((n) => `${n}\n`).join(''));
      }
      done.push(fn);
      stdout(`✅ Done: ${fn} is deployed and its build account is ${buildAccount}.`);
    }
    return 0;
  } catch (e) {
    stderr(`new-fn-deploy: ${safeMessage(e)}`);
    return exitCodeOf(e, 1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { makeRunCmd } = await import('../host/run-cmd.mjs');
  const { loadEndpoints } = await import('../host/endpoints-loader.mjs');
  const { spawnSync } = await import('node:child_process');
  const git = (args) => { const p = spawnSync('git', args, { cwd: process.cwd(), encoding: 'utf8' }); return { status: p.status ?? 1, stdout: p.stdout ?? '' }; };
  process.exitCode = await main(process.argv.slice(2), { env: process.env, fetchImpl: globalThis.fetch, loadEndpoints, runCmd: makeRunCmd({ cwd: process.cwd(), env: process.env }), git });
}
