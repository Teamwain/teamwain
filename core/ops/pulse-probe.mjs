#!/usr/bin/env node
// Ported from <upstream> scripts/ops/pulse-probe.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md) — HLIDAC-TOKU-2A (#1542): the dead-man probe in SHADOW
// (<prefix>-pulse-probe.timer every 10 min, the user of the Dispatcher). It collects evidence WITHOUT touching other units: GitHub API (GET only, cap servers.pulse.maxApiCalls) + `systemctl show`
// (read only) + the Dispatcher ledger (read only), writes the new pulses into the log, evaluates the rhythms (pulse-rhythms.mjs) and stores the result in report.json + one line in the journal.
// 🔴 It sends nothing, starts nothing, writes nowhere but the state directory (StateDirectory= of the unit). Text from the API is data: only times, results and reasons composed by this code
// go into the log. The token = the read token of the Dispatcher; a missing one = no token (public repository).
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadProjectConfig, loadProjectFile, projectRoot } from '#core/config/index.mjs';
import { ledgerFile } from '#core/dispatch/ledger-path.mjs';
import { readLedger } from '#core/dispatch/dispatch-ledger.mjs';
import { loadDispatchConfig } from '#core/config/dispatch.mjs';
import { captainPulses, routinePulses, systemctlShow, systemdPulses, tapPulses, windowPulses } from './pulse-collect.mjs';
import { pulseSettings, pulseValues, systemdUnits } from './pulse-config.mjs';
import { RHYTHMS } from './pulse-rhythms.mjs';
import { appendPulse, evaluate, onlyNew, readPulse, summarize, summaryLine } from './pulse.mjs';
import { githubAddresses } from '#core/github/host.mjs';

/** GET only, a counter and a cap of calls per run; over the cap = an exception (the probe goes on without more data). */
export function apiClient({ token = null, repo, fetchImpl = fetch, maxCalls = 60, host }) {
  const { api } = githubAddresses(host);
  let calls = 0;
  const get = async (path) => {
    if (calls >= maxCalls) throw new Error(`cap of ${maxCalls} API calls`);
    calls += 1;
    const res = await fetchImpl(`${api}/repos/${repo}${path}`, {
      method: 'GET',
      headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'teamwain-pulse-probe', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`GET ${path.split('?')[0]} → HTTP ${res.status}`);
    return res.json();
  };
  return { get, calls: () => calls };
}

export function readToken(file) {
  try { const t = readFileSync(file, 'utf8').trim(); return /^[\w-]{20,255}$/.test(t) ? t : null; } catch { return null; }
}

const runsOf = async (api, wf, since) => (await api.get(`/actions/workflows/${wf}/runs?per_page=50&created=${encodeURIComponent(`>=${since}`)}`)).workflow_runs ?? [];

/** The files of the probe: only directly in the state directory (nothing else may be written). */
export function validatePaths(p) {
  const root = p.stateDir;
  const ok = (v) => typeof v === 'string' && v.startsWith(`${root}/`) && /^[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(v.slice(root.length + 1));
  if (!ok(p.paths?.events) || !ok(p.paths?.report)) throw new Error(`pulse: the files must lie directly in ${root}/`);
  return p;
}

/**
 * One run of the probe. Returns the report (written to paths.report). A collection error goes to `chyby` (only text of this code).
 * @param {{ pulse: object, settings: object, units: object, stateIssue?: number|null, ledger: object[], token?: string|null, now?: Date, fetchImpl?: Function, systemd?: Function }} o
 */
export async function probe({ pulse, settings, units, stateIssue = null, ledger, token = null, now = new Date(), fetchImpl = fetch, systemd = systemctlShow }) {
  validatePaths(pulse);
  const api = apiClient({ token, repo: settings.repo, fetchImpl, maxCalls: pulse.maxApiCalls });
  const since = new Date(now.getTime() - 26 * 3_600_000).toISOString().slice(0, 10);
  const fresh = [];
  const chyby = [];
  const ctx = { readyPrs: null, timezone: settings.timezone };
  const step = async (name, fn) => { try { fresh.push(...((await fn()) ?? [])); } catch (err) { chyby.push(`${name}: ${String(err.message).replace(/[^\w ./:→-]/g, '').slice(0, 80)}`); } };
  let windowRuns = [];
  await step('window', async () => { windowRuns = await runsOf(api, settings.workflows.window, since); return windowPulses(windowRuns, now, settings); });
  await step('captain', async () => captainPulses(await runsOf(api, settings.workflows.captain, since), windowRuns, now, settings));
  await step('tap', async () => tapPulses(api, await runsOf(api, settings.workflows.tap, since), now));
  await step('ready', async () => { ctx.readyPrs = (await api.get(`/issues?state=open&labels=${encodeURIComponent(settings.readyLabel)}&per_page=100`)).filter((i) => i.pull_request).length; });
  await step('state', async () => {
    if (!stateIssue) return [];
    const i = await api.get(`/issues/${Number(stateIssue)}`);
    return [{ ts: i.updated_at, automat: 'stav-1210', vysledek: 'ok' }];
  });
  await step('routines', async () => routinePulses(ledger, now));
  await step('systemd', async () => systemdPulses(now, units, systemd));

  const existing = readPulse(pulse.paths.events);
  const added = onlyNew(existing, fresh);
  appendPulse(pulse.paths.events, added, { now, retentionDays: pulse.retentionDays });
  const results = evaluate(RHYTHMS, readPulse(pulse.paths.events, now.getTime() - pulse.retentionDays * 86_400_000), now, ctx);
  const sum = summarize(results);
  const report = { ts: now.toISOString(), shadow: true, apiCalls: api.calls(), noveZaznamy: added.length, readyPrs: ctx.readyPrs, ...sum, line: summaryLine(sum), automaty: results, chyby };
  mkdirSync(dirname(pulse.paths.report), { recursive: true });
  writeFileSync(`${pulse.paths.report}.tmp`, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o640 });
  renameSync(`${pulse.paths.report}.tmp`, pulse.paths.report);
  return report;
}

export async function main(log = console) {
  try {
    const root = projectRoot();
    const config = loadProjectConfig(root);
    const pulse = pulseValues(config);
    if (!pulse) { log.error('pulse: servers.pulse is not set in teamwain.config.json'); return 2; }
    if (pulse.enabled === false) { log.log('pulse: switched off (servers.pulse.enabled)'); return 0; }
    const train = loadProjectFile('releaseTrain', root);
    let stateIssue = null;
    try { stateIssue = loadDispatchConfig(root).stateIssue?.number ?? null; } catch { /* no dispatch data = no state issue */ }
    const r = await probe({ pulse, settings: pulseSettings(config, train), units: systemdUnits(config, pulse), stateIssue, ledger: readLedger(ledgerFile(config, root)), token: readToken(pulse.githubTokenFile) });
    log.log(`pulse: ${r.line} · API ${r.apiCalls}, new ${r.noveZaznamy}${r.chyby.length ? ` · collection errors: ${r.chyby.join('; ')}` : ''}`);
    return 0;
  } catch (err) { log.error(`pulse: ❌ ${err.message}`); return 1; }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await main();
