// Ported from <upstream> scripts/deploy/fingerprint-baseline.mjs @ 9e9928a761237dd9cd9611c59687ae68c0bf097c (UPSTREAM.md)
// `--apply`: writes the fingerprints of the functions proven unchanged (baseline-safe) into the stored files and the log. Writes only the
// files named in the config (`files.fingerprintsDir`, `files.fingerprintLog`), always inside the project root (a symlink out is an error).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { STATE, selectApplicable } from './baseline.mjs';
import { fingerprintPath, readBaseline } from './baseline-compare.mjs';
import { dataPath, projectRootOf, realInside } from './options.mjs';

/** Absolute path of the baseline log (`files.fingerprintLog`), checked to stay inside the project. */
export function logPathOf(ctx) {
  const abs = dataPath(ctx, 'fingerprintLog');
  if (!abs) throw new Error('files.fingerprintLog is not configured - nowhere to log the applied fingerprints (fail closed)');
  return abs;
}

/** Checked write target: inside the project root, also after resolving symlinks of the parent directory. */
export function safeTarget(ctx, abs) {
  const root = projectRootOf(ctx);
  let dir = dirname(abs);
  // Verifier of PR #44: a missing component that is a (dangling) symlink is refused, not walked past.
  while (!existsSync(dir) && dir !== dirname(dir)) { realInside(root, dir, 'fingerprint file directory'); dir = dirname(dir); }
  realInside(root, dir, 'fingerprint file directory');
  realInside(root, abs, 'fingerprint file');
  return abs;
}

/**
 * @returns `{ count, files, skipped }`; throws (exit code 2) on an unknown `--exclude` name or when a stored fingerprint changed meanwhile - nothing more is written then
 */
export function applyBaseline({ ctx, result, flags = {}, now = () => new Date().toISOString() }) {
  const fail = (m) => Object.assign(new Error(m), { exitCode: 2 });
  const { rows, anchors, head, headCommit } = result;
  const sel = selectApplicable(rows, { symbolAware: Boolean(flags.symbolAware), exclude: flags.exclude ?? [] });
  if (sel.unknown.length) throw fail(`--exclude: not a function of the comparison (typo?): ${sel.unknown.join(', ')} - nothing written`);
  const logFile = safeTarget(ctx, logPathOf(ctx));
  const byCb = {};
  for (const r of sel.apply) (byCb[r.codebase] ??= []).push(r);
  const writes = []; const entries = [];
  for (const [cb, list] of Object.entries(byCb)) {
    const file = safeTarget(ctx, fingerprintPath(ctx, cb));
    const data = readBaseline(file);
    if (!data) throw fail(`${file}: the stored fingerprint file does not exist - nothing written`);
    for (const r of list) {
      // Safeguard: only the fingerprint the analysis started from is overwritten.
      if (data.functions[r.name] !== anchors[r.name].hash) throw fail(`${r.name}: the stored fingerprint changed meanwhile - nothing written`);
      entries.push({ function: r.name, codebase: cb, from: data.functions[r.name], to: head[r.name], anchorCommit: r.anchor, basis: r.state === STATE.safeSymbol ? 'symbol' : 'deps', reason: r.reason });
      data.functions[r.name] = head[r.name];
    }
    data.functions = Object.fromEntries(Object.keys(data.functions).sort().map((n) => [n, data.functions[n]]));
    writes.push([file, data]);
  }
  for (const [file, data] of writes) { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`, 'utf8'); }
  if (entries.length) {
    const prev = existsSync(logFile) ? JSON.parse(readFileSync(logFile, 'utf8')) : [];
    prev.push({ appliedAt: now(), headCommit, count: entries.length, ...(sel.skipped.length ? { excluded: sel.skipped.map((r) => r.name) } : {}), entries });
    mkdirSync(dirname(logFile), { recursive: true });
    writeFileSync(logFile, `${JSON.stringify(prev, null, 2)}\n`, 'utf8');
  }
  return { count: entries.length, files: Object.keys(byCb), skipped: sel.skipped.map((r) => r.name) };
}
