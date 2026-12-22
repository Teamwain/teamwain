#!/usr/bin/env node
// Ported from <upstream> scripts/deploy/registry-check.mjs @ f10df66ff0732660f2eca10cd23e7910af356701 (UPSTREAM.md) - REDUCED, see below (T4g #171: + frozen isolation, runtime-sa inventory).
//
// scripts/workflows/registry-check.mjs - does the function registry agree with the code? (C4a, D91) A CI gate, deliberately NOT wired into
// the adapter's `buildSteps` (upstream has it in CI, not in the window plan; review of #41).
//   node scripts/workflows/registry-check.mjs [--deep]      # fast: no build; --deep also compares trigger / secrets with the build (`__endpoint`)
// Checks (library code of the `deploy-firebase` adapter): `checkRegistry` (registry == exports both ways, module, codebase, class, reasons,
// extraInputs, secretsReachable == static analysis, secrets <= secretsReachable), the 1-record-1-line format (`checkFormatted`) and the
// structure of the runtime-SA map (`checkRuntimeSa`, `files.runtimeSa`) WITH the code inventory (`lib/runtime-sa-inventory.mjs`: capabilities from the closure, account constants).
// Frozen-copy isolation (WEB-103, `lib/frozen.mjs`) runs when `adapterOptions.deploy-firebase.frozen` is set: frozen functions reach only the locked copy, live ones never reach it,
// the copy == its manifest. Without the setting the project has no snapshot and the CLI says so (no silent weaker gate).
// NOT part of this port: `--fix` and `--self-test` (T4g keeps upstream's checks; the self-test cases live as tests of the port, see docs/rozhodnuti/T4g-hranicni.md).
// A project without the `firebase` deploy adapter has no registry: exit 0 with a note. Exit: 0 = agrees, 1 = differences, 2 = bad use / config.
import { existsSync, readFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadProjectConfig, projectRoot } from '#core/config/index.mjs';
import { loadCodebases } from '#adapters/deploy-firebase/index.mjs';
import { loadEndpoints } from '#adapters/deploy-firebase/host/endpoints-loader.mjs';
import { dataPath, projectRootOf, readData, resolveOptions } from '#adapters/deploy-firebase/lib/options.mjs';
import { checkRegistry, toleratedOvergrants } from '#adapters/deploy-firebase/lib/registry.mjs';
import { checkFormatted } from '#adapters/deploy-firebase/lib/registry-format.mjs';
import { checkRuntimeSa, codeConstsOf } from '#adapters/deploy-firebase/lib/runtime-sa.mjs';
import { inventory } from '#adapters/deploy-firebase/lib/runtime-sa-inventory.mjs';
import { checkFrozenIsolation, checkSnapshotIntegrity, presentFiles, readManifest } from '#adapters/deploy-firebase/lib/frozen.mjs';
import { indexCore, transitiveFiles } from '#adapters/deploy-firebase/lib/graph.mjs';
import { secretsUsedByFunction } from '#adapters/deploy-firebase/lib/secrets-used.mjs';

const posix = (p) => p.split(sep).join('/');
export const FROZEN_OFF = 'frozen-copy isolation: off (adapterOptions.deploy-firebase.frozen is not set)';

/** What the closure of each function reaches (the files of the `code` fingerprint: the exporting file transitively + the `index.ts` core), relative to the root. */
export function functionClosures(root, scans) {
  const closures = new Map();
  for (const s of scans) {
    const core = indexCore(s.src, s.forward).files;
    for (const [name, file] of s.exports) closures.set(name, [...new Set([...transitiveFiles(file, s.forward), ...core])].map((f) => posix(relative(root, f))));
  }
  return closures;
}

/** WEB-103: isolation of the frozen functions + the integrity of the copy; `[]` when the project has no snapshot. */
export function frozenErrors({ root, cfg, scans, reg }) {
  if (!cfg) return [];
  const frozen = new Set(reg.functions.filter((f) => f.class === 'frozen').map((f) => f.name));
  return [
    ...checkFrozenIsolation({ frozen, closures: functionClosures(root, scans), frozenDir: cfg.dir }),
    ...checkSnapshotIntegrity({ manifest: readManifest(root, cfg), present: presentFiles(root, cfg), cfg }),
  ];
}

