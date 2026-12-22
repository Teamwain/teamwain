#!/usr/bin/env node
// Ported from <upstream> scripts/deploy/fingerprint-baseline.mjs @ 9e9928a761237dd9cd9611c59687ae68c0bf097c (UPSTREAM.md)
// Comparison of the stored fingerprints with reality (FP-1/FP-2). NOTHING IS DEPLOYED, NOTHING IS READ FROM GCP. Dry-run by default.
//   node adapters/deploy-firebase/bin/fingerprint-baseline.mjs --config teamwain.config.json [--json] [--check] [--symbol-aware]
//        [--apply [--exclude=a,b]] [--explain=<function>]
// Exit: 0 = done; 1 = --check found a difference (or the records do not match the code); 2 = a precondition is not met (shallow clone, dirty inputs, no build, no typescript).
// Writes only `files.fingerprintsDir/*.json` and `files.fingerprintLog` of the config, inside the project root.
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseProjectConfig } from '#core/config/index.mjs';
import { loadCodebases } from '../index.mjs';
import { makeGit } from '../git/baseline-git.mjs';
import { loadEndpoints } from '../host/endpoints-loader.mjs';
import { requireFrom } from '../host/require-from.mjs';
import { STATE, parseExclude } from '../lib/baseline.mjs';
import { applyBaseline } from '../lib/baseline-apply.mjs';
import { compareBaseline } from '../lib/baseline-compare.mjs';
import { reportJson, reportLines } from '../lib/baseline-report.mjs';
import { projectRootOf, resolveOptions } from '../lib/options.mjs';
import { loadTypeScript } from '../lib/symbols.mjs';

/** `argv` -> flags. */
export function parseArgs(argv) {
  const opt = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : null; };
  return {
    config: opt('--config') ?? 'teamwain.config.json',
    flags: { json: argv.includes('--json'), apply: argv.includes('--apply'), check: argv.includes('--check'), symbolAware: argv.includes('--symbol-aware'),
      exclude: parseExclude(argv), explain: (argv.find((a) => a.startsWith('--explain=')) ?? '').slice('--explain='.length) || null },
  };
}

/** Run with injected pieces (tests): returns the exit code. */
export async function main(argv, deps = {}) {
  const { stdout = console.log, stderr = console.error, makeGitFor = makeGit, loadEndpointsFn = loadEndpoints, requireFromFn = requireFrom, loadTs = loadTypeScript } = deps;
  const { config, flags } = parseArgs(argv);
  const file = resolve(config);
  let ctx;
  try { ctx = { root: dirname(file), config: parseProjectConfig(JSON.parse(readFileSync(file, 'utf8'))) }; } catch (e) { stderr(`fingerprint-baseline: ${e.message.split('\n')[0]}`); return 2; }
  try {
    const root = projectRootOf(ctx);
    const git = makeGitFor(root);
    let ts = null;
    if (flags.symbolAware) {
      const opts = resolveOptions(ctx);
      const roots = [...loadCodebases(ctx).map((c) => c.rel), ...Object.values(opts.localPackages)];
      ts = loadTs({ root, roots, requireFrom: requireFromFn });          // a missing typescript is an error, not a silent pass
    }
    const explain = (name, res, relOf) => {
      for (const h of res.hits) {
        stderr(`\n[explain ${name}] ${h.why}: ${relOf(h.file)} ${h.symbol}`);
        for (const k of res.explain(h)) stderr(`    <- ${k.split('|').map((x) => (x.startsWith('/') ? relOf(x) : x)).join(' | ')}`);
      }
    };
    const result = compareBaseline({ ctx, git, loadCodebases, loadEndpoints: loadEndpointsFn, ts, flags, explain });
    const applied = flags.apply ? applyBaseline({ ctx, result, flags }) : null;
    if (flags.json) stdout(reportJson(result, { symbolAware: flags.symbolAware, applied }).trimEnd());
    else reportLines(result, { symbolAware: flags.symbolAware, apply: flags.apply, applied, logName: ctx.config.files.fingerprintLog }).forEach((l) => stdout(l));
    const s = result.summary;
    return flags.check && (s[STATE.safe] || s[STATE.safeSymbol] || s[STATE.unknown]) ? 1 : 0;
  } catch (e) {
    stderr(`fingerprint-baseline: ${e.message}`);
    return e.exitCode ?? 2;
  }
}

if (import.meta.url === `file://${process.argv[1]}`) process.exitCode = await main(process.argv.slice(2));
