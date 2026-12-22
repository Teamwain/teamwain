// Ported from <upstream> scripts/security/endpoint-auth-scan.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// core/security/endpoint-scan.mjs - SEC-GATE-1: every HTTP endpoint has a guard, or an entry in the data file `files.publicEndpoints`.
// The scan itself is the deploy adapter's (`endpointScan(ctx)`: it understands the sources of its platform); the core loads the adapter,
// prints the result and decides the exit code. `deploy-none` has nothing to scan: a clean result, no error.
//
//   node core/security/bin/endpoint-scan.mjs [--summary] [--json] [--root=<project dir>]
// Exit: 0 = green (yellow only warns), 1 = red, 2 = tool error (no config / data file, a source cannot be read) or the scan went blind.
// The scan fixes nothing.

import { resolve } from 'node:path';
import { projectRoot, loadProjectConfig, trustedDataRoot } from '#core/config/index.mjs';
import { loadAdaptersQuiet } from './adapters-quiet.mjs';

const opt = (args, n) => args.find((a) => a.startsWith(`${n}=`))?.slice(n.length + 1);

/** CLI body; returns the exit code. */
export async function main(args = process.argv.slice(2), { out = console.log, err = console.error, warn = console.warn, env = process.env, cwd = process.cwd(), adapters = null } = {}) {
  const flag = (n) => args.includes(n);
  const root = opt(args, '--root') ? resolve(opt(args, '--root')) : projectRoot(env, cwd);
  let res;
  try {
    // T12a4: config and the endpoint registry (files.publicEndpoints) come from the trusted copy in the gate; the PR tree is only scanned.
    const dataRoot = trustedDataRoot(env, root);
    const config = loadProjectConfig(dataRoot);
    const { deploy } = adapters ?? await loadAdaptersQuiet(config);
    res = await deploy.endpointScan({ root, config, ...(dataRoot !== root ? { dataRoot } : {}) });
  } catch (e) {
    err(`❌ endpoint-auth-scan: the scan cannot run — ${e.message}`);
    return 2;
  }
  if (res.applicable === false) { out(flag('--json') ? JSON.stringify({ applicable: false }) : '✅ endpoint-auth-scan: the deploy adapter has no HTTP endpoints to scan'); return 0; }
  // 🔴 Nula endpointů v celém repu je oslepnutí, ne čistý výsledek (záludnost 24).
  if (res.endpoints.length === 0) {
    err('❌ endpoint-auth-scan: nenalezen ANI JEDEN endpoint — sken oslepl (špatný root, změněný tvar kódu?)');
    return 2;
  }
  if (flag('--json')) {
    out(JSON.stringify({ stats: res.stats, byArea: res.byArea, red: res.red, yellow: res.yellow, endpoints: res.endpoints, registry: res.registry }, null, 2));
    return res.red.length > 0 ? 1 : 0;
  }
  const { stats } = res;
  const head = `endpointů ${stats.total} (souborů ${res.files}): chráněných ${stats.protected} · veřejných v registru ${stats.publicInRegistry} · z toho reviewed:false ${stats.reviewedFalse} (bez jakékoli ochrany „none“: ${stats.noneProtection})`;
  if (flag('--summary')) {
    out(head);
    const pad = (s, n) => String(s).padEnd(n);
    out(`\n${pad('oblast', 36)}${pad('celkem', 8)}${pad('chráněné', 10)}${pad('v registru', 12)}reviewed:false`);
    for (const [area, a] of Object.entries(res.byArea).sort()) out(`${pad(area, 36)}${pad(a.total, 8)}${pad(a.protected, 10)}${pad(a.registry, 12)}${a.reviewedFalse}`);
  }
  for (const y of res.yellow) warn(`⚠️  ${y}`);
  if (res.red.length > 0) {
    err(`\n❌ endpoint-auth-scan: ${res.red.length} nálezů`);
    for (const r of res.red) err(`  🔴 ${r}`);
    err('\nOprava: přidej do endpointu strážce (gate/requireAuth/…) PŘED první prací, nebo ho zapiš do datového souboru `files.publicEndpoints` → endpoints[]\n(name, file, reason, protection, reviewed: false, probe) — viz docs/rozhodnuti/T2d1-bezpecnost.md.');
    return 1;
  }
  if (!flag('--summary')) out(`✅ endpoint-auth-scan: ${head}`);
  return 0;
}
