#!/usr/bin/env node
// Thin CLI of the HTTP smoke: node adapters/deploy-firebase/bin/smoke.mjs --config teamwain.config.json [--only a,b] [--dry-run]
//   [--http-only] [--no-http] [--allow-unchecked]. All logic is in lib/smoke.mjs; this file only reads the config and injects fetch.
import { readFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { parseProjectConfig } from '#core/config/index.mjs';
import adapter from '../index.mjs';
import { runSmoke } from '../lib/smoke.mjs';
import { optValue } from '../lib/smoke-args.mjs';
import { loadCriticalExemptions } from '../lib/http-checks.mjs';

/** `argv` -> flags; `--only` is a comma list. */
export function parseArgs(argv) {
  // Strict values (upstream POUCENI #1256): `--only --no-http` is an error, not a list of one flag.
  const opt = (n) => optValue(argv, n);
  const only = opt('--only');
  return {
    config: opt('--config') ?? 'teamwain.config.json',
    flags: { only: only ? only.split(',').map((s) => s.trim()).filter(Boolean) : null, dryRun: argv.includes('--dry-run'), noHttp: argv.includes('--no-http'),
      httpOnly: argv.includes('--http-only'), allowUnchecked: argv.includes('--allow-unchecked'), allowNoncritical: argv.includes('--allow-unchecked-noncritical') },
  };
}

/** Run with injected pieces (tests): returns the exit code, writes through `stdout` / `stderr`. */
export async function main(argv, { fetchImpl = fetch, stdout = console.log, stderr = console.error } = {}) {
  let parsed;
  try { parsed = parseArgs(argv); } catch (e) { stderr(`smoke: ${e.message}`); return 2; }
  const { config, flags } = parsed;
  const file = resolve(config);
  // Review of PR #41: the config goes through the schema like everywhere else; without files.publicEndpoints there is nothing to check.
  let ctx;
  try { ctx = { root: dirname(file), config: parseProjectConfig(JSON.parse(readFileSync(file, 'utf8'))) }; } catch (e) { stderr(`smoke: ${e.message.split('\n')[0]}`); return 2; }
  if (!ctx.config.files?.publicEndpoints) { stderr('smoke: files.publicEndpoints is not configured - no HTTP check to run (fail closed)'); return 1; }
  const units = flags.only ? flags.only.map((name) => ({ name })) : await adapter.inventory(ctx);
  const checks = await adapter.httpChecks({ units, ctx });
  // As upstream: without --only the run covers the checks of all exported functions and `unchecked` is only meaningful for a named list.
  if (!flags.only) checks.unchecked = [];
  // #993: critical names from the registry (unreadable = null = everything counts as critical) + exemptions from the endpoints file.
  let criticalNames = null; let exempt = {};
  try {
    const regFile = ctx.config.files.functionsRegistry && resolve(ctx.root, ctx.config.files.functionsRegistry);
    if (regFile && existsSync(regFile)) criticalNames = new Set((JSON.parse(readFileSync(regFile, 'utf8')).functions ?? []).filter((f) => f.class === 'critical').map((f) => f.name));
    exempt = loadCriticalExemptions(JSON.parse(readFileSync(resolve(ctx.root, ctx.config.files.publicEndpoints), 'utf8')));
  } catch (e) { stderr(`smoke: ${e.message.split('\n')[0]}`); return 2; }
  const r = await runSmoke({ checks, flags, fetchImpl, criticalNames, exempt });
  r.out.forEach((l) => stdout(l)); r.err.forEach((l) => stderr(l));
  return r.code;
}

if (import.meta.url === `file://${process.argv[1]}`) process.exitCode = await main(process.argv.slice(2));
