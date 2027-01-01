#!/usr/bin/env node
// scripts/workflows/project-command.mjs - the run-task entry `project-command` (T2g4b1, #103): runs the OPTIONAL project command of the deploy adapter
// (`adapterOptions.deploy-firebase.prepareCommand` / `checkCommand`; upstream: `vendor-core --prepare` / `--check`) as an argv array WITHOUT a shell.
//   node scripts/workflows/project-command.mjs --which=prepare|check [--config=teamwain.config.json]
// Not configured = a log line and exit 0 (the step is skipped). The argv was validated by `resolveOptions` (plain words, no `..`, no absolute path, no shell as the
// program), so the project's own program is started from the project root with the environment of the step (the deploy workflow gives this step no token).
// Exit: 0 = done / skipped, 1 = the command failed, 2 = usage or config.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseProjectConfig } from '#core/config/index.mjs';
import { OPTIONS_KEY, resolveOptions } from '#adapters/deploy-firebase/lib/options.mjs';

export const WHICH = Object.freeze({ prepare: 'prepareCommand', check: 'checkCommand' });
const value = (argv, k) => argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);

/** @returns the exit code. The runner and the output are injected (tests start no process). */
export function main(argv = process.argv.slice(2), { run = (cmd, args, cwd) => spawnSync(cmd, args, { cwd, stdio: 'inherit', env: process.env }), log = console.log, err = console.error } = {}) {
  const which = value(argv, 'which');
  if (!Object.hasOwn(WHICH, which ?? '')) { err(`project-command: --which=${Object.keys(WHICH).join('|')} is required`); return 2; }
  let opts;
  let root;
  try {
    const file = resolve(value(argv, 'config') ?? 'teamwain.config.json');
    root = dirname(file);
    opts = resolveOptions({ root, config: parseProjectConfig(JSON.parse(readFileSync(file, 'utf8'))) });
  } catch (e) { err(`project-command: ${String(e.message).split('\n')[0].slice(0, 200)}`); return 2; }
  const argvCmd = opts[WHICH[which]];
  if (!argvCmd) { log(`project-command: adapterOptions.${OPTIONS_KEY}.${WHICH[which]} is not configured - step skipped.`); return 0; }
  log(`project-command: ${which}: ${argvCmd[0]} (${argvCmd.length - 1} argument(s))`);
  const r = run(argvCmd[0], argvCmd.slice(1), root);
  if (r.error || r.status !== 0) { err(`project-command: ${which} failed (${r.error ? r.error.code ?? 'start error' : `exit ${r.status}`}).`); return 1; }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main();
