#!/usr/bin/env node
// Ported from <upstream> scripts/deploy/hosting-rollback.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// CLI of the manual rollback of a Firebase Hosting site (the library is lib/hosting-rollback.mjs).
//   --site <target> --plan                        only GET: the live version, the target, the target of the approval -> stdout + GITHUB_OUTPUT (current, target, target_time, approval)
//   --site <target> --apply --expect <approval>   GET again, another target than --expect = an error; one POST releases.create; GET and verify the live version
// Port: the sites are PROJECT DATA (`adapterOptions.deploy-firebase.hostingTargets`, target -> site id), not a constant; the token is read from the environment variable
// named by `--token-env` (default GCP_ACCESS_TOKEN), never from an argument, and it never reaches the output or an error. Exit: 0 = done, 1 = the plan / the call failed, 2 = usage / config.
// The client is injected (`fetchImpl`): there is no default client in the library; the entry point below passes the real `fetch`.
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { CliUsageError, DEFAULT_TOKEN_ENV, TOKEN_ENV_RE, exitCodeOf, loadCliContext, safeMessage, valueOf } from '../lib/cli-support.mjs';
import { apply, plan } from '../lib/hosting-rollback.mjs';
import { redact } from '../lib/redact.mjs';
import { normalizeTargets, sitesMapOf } from '../lib/hosting-config.mjs';

const KNOWN = new Set(['--site', '--expect', '--plan', '--apply', '--config', '--token-env']);

export function parseArgs(argv) {
  const out = { site: null, mode: null, expect: null };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    const [flag] = a.split('=');
    if (!KNOWN.has(flag)) throw new CliUsageError(`unknown argument: ${a}`);
    if (['--site', '--expect'].includes(flag)) {
      const v = valueOf(argv, flag.slice(2));
      if (!v) throw new CliUsageError(`${flag} needs a value`);
      out[flag.slice(2)] = v;
      if (!a.includes('=')) i += 1;
    } else if (['--config', '--token-env'].includes(flag)) {
      if (!a.includes('=')) i += 1;
    } else if (flag === '--plan' || flag === '--apply') {
      if (out.mode) throw new CliUsageError('only one of --plan / --apply');
      out.mode = flag.slice(2);
    }
  }
  if (!out.site) throw new CliUsageError('--site <target> is missing');
  if (!out.mode) throw new CliUsageError('--plan or --apply is missing');
  if (out.mode === 'apply' && !out.expect) throw new CliUsageError('--apply needs --expect <the approval target of the dry run>');
  if (out.mode === 'plan' && out.expect) throw new CliUsageError('--expect only with --apply');
  return out;
}

/** @returns the exit code. `env`, `fetchImpl` and the output are injected (a test needs no network). */
export async function main(argv, { env = {}, fetchImpl, log = console.log, stderr = console.error } = {}) {
  let token = '';
  try {
    const args = parseArgs(argv);
    const { opts } = loadCliContext(argv);
    const tokenEnv = valueOf(argv, 'token-env') ?? DEFAULT_TOKEN_ENV;
    if (!TOKEN_ENV_RE.test(tokenEnv)) throw new CliUsageError('--token-env is not a variable name');
    token = env[tokenEnv] ?? '';
    if (!token) throw new CliUsageError(`the token variable ${tokenEnv} is empty (the caller must hand the access token over through the environment)`);
    const sites = sitesMapOf(normalizeTargets(opts.hostingTargets));
    if (!Object.keys(sites).length) throw new CliUsageError('no hosting target is configured (adapterOptions.deploy-firebase.hostingTargets)');
    const r = args.mode === 'plan'
      ? await plan({ fetchImpl, token, siteKey: args.site, sites })
      : await apply({ fetchImpl, token, siteKey: args.site, sites, expect: args.expect });
    log(`${args.mode === 'plan' ? 'plan' : 'rolled back'}: ${r.site} live ${r.current} -> target ${r.target} (release of the target ${r.targetTime}); approval target ${r.approval}`);
    if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `current=${r.current}\ntarget=${r.target}\ntarget_time=${r.targetTime}\napproval=${r.approval}\n`);
    return 0;
  } catch (e) {
    stderr(`hosting-rollback: ${safeMessage(e, (t) => redact(String(t)).replaceAll(token || '\u0000', '***'))}`);
    return exitCodeOf(e, 1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2), { env: process.env, fetchImpl: globalThis.fetch });
}
