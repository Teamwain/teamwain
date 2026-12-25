// Ported from <upstream> scripts/release/lib/config.mjs @ a323f90beacd3515ab2185e7d936e8ce78f4dec2 (UPSTREAM.md)
// (only parseArgs and setOutputs; loadConfig/ROOT are replaced by core/config)
import { appendFileSync } from 'node:fs';

/** Command line arguments: `--name value` and `--flag`. */
export function parseArgs(argv) {
  const opt = (n, d = null) => { const i = argv.indexOf(n); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : d; };
  return { opt, flag: (n) => argv.includes(n) };
}

/** One-line outputs for GITHUB_OUTPUT (no line breaks in values). */
export function setOutputs(obj) {
  const text = Object.entries(obj).map(([k, v]) => `${k}=${String(v ?? '').replace(/[\r\n]+/g, ' ')}`).join('\n');
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${text}\n`);
}
