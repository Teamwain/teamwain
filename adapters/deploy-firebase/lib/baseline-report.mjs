// Ported from <upstream> scripts/deploy/fingerprint-baseline.mjs @ 9e9928a761237dd9cd9611c59687ae68c0bf097c (UPSTREAM.md)
// Text and JSON output of the baseline comparison (pure: returns lines, the bin prints them).
import { STATE, hubFiles } from './baseline.mjs';
import { STATUS } from './plan.mjs';

const pad = (s, n) => String(s).padEnd(n);

/** Machine output of `--json`. */
export function reportJson(r, { symbolAware, applied }) {
  return `${JSON.stringify({ headCommit: r.headCommit, mode: symbolAware ? 'symbol-aware' : 'fp1', summary: r.summary, rows: r.rows, groups: r.groups, hubFiles: hubFiles(r.rows),
    ...(symbolAware ? { symbolDiffs: r.symbolDiffs, hubSymbols: r.hubSymbols } : {}), baselineOnly: r.baselineOnly, applied }, null, 2)}\n`;
}

/** Human output: table function | state | reason, summary, hubs, groups. `logName` = the configured log file (for the hints). */
export function reportLines(r, { symbolAware, apply, applied, logName }) {
  const out = [];
  const { summary, plan } = r;
  out.push(`Comparison of the stored fingerprints with HEAD ${r.headCommit.slice(0, 8)} (${apply ? 'APPLY' : 'dry-run'}; nothing is read from GCP)\n`);
  out.push(`${pad('function', 34)} ${pad('codebase', 9)} ${pad('class', 9)} ${pad('state', 13)} reason`);
  for (const x of r.rows) out.push(`${pad(x.name, 34)} ${pad(x.codebase, 9)} ${pad(x.class, 9)} ${pad(x.state, 13)} ${x.reason}`);
  out.push(`\nSummary: baseline-safe ${summary[STATE.safe]}${symbolAware ? ` - baseline-safe-symbol ${summary[STATE.safeSymbol]}` : ''} - needs-deploy ${summary[STATE.needs]} - unknown ${summary[STATE.unknown]}`
    + ` (the plan reports CHANGED ${plan.summary[STATUS.changed] ?? 0}, NEW ${plan.summary[STATUS.new] ?? 0}, MOVED ${plan.summary[STATUS.moved] ?? 0}, UNCHANGED ${plan.summary[STATUS.same] ?? 0})`);
  if (r.baselineOnly.length) out.push(`In the records, no longer in the code (${r.baselineOnly.length}): ${r.baselineOnly.join(', ')}`);
  if (symbolAware) {
    out.push(`\nSTEP 1 - changed symbols in the ${r.HUB_TOP} most common shared files (recording commit -> HEAD):`);
    const grouped = new Map();
    for (const d of r.symbolDiffs) {
      const bits = [d.isNew ? 'new file' : null, d.runtime.length ? `runtime symbols: ${d.runtime.join(', ')}` : null, d.types.length ? `types: ${d.types.join(', ')}` : null,
        d.effects && !d.isNew ? 'code run at file load' : null, d.loads && !d.isNew ? 'modules loaded' : null,
        d.imports.length ? `imports: ${d.imports.join(', ')}` : null, d.exports.length ? `exports: ${d.exports.join(', ')}` : null].filter(Boolean);
      const k = `${d.file}\u0000${bits.length ? bits.join(' | ') : 'comments/formatting only'}`;
      const g = grouped.get(k) ?? { anchors: 0, functions: 0 };
      g.anchors += 1; g.functions += d.functions;
      grouped.set(k, g);
    }
    for (const [k, g] of grouped) { const [file, what] = k.split('\u0000'); out.push(`  ${file} (${g.functions} functions, ${g.anchors} recording commits): ${what}`); }
    if (r.hubSymbols.length) {
      out.push('\nneeds-deploy by the changed symbol in use (a function may use several):');
      for (const [k, n] of r.hubSymbols) out.push(`  ${String(n).padStart(4)} x ${k}`);
    }
  }
  const hubs = hubFiles(r.rows);
  if (hubs.length) {
    out.push('\nneeds-deploy by the changed file in the closure (a function may have several files):');
    for (const [f, n] of hubs) out.push(`  ${String(n).padStart(4)} x ${f}`);
  }
  if (Object.keys(r.groups).length) {
    out.push('\nneeds-deploy by codebase/class:');
    for (const [k, names] of Object.entries(r.groups).sort()) out.push(`  ${k} (${names.length}): ${names.join(', ')}`);
  }
  if (applied) {
    if (applied.skipped.length) out.push(`\nSkipped by --exclude (${applied.skipped.length}, stay needs-deploy): ${applied.skipped.join(', ')}`);
    out.push(`\nWritten ${applied.count} fingerprints (${applied.files.join(', ') || '-'}) + ${logName}`);
    out.push('Next step (run it yourself, the tool does not): git add the fingerprint files and the log, then commit.');
  } else if (summary[STATE.safe] || summary[STATE.safeSymbol]) {
    out.push(`\n(dry-run) nothing written. To write: add --apply${symbolAware ? ' (with --symbol-aware)' : ''}`);
  }
  return out;
}
