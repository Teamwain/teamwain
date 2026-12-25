#!/usr/bin/env node
// Ported from <upstream> scripts/deploy/prepare-dotenv.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// Temporary dotenv for the time of the Firebase deploy; logic in lib/dotenv.mjs. Prints paths only, never content. Runs nothing else.
//   node adapters/deploy-firebase/bin/prepare-dotenv.mjs --config teamwain.config.json --line=NAME=value [--codebase=<name>|all] [--cleanup]
// Exit: 0 = done; 1 = error (unknown codebase, bad line, refused path); 2 = config.
import { readFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { parseProjectConfig } from '#core/config/index.mjs';
import { cleanupDotenv, dotenvName, prepareDotenv } from '../lib/dotenv.mjs';
import { redact } from '../lib/redact.mjs';
import { resolveOptions } from '../lib/options.mjs';

/** `argv` -> `{ config, codebase, line, cleanup }` (`--k=v` and `--k v` both accepted). */
export function parseArgs(argv) {
  const opt = (k) => {
    const eq = argv.find((a) => a.startsWith(`--${k}=`));
    if (eq) return eq.slice(k.length + 3);
    const i = argv.indexOf(`--${k}`);
    return i >= 0 ? argv[i + 1] : null;
  };
  return { config: opt('config') ?? 'teamwain.config.json', codebase: opt('codebase'), line: opt('line'), cleanup: argv.includes('--cleanup') };
}

/** Project root + validated `projectId` from the config. Throws on a broken config (exit 2). */
export function loadProject(configPath) {
  const file = resolve(configPath);
  const config = parseProjectConfig(JSON.parse(readFileSync(file, 'utf8')));
  const root = dirname(file);
  const opts = resolveOptions({ root, config });
  return { root, projectId: opts.projectId };
}

/** Run with injected output (tests): returns the exit code. */
export function main(argv, { stdout = console.log, stderr = console.error } = {}) {
  const args = parseArgs(argv);
  let project;
  try { project = loadProject(args.config); } catch (e) { stderr(`prepare-dotenv: ${redact(e.message.split('\n')[0])}`); return 2; }
  const { root, projectId } = project;
  try {
    const name = dotenvName(projectId);
    const files = args.cleanup ? cleanupDotenv({ root, codebase: args.codebase, projectId }) : prepareDotenv({ root, codebase: args.codebase, projectId, line: args.line });
    const rel = files.map((f) => relative(root, f).split('\\').join('/'));
    stdout(`${args.cleanup ? 'prepare-dotenv: removed' : 'prepare-dotenv: written'} ${rel.length}x ${name}${rel.length ? ` (${rel.join(', ')})` : ''}`);
    return 0;
  } catch (e) {
    stderr(`prepare-dotenv: ${redact(e.message)}`);
    return 1;
  }
}

if (import.meta.url === `file://${process.argv[1]}`) process.exitCode = main(process.argv.slice(2));
