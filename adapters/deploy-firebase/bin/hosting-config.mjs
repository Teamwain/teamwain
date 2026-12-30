#!/usr/bin/env node
// Writes firebase.hosting.json (only the hosting blocks of the selected targets) for the hosting deploy workflow (T2g4b2, #104; upstream: an inline node script of the workflow).
//   SITES=<target,target> hosting-config.mjs [--config teamwain.config.json] [--firebase-json firebase.json] [--out firebase.hosting.json] [--github-output]
// The selection comes from the environment (the workflow validates the input and hands it over through `env`); empty = every configured target.
// Outputs (GITHUB_OUTPUT with --github-output): `only` = hosting:<site>,... (for the `--only` filter of the deploy command), `dirs` = the directories of the selected targets (comma separated),
// `sites` = the selected target names. Reads and writes files of the project only; no network, no token.
// Exit: 0 = written, 1 = a problem of the data (unknown target, a missing or duplicate block), 2 = usage / config.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { CliUsageError, exitCodeOf, loadCliContext, safeMessage, valueOf } from '../lib/cli-support.mjs';
import { hostingConfigFor, normalizeTargets, onlyOf, selectTargets } from '../lib/hosting-config.mjs';
import { realInside } from '../lib/options.mjs';

const SAFE_FILE_RE = /^[A-Za-z0-9._][A-Za-z0-9._/-]{0,100}$/;

/** @returns the exit code. `env` and the output are injected. */
export function main(argv, { env = {}, log = console.log, stderr = console.error } = {}) {
  try {
    const { root, opts } = loadCliContext(argv);
    const targets = normalizeTargets(opts.hostingTargets);
    const names = selectTargets(targets, env.SITES);
    const firebaseJson = valueOf(argv, 'firebase-json') ?? 'firebase.json';
    const out = valueOf(argv, 'out') ?? 'firebase.hosting.json';
    for (const f of [firebaseJson, out]) if (typeof f !== 'string' || !SAFE_FILE_RE.test(f) || f.includes('..')) throw new CliUsageError(`a file name is not allowed: ${JSON.stringify(String(f).slice(0, 40))}`);
    const src = realInside(root, firebaseJson, '--firebase-json');
    if (!existsSync(src)) throw new CliUsageError(`${firebaseJson} does not exist`);
    for (const n of names) realInside(root, targets[n].dir, `hostingTargets["${n}"]`);
    let parsed;
    try { parsed = JSON.parse(readFileSync(src, 'utf8').replace(/^﻿/, '')); } catch (e) { throw new CliUsageError(`${firebaseJson} is not valid JSON: ${String(e.message).split('\n')[0]}`); }
    const config = hostingConfigFor(parsed, targets, names);
    writeFileSync(realInside(root, out, '--out'), `${JSON.stringify(config, null, 2)}\n`);
    log(`hosting-config: ${out} written for ${names.join(', ')} (${names.map((n) => targets[n].site).join(', ')})`);
    // The blocks without headers / redirects / rewrites (they can be long); the full file stays on the disk of the job only.
    log(JSON.stringify({ hosting: config.hosting.map(({ headers, redirects, rewrites, ...b }) => b) }, null, 2));
    if (argv.includes('--github-output') && env.GITHUB_OUTPUT) {
      appendFileSync(env.GITHUB_OUTPUT, `only=${onlyOf(targets, names)}\ndirs=${[...new Set(names.map((n) => targets[n].dir))].join(',')}\nsites=${names.join(',')}\n`);
    }
    return 0;
  } catch (e) {
    stderr(`hosting-config: ${safeMessage(e)}`);
    return exitCodeOf(e, 1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2), { env: process.env });
}
