#!/usr/bin/env node
// Ported from <upstream> scripts/deploy/filter-debug-log.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// Safe print of errors from firebase-debug.log for a workflow: only API-error lines (allowlist), redacted and truncated (lib/redact.mjs).
//   node adapters/deploy-firebase/bin/filter-debug-log.mjs [firebase-debug.log]
// The whole log is NEVER printed or uploaded as an artifact. Exit is always 0 (it is a diagnostic on failure).
import { existsSync, readFileSync } from 'node:fs';
import { errorLinesFromLog } from '../lib/redact.mjs';

/** Run with injected output (tests): returns the exit code (always 0). */
export function main(argv, { stdout = console.log } = {}) {
  const file = argv[0] ?? 'firebase-debug.log';
  if (!existsSync(file)) { stdout(`${file} does not exist.`); return 0; }
  const lines = errorLinesFromLog(readFileSync(file, 'utf8'));
  stdout(lines.length ? lines.join('\n') : `(no API-error line in ${file})`);
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}`) process.exitCode = main(process.argv.slice(2));
