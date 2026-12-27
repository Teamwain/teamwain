#!/usr/bin/env node
// Thin bin of lib/rules-drift-cli.mjs (the step "rules and indexes: live vs the default branch" of the deploy job). Reads the LIVE Firestore rules, Storage
// rules and indexes (read only, REST), compares them with the files of the checkout and REPORTS the difference - it NEVER deploys.
//
//   rules-drift.mjs --config C [--github-output] [--expect-zero] [--scope rules|indexes|storage|all] [--token-env NAME]
//   rules-drift.mjs --config C --live-json live.json ...     # the live state from a file instead of REST (no client / token needed)
//
// The logic is lib/rules-drift-cli.mjs (`main`, unchanged); this file only adds what the library may not have: the config file, the process
// environment and the live reader (lib/cli-support.mjs: the token comes from the CALLER's `--token-env`, default GCP_ACCESS_TOKEN; no ADC).
// Without `--live-json` a missing client / token is exit 2 (the library alone would only report "could not compare", a sentence, not a failure).
// Exit codes of the library: 0 = reported (also with a difference), 1 = `--expect-zero` and a difference / a failed comparison remains, 2 = misuse.
import { pathToFileURL } from 'node:url';
import { CliUsageError, DEFAULT_TOKEN_ENV, exitCodeOf, loadCliContext, makeLiveClient, safeMessage, valueOf } from '../lib/cli-support.mjs';
import { main as driftMain } from '../lib/rules-drift-cli.mjs';

/** @returns the exit code. `env`, `fetchImpl`, `sleep` and the output are injected; there is no default client. */
export async function main(argv, { env = {}, fetchImpl, sleep, stderr = console.error, log = console.log } = {}) {
  try {
    const { root, config, ctx } = loadCliContext(argv);
    const deps = { config, root, log };
    if (valueOf(argv, 'live-json') === undefined) {
      const client = makeLiveClient({ ctx, env, fetchImpl, tokenEnv: valueOf(argv, 'token-env') ?? DEFAULT_TOKEN_ENV, sleep });
      deps.restGetJson = client.getJson;
    }
    // The library reads `--name value` of its own flags; the flags of this bin (`--config`, `--token-env`) are not its business and are ignored there.
    return await driftMain({ argv, env, deps });
  } catch (e) {
    stderr(`rules-drift: ${safeMessage(e)}`);
    return exitCodeOf(e, 1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2), { env: process.env, fetchImpl: globalThis.fetch });
}
