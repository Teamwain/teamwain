#!/usr/bin/env node
// Ported from <upstream> scripts/deploy/check-secrets.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// Does every key a function binds exist in Secret Manager? (C4a, D41 upstream). The owner runs it BEFORE a deploy.
//
//   node adapters/deploy-firebase/bin/check-secrets.mjs --config teamwain.config.json --offline   # only prints what would be checked (no client needed)
//   node adapters/deploy-firebase/bin/check-secrets.mjs --config teamwain.config.json             # compares with Secret Manager (REST, lib/gcp-live.mjs)
//   ... --server        # as above, but only functions the server may deploy (the deploy workflow; lib/secrets-scope.mjs)
//   ... --token-env NAME   # variable with the access token (default GCP_ACCESS_TOKEN)
//
// 🔴 Reads secret NAMES only (`secrets.list`), never values or versions. Writes nothing.
// What is checked: the union of `secrets` of the registry (keys BOUND at deploy time - a missing key fails the deploy) and every `defineSecret()`
// in the source of the codebases. A key in Secret Manager that nobody binds is information only (a cleanup candidate), not an error.
//
// Generalised: the live client and the token come from the CALLER (`main(argv, { env, fetchImpl })`; this file's entry point passes `fetch` and
// `process.env`), the project id from adapterOptions.deploy-firebase, the registry / map / build-account list from files.*.
// Exit: 0 = all keys exist (or --offline), 1 = a key is missing / Secret Manager cannot be read, 2 = usage, config or no client / token.
import { pathToFileURL } from 'node:url';
import { CliUsageError, DEFAULT_TOKEN_ENV, exitCodeOf, loadCliContext, makeLiveClient, safeMessage, valueOf } from '../lib/cli-support.mjs';
import { readData } from '../lib/options.mjs';
import { secretNames } from '../lib/secrets-used.mjs';
import { listSecretNames } from '../lib/gcp-live.mjs';
import { boundSecrets, requiredSecrets } from '../lib/secrets-scope.mjs';
import { loadCodebases } from '../index.mjs';

/** Names of the build-account list (`files.buildMigrated`); `null` + a reason when it is missing or unreadable (the caller then checks ALL functions). */
function readMigrated(ctx, opts) {
  try {
    const m = readData(ctx, 'buildMigrated');
    if (m && Array.isArray(m.functions) && m.functions.length) return { set: new Set(m.functions), why: null };
    if (!m && opts.buildAccountCheck === false) return { set: null, why: null };
    return { set: null, why: m ? 'files.buildMigrated: the functions array is missing or empty' : 'files.buildMigrated is not configured' };
  } catch (e) { return { set: null, why: String(e.message).slice(0, 200) }; }
}

/** @returns the exit code. `fetchImpl`, `env`, `sleep` and the output are injected (tests); there is no default client. */
export async function main(argv, { env = {}, fetchImpl, stdout = console.log, stderr = console.error, sleep } = {}) {
  const log = stdout;
  try {
    const offline = argv.includes('--offline');
    const server = argv.includes('--server');
    const { ctx, opts } = loadCliContext(argv);
    const tokenEnv = valueOf(argv, 'token-env') ?? DEFAULT_TOKEN_ENV;
    const registry = readData(ctx, 'functionsRegistry');
    if (!registry) throw new CliUsageError('files.functionsRegistry is not configured');
    let map = null;
    let migrated = { set: null, why: null };
    if (server) {
      map = readData(ctx, 'runtimeSa');
      if (!map) throw new CliUsageError('--server needs files.runtimeSa (the runtime-account map)');
      migrated = readMigrated(ctx, opts);
      if (migrated.why) stderr(`⚠️  ${migrated.why} - the secrets of ALL functions are checked`);
    }
    const { bound, skipped, skippedOnly } = boundSecrets(registry, { server, map, buildMigrated: migrated.set });
    const defined = [...new Set(loadCodebases(ctx).flatMap((cb) => secretNames(cb.src)))].sort();
    const required = requiredSecrets(bound, defined, skippedOnly);
    if (skipped.length) {
      const names = skipped.map((x) => x.name);
      log(`(--server) skipped ${names.length} functions the server will not deploy (an account without actAs / wide rights / an account move / the compute build account): ${names.slice(0, 6).join(', ')}${names.length > 6 ? ', ...' : ''}`);
    }
    log(`Keys to check: ${required.length} (bound ${bound.size}, defined in source ${defined.length})`);
    for (const k of required) {
      const users = bound.get(k) ?? [];
      log(`  ${k.padEnd(28)} ${users.length ? `bound by ${users.length} functions` : 'defined, nobody binds it'}`);
    }
    if (offline) {
      log(`\n(--offline) The online mode reads the key names from Secret Manager (project ${opts.projectId}) over REST secrets.list`);
      return 0;
    }

    const client = makeLiveClient({ ctx, env, fetchImpl, tokenEnv, sleep });
    let present;
    try { present = await listSecretNames({ project: client.project, getJson: client.getJson }); } catch (e) {
      stderr(`❌ Secret Manager could not be read: ${safeMessage(e, client.scrub)}`);
      return 1;
    }
    const missing = required.filter((k) => !present.has(k));
    const unused = [...present].filter((k) => !required.includes(k)).sort();
    if (unused.length) log(`\nℹ️  in Secret Manager but nobody binds or defines it: ${unused.join(', ')}`);
    if (missing.length) {
      for (const k of missing) stderr(`❌ ${k} is missing in Secret Manager - bound by: ${(bound.get(k) ?? ['(only defined)']).join(', ')}`);
      return 1;
    }
    log(`\n✅ all ${required.length} keys exist in Secret Manager`);
    return 0;
  } catch (e) {
    stderr(`check-secrets: ${safeMessage(e)}`);
    return exitCodeOf(e, 1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2), { env: process.env, fetchImpl: globalThis.fetch });
}
