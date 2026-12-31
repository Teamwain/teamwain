#!/usr/bin/env node
// Ported from <upstream> scripts/deploy/preflight.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md). Port change (T4e, issue #154): the CLI wrapper over the already ported lib/preflight.mjs; the root,
// the codebases and the extra trees come from teamwain.config.json (like record.mjs), the vendoring tool of the product is not part of teamwain (`vendor` stays null = only node_modules are checked).
// Checks the environment before a manual batch / a push of the fingerprints (reads the disk only, no network):
//   node adapters/deploy-firebase/bin/preflight.mjs [--config teamwain.config.json]                # everything: trees for build + predeploy + hosting + pre-push
//   node adapters/deploy-firebase/bin/preflight.mjs --for deploy                                  # only build / predeploy / hosting
//   node adapters/deploy-firebase/bin/preflight.mjs --for push                                    # only pre-push (record.mjs --pr calls it itself)
// Exit: 0 = fine, 1 = a missing node_modules (the fix command is printed), 2 = bad switch / config. Not an allowlisted task (no workflow calls it, docs/rozhodnuti/T4e-kanarek-uklid-cli.md).
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseProjectConfig } from '#core/config/index.mjs';
import { loadCodebases } from '../index.mjs';
import { projectRootOf, resolveOptions } from '../lib/options.mjs';
import { formatPreflight, runPreflight } from '../lib/preflight.mjs';

export const MODES = Object.freeze(['all', 'deploy', 'push']);
const USAGE = `usage: preflight.mjs [--config teamwain.config.json] [--for ${MODES.join('|')}]`;

/** `--config P` / `--config=P`, `--for M` / `--for=M`; anything else is an error (no silent default for a typo). */
export function parseArgs(argv) {
  const out = { config: 'teamwain.config.json', mode: 'all' };
  for (let i = 0; i < argv.length; i += 1) {
    const [flag, inline] = argv[i].split(/=(.*)/s);
    const key = { '--config': 'config', '--for': 'mode' }[flag];
    if (!key) throw new Error(`unknown argument: ${argv[i]}`);
    const value = inline ?? argv[++i];
    if (!value || value.startsWith('--')) throw new Error(`${flag} needs a value`);
    out[key] = value;
  }
  if (!MODES.includes(out.mode)) throw new Error(`--for: ${MODES.join(' | ')}`);
  return out;
}

/** Run with injected pieces (tests): returns the exit code. */
export function main(argv, { stdout = console.log, stderr = console.error } = {}) {
  let args;
  try { args = parseArgs(argv); } catch (e) { stderr(`ERROR ${e.message}\n${USAGE}`); return 2; }
  let ctx;
  try { const file = resolve(args.config); ctx = { root: dirname(file), config: parseProjectConfig(JSON.parse(readFileSync(file, 'utf8'))) }; } catch (e) { stderr(`preflight: ${String(e.message).split('\n')[0]}`); return 2; }
  let result;
  try { result = runPreflight(projectRootOf(ctx), { mode: args.mode, codebases: loadCodebases(ctx), extra: resolveOptions(ctx).preflight }); } catch (e) { stderr(`preflight: ${String(e.message).split('\n')[0]}`); return 2; }
  stdout(formatPreflight(result));
  return result.problems.length ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main(process.argv.slice(2));
