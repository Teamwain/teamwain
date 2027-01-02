// Ported from <upstream> scripts/security/endpoint-probe.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// core/security/endpoint-probe.mjs - SEC-PROBE-1: after a deploy it calls the protected endpoints WITHOUT a login; a protected endpoint must refuse.
//
//   node core/security/bin/endpoint-probe.mjs [--dry-run] [--json] [--scan-file=<scan.json>] [--markdown=<file>] [--notify] [--run-url=<url>] [--root=<dir>]
// Exit: 0 = nothing red (yellow only warns), 1 = red (an endpoint let an anonymous caller in), 2 = tool error or the probe went blind (see blindness).
//
// Safety of the probe (SEC-PROBE-1): the body is only `{}` / `{"data":{}}`, never Authorization, at most CONCURRENCY requests at a time, starts >= 300 ms apart,
// timeout 10 s (retry 25 s), no redirect is followed (`redirect: 'manual'`). The URL list comes from the deploy adapter (`probeTargets`: its hosts only).
// The response is never printed (only the status and the callable error code) - the body may contain data. No real call happens in tests (injected fetch).

import { projectRoot, loadProjectConfig, trustedDataRoot } from '#core/config/index.mjs';
import { loadAdaptersQuiet } from './adapters-quiet.mjs';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildPlan } from './endpoint-probe-plan.mjs';
import { runPlan } from './endpoint-probe-run.mjs';
import { blindMessage, probeMessage, progressLine, summarize, toMarkdown, verdict, loadScan, exitAfterFlush } from './endpoint-probe-report.mjs';

export * from './endpoint-probe-limits.mjs';
export * from './endpoint-probe-plan.mjs';
export * from './endpoint-probe-run.mjs';
export * from './endpoint-probe-report.mjs';

const opt = (args, n) => args.find((a) => a.startsWith(`${n}=`))?.slice(n.length + 1);

/** CLI body; returns the exit code. `deps` are injectable for tests (adapters, scan loader, fetch, notify). */
export async function main(args = process.argv.slice(2), deps = {}) {
  const { out = console.log, err = console.error, env = process.env, cwd = process.cwd(), fetchImpl = fetch, scanLoader = loadScan } = deps;
  const flag = (n) => args.includes(n);
  // T12a4: the probe plan (config, adapter, registry, probe targets) comes from the trusted copy in the gate (TEAMWAIN_TRUSTED_ROOT): it probes what the
  // trusted branch deploys, a PR cannot widen its own plan. Locally = the project itself.
  const root = trustedDataRoot(env, opt(args, '--root') ? resolve(opt(args, '--root')) : projectRoot(env, cwd));
  let plan;
  let notifier = null;
  try {
    const config = loadProjectConfig(root);
    const adapters = deps.adapters ?? await loadAdaptersQuiet(config);
    notifier = adapters.notify;
    const targets = await adapters.deploy.probeTargets({ root, config });
    const scan = scanLoader(opt(args, '--scan-file'), undefined, { root });
    // Port fix (review PR #77): only the deploy ADAPTER decides that there is nothing to probe; a scan file claiming `applicable:false`
    // for a project with a real deploy adapter would silence the probe (upstream: an empty scan = blind, exit 2).
    if (targets.applicable === false) { out('✅ endpoint-probe: the deploy adapter has no HTTP endpoints to probe'); return 0; }
    if (scan.applicable === false) throw new Error('scan file says applicable:false but the deploy adapter has HTTP endpoints — the probe would be blind');
    plan = buildPlan({ scan, targets });
  } catch (e) {
    err(`❌ endpoint-probe: ${e.message}`);
    if (flag('--notify') && notifier) await notifier.send({ level: 'error', text: blindMessage(opt(args, '--run-url')), links: [] });
    return 2;
  }
  const dry = flag('--dry-run');
  let results = dry
    ? plan.map((p) => (p.mode === 'skip' ? { name: p.name, mode: 'skip', level: 'skip', why: p.reason } : { name: p.name, mode: p.mode, level: 'plan', why: `${p.mode === 'get' ? 'GET' : 'POST'} ${p.url} → ${p.expect}` }))
    : null;
  let abort = null;
  let retry = null;
  if (!dry) {
    const run = await runPlan(plan, { fetchImpl, onResult: (r) => { if (r.level !== 'skip') err(progressLine(r)); } });
    results = run.results;
    abort = run.abort;
    retry = run.retry;
  }
  if (flag('--json')) out(JSON.stringify(dry ? { dryRun: true, plan: results } : { summary: summarize(results), results }, null, 2));
  else if (dry) {
    for (const r of results) out(`${r.level === 'skip' ? '⏭️ ' : '🎯'} ${r.name} (${r.mode}) — ${r.why}`);
    out(`\ndry-run: ke zkoušce ${results.filter((r) => r.level === 'plan').length}, přeskočeno ${results.filter((r) => r.level === 'skip').length} (síť se nepoužila)`);
  } else out(toMarkdown(results, retry));
  if (dry) return 0;
  const md = opt(args, '--markdown');
  if (md) writeFileSync(md, toMarkdown(results, retry));
  const { code, blind } = verdict({ results, abort });
  if (flag('--notify') && notifier) {
    const text = blind ? blindMessage(opt(args, '--run-url')) : probeMessage(results, opt(args, '--run-url'));
    if (text) await notifier.send({ level: blind ? 'warn' : 'error', text, links: [] });
  }
  if (blind) err(`❌ endpoint-probe: zkouška oslepla — ${blind}`);
  return code;
}

export { exitAfterFlush };
