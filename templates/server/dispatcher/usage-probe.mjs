#!/usr/bin/env node
// Ported from <upstream> deploy/server/dispatcher/usage-probe.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md); port changes (T2l1b) are listed in docs/rozhodnuti/T2l1b-model-tokeny.md
// Server template: weekly subscription usage from `<cli> -p "/usage" --output-format json` → integer 0–100 in --out (the usage file the token watch reads, `tokenWatch.usageFile`).
// Runs as the user that has a logged-in CLI, from a timer. No shell, no external input; CLI output is never logged (it may contain account details) — only a one-line reason on stderr.
// Port change: the CLI command (`--cli`, default `claude`, a bare command name) and the output path (`--out`, absolute) are parameters; the parser and the write are 1:1.
import { execFile } from 'node:child_process';
import { writeFileSync, renameSync, chmodSync, rmSync } from 'node:fs';
import { dirname, basename, join, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';

const weekRe = /Current week \(all models\): (\d{1,3})% used/;

/** Weekly % (all models) from the raw JSON stdout of `claude -p "/usage" --output-format json`; null = unusable. */
export function parseWeekPct(stdout) {
  let j;
  try { j = JSON.parse(String(stdout)); } catch { return null; }
  if (!j || typeof j.result !== 'string') return null;
  // /usage must be local: any cost means the CLI sent a model turn instead → do not trust (and do not repeat).
  if (j.total_cost_usd !== undefined && !(Number(j.total_cost_usd) === 0)) return null;
  const m = j.result.match(weekRe);
  if (!m) return null;
  const pct = Number(m[1]);
  return Number.isInteger(pct) && pct >= 0 && pct <= 100 ? pct : null;
}

/** Atomic write (tmp in the same directory + rename), mode 0644 so the dispatcher (another user) can read it. */
export function writePct(out, pct) {
  const tmp = join(dirname(out), `.${basename(out)}.${process.pid}.tmp`);
  try {
    writeFileSync(tmp, `${pct}\n`, { mode: 0o644 });
    chmodSync(tmp, 0o644);
    renameSync(tmp, out);
  } catch (err) { rmSync(tmp, { force: true }); throw err; }
}

const CLI_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

function runCli(cli) {
  const home = process.env.HOME || '';
  const env = { ...process.env, PATH: [process.env.PATH || '/usr/local/bin:/usr/bin:/bin', home && `${home}/.local/bin`].filter(Boolean).join(':') };
  return new Promise((resolve, reject) => {
    execFile(cli, ['-p', '/usage', '--output-format', 'json'], { timeout: 60_000, env, maxBuffer: 1 << 20 }, (err, stdout) => {
      if (err) reject(new Error(err.killed ? 'timeout' : `exit ${err.code ?? '?'}`)); else resolve(stdout);
    });
  });
}

async function main(argv) {
  const arg = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : null; };
  const out = arg('--out');
  const cli = arg('--cli') ?? 'claude';
  if (!out || !isAbsolute(out)) throw new Error('missing --out <absolute path>');
  if (!CLI_RE.test(cli)) throw new Error('--cli must be a bare command name');
  const pct = parseWeekPct(await runCli(cli));
  if (pct === null) throw new Error('weekly usage not found in /usage output (or non-zero cost)');
  writePct(out, pct);
  console.log(`usage-probe: ✅ ${pct}%`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(`usage-probe: ❌ ${String(err?.message ?? err).split('\n')[0].slice(0, 120)}`);
    process.exit(1);
  });
}
