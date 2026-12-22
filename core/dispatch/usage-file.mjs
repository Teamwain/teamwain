// usage-file.mjs — reads the weekly usage percentage the server probe writes (templates/server/dispatcher/usage-probe.mjs) for the token watch.
// New in the port (upstream does this inline in dispatcher.mjs): the path comes from `tokenWatch.usageFile` of the project config, the reader is a pure-ish helper.
// The file is optional: missing / unreadable / not a finite number = null (the token watch then relies on the other measurements).
import { readFileSync, statSync } from 'node:fs';

/** @returns {{ ts: string, pct: number } | null} measurement for `assess({ filePct })`; ts = file mtime. Range checks are done by measurementsSince. */
export function readUsageFile(file, { fs = { readFileSync, statSync } } = {}) {
  if (typeof file !== 'string' || !file.startsWith('/')) return null;
  try {
    const text = fs.readFileSync(file, 'utf8').trim();
    const pct = Number(text);
    // AKCE-SHA-1 (#2221, upstream @ f10df66): only a plain decimal counts (`/^\d+(\.\d+)?$/`) - blank, garbage, `1e2`, `0x10`, `-5` are no measurement.
    // Port hardening: upstream `Number('')` was 0 before that fix; the regex covers an empty file (a probe that died mid-write) too.
    return /^\d+(\.\d+)?$/.test(text) && Number.isFinite(pct) ? { ts: fs.statSync(file).mtime.toISOString(), pct } : null;
  } catch { return null; }
}
