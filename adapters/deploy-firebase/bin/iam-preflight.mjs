#!/usr/bin/env node
// Ported from <upstream> scripts/deploy/lib/iam-preflight.mjs (the CLI part, `main`) @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// IAM-PREFLIGHT-1 upstream (#603): a dry run checks the permissions the real run will need BEFORE the approval is spent (what / why: lib/iam-profiles.mjs, lib/iam-preflight.mjs).
//
//   iam-preflight.mjs --config C --profile admin-deploy --functions changed --admin-deployer NAME [--token-env NAME]
//   iam-preflight.mjs --config C --profile new-fn-deploy --functions a,b --admin-deployer NAME
//   iam-preflight.mjs --config C --profile admin-dryrun --reader NAME
//   ... --act-as-role roles/...   # the role of the printed fix commands (default roles/iam.serviceAccountUser)
// The project comes from the config (adapterOptions.deploy-firebase.projectId); the account names (`--admin-deployer`, `--reader`) are project data - the caller names them (the workflow input).
// The token is read from the variable named by `--token-env` (default GCP_ACCESS_TOKEN); the HTTP client is injected. Nothing is changed in the cloud: only POST ...:testIamPermissions.
// A missing binding prints ONE set of ready commands for the owner (text only, never run). Exit: 0 = OK, 1 = a permission is missing / the check failed, 2 = usage, config or no client / token.
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { CliUsageError, DEFAULT_TOKEN_ENV, TOKEN_ENV_RE, exitCodeOf, loadCliContext, safeMessage, valueOf } from '../lib/cli-support.mjs';
import { readData } from '../lib/options.mjs';
import { redact } from '../lib/redact.mjs';
import { PROFILES, buildRequirements, resolveFunctions } from '../lib/iam-profiles.mjs';
import { DEFAULT_ACT_AS_ROLE, fixCommands, runPreflight } from '../lib/iam-preflight.mjs';

const KNOWN = ['config', 'profile', 'functions', 'admin-deployer', 'reader', 'act-as-role', 'token-env'];
const ROLE_RE = /^roles\/[A-Za-z0-9_.]{1,100}$/;

/** `--name value` / `--name=value` only for the known names; an unknown flag is a usage error. @returns plain object of the values */
export function parseArgs(argv) {
  const o = {};
  for (const a of argv) {
    if (!a.startsWith('--')) continue;
    const name = a.slice(2).split('=')[0];
    if (!KNOWN.includes(name)) throw new CliUsageError(`unknown argument ${a.split('=')[0]}`);
  }
  for (const k of KNOWN) {
    const v = valueOf(argv, k);
    if (v === null) throw new CliUsageError(`--${k} needs a value`);
    if (v !== undefined) o[k] = v;
  }
  if (!PROFILES[o.profile]) throw new CliUsageError(`--profile ${Object.keys(PROFILES).join('|')}`);
  if (o['act-as-role'] !== undefined && !ROLE_RE.test(o['act-as-role'])) throw new CliUsageError('--act-as-role must look like roles/<name>');
  return o;
}

/** @returns the exit code. `fetchImpl`, `env`, `sleep` and the output are injected; there is no default client. */
export async function main(argv, { env = {}, fetchImpl, stdout = console.log, stderr = console.error, sleep, summary } = {}) {
  const sum = summary ?? ((line) => { if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${line}\n`); });
  try {
    const o = parseArgs(argv);
    const { ctx, opts } = loadCliContext(argv);
    const tokenEnv = o['token-env'] ?? DEFAULT_TOKEN_ENV;
    if (!TOKEN_ENV_RE.test(tokenEnv)) throw new CliUsageError('--token-env must be the NAME of an environment variable');
    if (typeof fetchImpl !== 'function') throw new CliUsageError('no HTTP client was injected - nothing was checked');
    const token = env[tokenEnv];
    const profile = PROFILES[o.profile];
    const runtimeSa = readData(ctx, 'runtimeSa');
    if (!runtimeSa) throw new CliUsageError('files.runtimeSa (the runtime-account map) is not configured');
    const buildSa = profile.actAs ? readData(ctx, 'buildMigrated') : null;
    if (profile.actAs && !buildSa) throw new CliUsageError('files.buildMigrated (the build-account list) is not configured');
    const errors = [];
    let functions = [];
    if (profile.actAs) { const r = resolveFunctions(o.functions, runtimeSa); functions = r.names; errors.push(...r.errors); }
    const req = buildRequirements({ profile: o.profile, project: opts.projectId, runtimeSa, buildSa, functions, principals: { adminDeployer: o['admin-deployer'], reader: o.reader } });
    req.errors.push(...errors);
    const res = await runPreflight({ req, token: typeof token === 'string' && token.trim() ? token : '', fetchImpl, sleep });
    const fix = res.ok ? [] : fixCommands(req, res.gaps, opts.projectId, { actAsRole: o['act-as-role'] ?? DEFAULT_ACT_AS_ROLE });
    const text = redact([`IAM preflight (${o.profile}, account ${req.principal || '?'}):`, ...res.lines,
      ...(fix.length ? ['', 'Commands for the owner (a cloud shell; the workflow only prints them, never runs them):', ...fix] : [])].join('\n'));
    stdout(token ? text.replaceAll(token, '***') : text);
    sum(`### IAM preflight\n\`\`\`\n${text}\n\`\`\``);
    if (!res.ok) { stderr('::error::A permission is missing (or the check failed). Nothing is deployed and the approval was not spent.'); return 1; }
    return 0;
  } catch (e) {
    stderr(`iam-preflight: ${safeMessage(e)}`);
    return exitCodeOf(e, 1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2), { env: process.env, fetchImpl: globalThis.fetch });
}
