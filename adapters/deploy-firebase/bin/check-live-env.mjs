#!/usr/bin/env node
// Ported from <upstream> scripts/deploy/check-live-env.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// ENV-1 upstream (MK1-D, #574): stops a deploy that would, with a dotenv file, drop LIVE env that differs from the defaults in the code.
// The logic and the explanation: lib/live-env.mjs. Read-only; values are never printed.
//
//   node adapters/deploy-firebase/bin/check-live-env.mjs --config C --defaults F --only a,b,c [--plan plan.json]   # function names; --plan makes a live finding of CHANGED/MOVED mandatory
//   node adapters/deploy-firebase/bin/check-live-env.mjs --config C --defaults F --admin plan.json --functions changed|a,b   # a wide-rights selection
//   node adapters/deploy-firebase/bin/check-live-env.mjs --config C --defaults F --all                             # every function of the registry
//   ... --token-env NAME   # variable with the access token (default GCP_ACCESS_TOKEN)
//
// `--defaults <file>` (a path inside the project) is PROJECT DATA that was a constant upstream: `{ "defaults": { KEY: [values meaning "unset"] },
// "approved": { KEY: "reason" }, "reservedEnv": [names] }`. Without it there is no built-in list, so the CLI refuses to run (exit 2).
// Generalised: the live client and the token come from the CALLER; the project and region from adapterOptions.deploy-firebase.
// Exit: 0 = fine, 1 = a difference / cannot be read, 2 = usage, config or no client / token.
import { readFileSync } from 'node:fs';
import { relative, resolve, isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import { CliUsageError, DEFAULT_TOKEN_ENV, exitCodeOf, loadCliContext, makeLiveClient, requireValue, safeMessage, splitList, valueOf } from '../lib/cli-support.mjs';
import { readData, realInside } from '../lib/options.mjs';
import { assertLiveEnvSafe, mustExistFromPlan } from '../lib/live-env.mjs';
import { buildAdminSteps } from '../lib/admin-steps.mjs';

const isInsideRoot = (root, abs) => { const r = relative(root, abs); return r !== '' && !r.startsWith('..') && !isAbsolute(r); };

/** The defaults data file (inside the project root, no symlink out). */
function readDefaults(root, rel) {
  let abs;
  try { abs = realInside(root, rel, '--defaults'); } catch (e) { throw new CliUsageError(e.message); }
  if (!isInsideRoot(root, abs)) throw new CliUsageError(`--defaults: ${rel} points outside the project root`);
  let data;
  try { data = JSON.parse(readFileSync(abs, 'utf8')); } catch (e) { throw new CliUsageError(`--defaults: ${rel} cannot be read as JSON (${String(e.message).slice(0, 120)})`); }
  if (!data || typeof data !== 'object' || !data.defaults || typeof data.defaults !== 'object') throw new CliUsageError('--defaults: the file needs a "defaults" object');
  return { defaults: data.defaults, approved: data.approved ?? {}, reservedEnv: data.reservedEnv ?? [] };
}

const readPlan = (file) => JSON.parse(readFileSync(resolve(file), 'utf8'));

/**
 * @param assertLive injectable for tests (otherwise the real check over the live client)
 * @returns the exit code
 */
export async function main(argv, { env = {}, fetchImpl, stdout = console.log, stderr = console.error, assertLive = assertLiveEnvSafe, sleep } = {}) {
  try {
    const { root, ctx, opts } = loadCliContext(argv);
    const tokenEnv = valueOf(argv, 'token-env') ?? DEFAULT_TOKEN_ENV;
    const rel = requireValue(argv, 'defaults');
    if (!rel) throw new CliUsageError('--defaults <file> is required (the variables the code reads and their defaults are project data; there is no built-in list)');
    const project = readDefaults(root, rel);
    const registry = readData(ctx, 'functionsRegistry');
    let names;
    let mustExist = []; // --only without a plan and --all cannot tell NEW from CHANGED, so live findings are not enforced for them
    if (argv.includes('--all')) {
      if (!registry) throw new CliUsageError('--all needs files.functionsRegistry');
      names = registry.functions.map((f) => f.name);
    } else if (valueOf(argv, 'admin') !== undefined) {
      const planFile = requireValue(argv, 'admin');
      const map = readData(ctx, 'runtimeSa');
      if (!registry || !map) throw new CliUsageError('--admin needs files.functionsRegistry and files.runtimeSa');
      const mig = readData(ctx, 'buildMigrated');
      const plan = readPlan(planFile);
      const r = buildAdminSteps({ plan, registry, map, buildMigrated: mig && Array.isArray(mig.functions) ? new Set(mig.functions) : null,
        functions: valueOf(argv, 'functions') ?? 'changed', project: opts.projectId });
      if (r.errors.length) { for (const e of r.errors) stderr(`❌ ${e}`); return 1; } // the step selection reports the same in its own workflow step
      names = r.steps.flatMap((s) => s.names);
      mustExist = mustExistFromPlan(plan, names);
    } else if (valueOf(argv, 'only') !== undefined) {
      names = splitList(requireValue(argv, 'only'));
      if (names.some((n) => !/^[A-Za-z][A-Za-z0-9_]*$/.test(n))) throw new CliUsageError('--only may contain only function names separated by commas');
      // POUCENI(#643) upstream: without a plan NEW cannot be told from CHANGED/MOVED, so the window passes `--plan plan.json`; an unreadable plan is a STOP (fail closed).
      if (valueOf(argv, 'plan') !== undefined) {
        try { mustExist = mustExistFromPlan(readPlan(requireValue(argv, 'plan')), names); } catch (e) { stderr(`❌ --plan: the plan cannot be read (${safeMessage(e)}) - the env check does not start`); return 1; }
      }
    } else {
      throw new CliUsageError('usage: check-live-env.mjs --config C --defaults F (--only a,b [--plan plan.json] | --admin plan.json [--functions changed|a,b] | --all)');
    }
    const client = makeLiveClient({ ctx, env, fetchImpl, tokenEnv, sleep });
    try {
      const r = await assertLive(names, { mustExist, project: client.project, region: client.region, getJson: client.getJson, ...project });
      stdout(`✅ check-live-env: ${names.length} functions to deploy, found live ${r.checked}, the live env matches the defaults in the code (${r.withEnv} functions also carry other variables the code does not read and the deploy drops)`);
      for (const d of r.approved) stdout(`ℹ️ approved drop: ${d.key} at ${d.count} functions - ${d.reason}`); // a name and a reason only, no values
      return 0;
    } catch (e) {
      stderr(client.scrub(e.message));
      return 1;
    }
  } catch (e) {
    stderr(`check-live-env: ${safeMessage(e)}`);
    return exitCodeOf(e, 1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2), { env: process.env, fetchImpl: globalThis.fetch });
}