export async function main(argv = process.argv.slice(2), { out = console.log, err = console.error, warn = console.warn, env = process.env, cwd = process.cwd(), loadEndpointsFn = loadEndpoints } = {}) {
  const deep = argv.includes('--deep');
  if (argv.includes('--fix') || argv.includes('--self-test')) { err('registry-check: --fix and --self-test are not part of this port (see docs/rozhodnuti/T4g-hranicni.md)'); return 2; }
  const root = resolve(projectRoot(env, cwd));
  try {
    const config = loadProjectConfig(root);
    if (config.adapters.deploy !== 'firebase') { out(`registry-check: adapters.deploy is "${config.adapters.deploy}" - no function registry, nothing to check`); return 0; }
    const ctx = { root, config };
    const opts = resolveOptions(ctx);
    const reg = readData(ctx, 'functionsRegistry');
    if (!reg) { err('registry-check: files.functionsRegistry is not configured (fail closed)'); return 2; }
    const scans = loadCodebases(ctx);
    const owners = new Map();
    for (const s of scans) for (const name of s.exports.keys()) owners.set(name, [...(owners.get(name) ?? []), s.codebase]);
    const reachable = {};
    for (const s of scans) Object.assign(reachable, secretsUsedByFunction({ srcDir: s.src, exports: s.exports, forward: s.forward, extraFiles: [...indexCore(s.src, s.forward).files] }));
    const endpoints = deep ? Object.assign({}, ...scans.map((s) => loadEndpointsFn(s.dir))) : null;
    const errors = checkRegistry({
      reg, exportNames: [...owners.keys()], modules: new Set((reg.functions ?? []).map((f) => f.module).filter((m) => typeof m === 'string' && m && m !== 'legacy')),
      reachable, endpoints, pathExists: (p) => existsSync(join(projectRootOf(ctx), p)), codebases: scans.map((s) => s.codebase), owners, extraCodebases: opts.extraCodebases,
    });
    const regFile = dataPath(ctx, 'functionsRegistry');
    const fmt = checkFormatted('registry', readFileSync(regFile, 'utf8'));
    if (!fmt.ok) errors.push({ fn: config.files.functionsRegistry, msg: `[format] ${fmt.reason}` });
    errors.push(...frozenErrors({ root, cfg: opts.frozen, scans, reg }).map((e) => ({ fn: e.fn, msg: `[frozen] ${e.msg}` })));
    const saMap = readData(ctx, 'runtimeSa');
    if (saMap) {
      const constFiles = [...new Set(Object.values(saMap.accounts ?? {}).flatMap((a) => codeConstsOf(a).map((c) => c.file)))];
      const inv = inventory({ root, scans, reg, markers: constFiles });
      const constText = Object.fromEntries(constFiles.map((f) => [f, existsSync(join(root, f)) ? readFileSync(join(root, f), 'utf8') : null]));
      errors.push(...checkRuntimeSa({ map: saMap, registry: reg, projectId: opts.projectId, accountPrefix: opts.accountPrefix, inventory: inv, constText, endpoints }).map((e) => ({ fn: e.fn, msg: `[runtime-sa] ${e.msg}` })));
    }
    if (errors.length) {
      for (const e of errors) err(`  ❌ ${e.fn}: ${e.msg}`);
      err(`❌ registry-check${deep ? ' --deep' : ''}: ${errors.length} difference(s) (${config.files.functionsRegistry})`);
      return 1;
    }
    for (const w of toleratedOvergrants(reg)) warn(`  ⚠️ ${w.fn}: bound keys the code does not read (WEB-002, tolerated - ${w.why}): ${w.over.join(',')}`);
    out(`✅ registry-check${deep ? ' --deep' : ''}: ${reg.functions.length} functions = ${owners.size} exports (${scans.map((s) => `${s.codebase} ${s.exports.size}`).join(' + ')}) · ${opts.frozen ? `frozen only from the locked copy (${opts.frozen.dir})` : FROZEN_OFF}`);
    return 0;
  } catch (e) {
    err(`registry-check: ${String(e.message).split('\n')[0]}`);
    return 2;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().then((c) => { process.exitCode = c; }, (e) => { console.error(`❌ registry-check: ${e.message}`); process.exitCode = 2; });
