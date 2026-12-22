#!/usr/bin/env node
// Ported from <upstream> scripts/deploy/check-functions-env.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// Guard against dotenv files in the deployed codebases; logic in lib/functions-env.mjs. Prints variable NAMES only, never values.
//   node adapters/deploy-firebase/bin/check-functions-env.mjs --config teamwain.config.json --line=NAME=value [--rotated=A,B] [--codebase=<name>]
// Exit: 0 = clean; 1 = problem found / bad input; 2 = config.
import { checkRepo } from '../lib/functions-env.mjs';
import { redact } from '../lib/redact.mjs';
import { loadProject, parseArgs as parseBase } from './prepare-dotenv.mjs';

/** Base flags plus `--rotated=A,B` (rotated secret names that must never appear in a dotenv). */
export function parseArgs(argv) {
  const base = parseBase(argv);
  const r = argv.find((a) => a.startsWith('--rotated='));
  return { ...base, rotatedKeys: r ? r.slice(10).split(',').map((s) => s.trim()).filter(Boolean) : [] };
}

/** Run with injected output (tests): returns the exit code. */
export function main(argv, { stdout = console.log, stderr = console.error } = {}) {
  const args = parseArgs(argv);
  let project;
  try { project = loadProject(args.config); } catch (e) { stderr(`check-functions-env: ${redact(e.message.split('\n')[0])}`); return 2; }
  let r;
  try { r = checkRepo({ root: project.root, codebase: args.codebase, projectId: project.projectId, line: args.line, rotatedKeys: args.rotatedKeys }); } catch (e) { stderr(`check-functions-env: ${redact(e.message)}`); return 1; }
  if (r.errors.length) {
    stderr(`check-functions-env: ${r.errors.length} problem(s) (SEC-ENV-GUARD) - deploy stopped:`);
    for (const e of r.errors) stderr(`   - ${redact(e)}`);
    return 1;
  }
  stdout(`check-functions-env: ${r.checked} codebase(s), dotenv: ${r.files.join(', ') || '(none)'}, ignore OK`);
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}`) process.exitCode = main(process.argv.slice(2));
