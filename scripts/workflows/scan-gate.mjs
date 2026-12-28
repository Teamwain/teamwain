#!/usr/bin/env node
// scripts/workflows/scan-gate.mjs - CI wrapper of the endpoint scan (review of T2d1, "for #11"): a project WITH a deploy adapter must never
// pass because the scan answered `applicable:false` (the same exit 0 as "clean", differing only in text). The scan itself stays 1:1.
//   node scripts/workflows/scan-gate.mjs [--root=<project dir>]
// Exit: the scan's own code, or 2 when the project deploys (adapters.deploy != none) and the scan found nothing applicable.
import { pathToFileURL } from 'node:url';
import { loadProjectConfig, projectRoot } from '#core/config/index.mjs';
import { main as scan } from '#core/security/endpoint-scan.mjs';

/** Pure decision: `{ ok, message }` for a scan result (parsed `--json` output) and the config. */
export function judge(config, result) {
  const deploys = config.adapters?.deploy !== 'none';
  if (result?.applicable === false && deploys) return { ok: false, message: `endpoint scan says applicable:false but adapters.deploy is "${config.adapters.deploy}" - the scan would be blind` };
  return { ok: true, message: result?.applicable === false ? 'nothing to scan (deploy adapter none)' : 'scan applicable' };
}

export async function main(args = process.argv.slice(2), { out = console.log, err = console.error, env = process.env, cwd = process.cwd(), scanMain = scan } = {}) {
  const rootArg = args.find((a) => a.startsWith('--root='));
  const root = rootArg ? rootArg.slice(7) : projectRoot(env, cwd);
  const lines = [];
  const code = await scanMain([...args.filter((a) => a !== '--json' && !a.startsWith('--summary')), '--json', `--root=${root}`], { out: (t) => lines.push(String(t)), err, env, cwd });
  if (code !== 0) { lines.forEach(out); return code; }
  let parsed = null;
  try { parsed = JSON.parse(lines.join('\n')); } catch { /* not JSON (older output) - nothing to judge, pass the scan's own verdict */ }
  const verdict = judge(loadProjectConfig(root), parsed);
  if (!verdict.ok) { err(`❌ scan-gate: ${verdict.message}`); return 2; }
  lines.forEach(out);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().then((c) => { process.exitCode = c; }, (e) => { console.error(`❌ scan-gate: ${e.message}`); process.exitCode = 2; });
