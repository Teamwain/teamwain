#!/usr/bin/env node
// Ported from <upstream> scripts/deploy/runtime-sa-inventory.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md) - the CLI (SPEED-3 upstream). READ-ONLY over the source.
//   runtime-sa-inventory.mjs --config C                 table per group (markdown)
//   runtime-sa-inventory.mjs --config C --json          machine readable
//   runtime-sa-inventory.mjs --config C --fn <name>     one function, with the files that brought each capability
//   runtime-sa-inventory.mjs --config C --map           summary of files.runtimeSa: account -> functions, waves, keys, capabilities
import { pathToFileURL } from 'node:url';
import { CliUsageError, exitCodeOf, loadCliContext, safeMessage, valueOf } from '../lib/cli-support.mjs';
import { loadCodebases } from '../index.mjs';
import { readData } from '../lib/options.mjs';
import { inventory, markdown } from '../lib/runtime-sa-inventory.mjs';
import { codeConstsOf, summarizeMap } from '../lib/runtime-sa.mjs';

export async function main(argv, { stdout = console.log, stderr = console.error } = {}) {
  try {
    const { root, ctx } = loadCliContext(argv);
    const reg = readData(ctx, 'functionsRegistry');
    if (!reg) throw new CliUsageError('files.functionsRegistry is not configured');
    const map = readData(ctx, 'runtimeSa');
    const markers = map ? [...new Set(Object.values(map.accounts ?? {}).flatMap((a) => codeConstsOf(a).map((c) => c.file)))] : [];
    const inv = inventory({ root, scans: loadCodebases(ctx), reg, markers });
    if (argv.includes('--json')) { stdout(JSON.stringify(inv, null, 2)); return 0; }
    if (argv.includes('--map')) {
      if (!map) throw new CliUsageError('files.runtimeSa is not configured');
      for (const [acc, o] of Object.entries(summarizeMap({ map, registry: reg, inventory: inv })).sort()) {
        stdout(`${acc}: ${o.functions} functions (critical ${o.critical}, wide ${o.wide}, running ${o.running}) - waves ${Object.entries(o.waves).sort().map(([w, n]) => `${w}:${n}`).join(' ')}`);
        stdout(`  capabilities: ${o.caps.join(', ') || '-'}`, `\n  keys (${o.secrets.length}): ${o.secrets.join(' ') || '-'}`);
      }
      return 0;
    }
    const fn = valueOf(argv, 'fn');
    if (fn === null) throw new CliUsageError('--fn needs a function name');
    stdout(fn ? JSON.stringify(inv[fn] ?? null, null, 2) : markdown(inv));
    return 0;
  } catch (e) {
    stderr(`runtime-sa-inventory: ${safeMessage(e)}`);
    return exitCodeOf(e, 1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await main(process.argv.slice(2));
