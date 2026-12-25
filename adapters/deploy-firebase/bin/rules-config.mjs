#!/usr/bin/env node
// Writes the Firebase config of the rules deploy (T2g4b4, #106; upstream: a heredoc of the deploy-rules workflow with fixed file names).
//   rules-config.mjs [--config teamwain.config.json] [--out firebase.rules-deploy.json]
// WHY a generated file: the `firebase.json` of the default branch changes by a normal merge (no approval of the owner) and a future `predeploy` / `postdeploy` would run with the identity of the rules deployer.
// The generated config has ONLY the keys `firestore` and `storage` with the three paths (`rulesFiles` of the adapter options merged with the defaults, the same map as rules-drift) and NO hook.
// What is deployed (`--only`) is decided by the workflow (one `case` in its guard job); this bin only fixes WHERE the files are.
// Reads the config and writes one file of the project; no network, no token. Exit: 0 = written, 1 = a problem of the data, 2 = usage / config.
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { CliUsageError, exitCodeOf, loadCliContext, safeMessage, valueOf } from '../lib/cli-support.mjs';
import { realInside } from '../lib/options.mjs';
import { rulesFileMap } from '../lib/rules-autodry.mjs';

const SAFE_FILE_RE = /^[A-Za-z0-9._][A-Za-z0-9._/-]{0,100}$/;

/** The config object: exactly the two keys, the three paths, no hook. Throws on an invalid map. */
export function rulesDeployConfig(rulesFiles) {
  const m = rulesFileMap(rulesFiles);
  return { firestore: { rules: m.rules, indexes: m.indexes }, storage: { rules: m.storage } };
}

/** @returns the exit code. `env` and the output are injected. */
export function main(argv, { log = console.log, stderr = console.error } = {}) {
  try {
    const { root, opts } = loadCliContext(argv);
    const out = valueOf(argv, 'out') ?? 'firebase.rules-deploy.json';
    if (typeof out !== 'string' || !SAFE_FILE_RE.test(out) || out.includes('..')) throw new CliUsageError(`a file name is not allowed: ${JSON.stringify(String(out).slice(0, 40))}`);
    let config;
    try { config = rulesDeployConfig(opts.rulesFiles); } catch (e) { throw new CliUsageError(String(e.message)); }
    writeFileSync(realInside(root, out, '--out'), `${JSON.stringify(config, null, 2)}\n`);
    log(`rules-config: ${out} written: ${JSON.stringify(config)}`);
    return 0;
  } catch (e) {
    stderr(`rules-config: ${safeMessage(e)}`);
    return exitCodeOf(e, 1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
