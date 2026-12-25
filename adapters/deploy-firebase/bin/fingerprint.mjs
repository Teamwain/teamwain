#!/usr/bin/env node
// Ported from <upstream> scripts/deploy/fingerprint.mjs @ 9e9928a761237dd9cd9611c59687ae68c0bf097c (UPSTREAM.md)
// Fingerprints of all functions now (C4a). Read-only: writes nothing.
//   node adapters/deploy-firebase/bin/fingerprint.mjs --config teamwain.config.json              # summary
//   node adapters/deploy-firebase/bin/fingerprint.mjs --config teamwain.config.json --json       # { name: hash }
//   node adapters/deploy-firebase/bin/fingerprint.mjs --config teamwain.config.json --parts NAME # what one fingerprint is made of
// Needs a fresh build of the functions - part of the fingerprint is the declaration from `__endpoint` (keys, memory, timeout, trigger).
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { parseProjectConfig } from '#core/config/index.mjs';
import { loadCodebases } from '../index.mjs';
import { loadEndpoints } from '../host/endpoints-loader.mjs';
import { hashesOnly } from '../lib/fingerprint.mjs';
import { fingerprintProject } from '../lib/baseline-compare.mjs';

/** Run with injected pieces (tests): returns the exit code. */
export async function main(argv, deps = {}) {
  const { stdout = (t) => process.stdout.write(`${t}\n`), stderr = console.error, loadEndpointsFn = loadEndpoints } = deps;
  const opt = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : null; };
  const file = resolve(opt('--config') ?? 'teamwain.config.json');
  let result;
  try {
    const ctx = { root: dirname(file), config: parseProjectConfig(JSON.parse(readFileSync(file, 'utf8'))) };
    result = fingerprintProject({ ctx, loadCodebases, loadEndpoints: loadEndpointsFn });
  } catch (e) { stderr(`fingerprint: ${String(e.message).split('\n')[0]}`); return 2; }
  const { fingerprints, errors } = result;
  if (argv.includes('--json')) stdout(JSON.stringify(hashesOnly(fingerprints), null, 2));
  else if (argv.includes('--parts')) {
    const name = opt('--parts');
    const fp = Object.hasOwn(fingerprints, name ?? '') ? fingerprints[name] : null;
    if (!fp) { stderr(`function '${name}' does not exist`); return 2; }
    stdout(JSON.stringify(fp, null, 2));
  } else {
    const n = Object.keys(fingerprints).length;
    const uniq = new Set(Object.values(fingerprints).map((f) => f.hash)).size;
    stdout(`fingerprints: ${n} functions, ${uniq} distinct (functions of one file with the same declaration share a fingerprint)`);
  }
  if (errors.length) { stderr(`the registry does not match the code (${errors.length}): ${errors.slice(0, 3).join('; ')}`); return 1; }
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}`) process.exitCode = await main(process.argv.slice(2));
