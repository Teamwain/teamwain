// Ported from <upstream> scripts/security/endpoint-probe.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// core/security/endpoint-probe-report.mjs - summaries, messages, the blindness rule, the verdict (exit code) and the flush-then-exit helper of the probe.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { EXIT_GRACE_MS, SCAN_TIMEOUT_MS, TG_MAX_ACTIONS } from './endpoint-probe-limits.mjs';

const SCAN_CLI = join(import.meta.dirname, 'bin', 'endpoint-scan.mjs');

/** Řádek souhrnu opakování (SEC-PROBE-3). */
export const retryLine = (retry) => `opakováno ${retry?.count ?? 0}, z toho prošlo ${retry?.passed ?? 0}`;

/** Průběžný řádek po každém endpointu: jméno a status/timeout, nikdy tělo odpovědi. */
export function progressLine(r) {
  const icon = { ok: '✅', red: '🔴', yellow: '🟡' }[r.level] ?? '•';
  return `${icon} ${r.name} — ${r.status ?? (r.timedOut ? 'timeout' : 'bez odpovědi')}`;
}

/**
 * POUCENI(#758): ukončení až po vyprázdnění stdout/stderr (holé process.exit() useklo velký výstup, viz POUCENI(#607) níže) a ZÁROVEŇ bez čekání na
 * otevřené sockety — dožívající handle držel node po souhrnu do zrušení jobu. Poslední záchrana: neviditelný časovač vynutí exit po `graceMs`.
 */
export function exitAfterFlush(code, { proc = process, stdout = process.stdout, stderr = process.stderr, graceMs = EXIT_GRACE_MS } = {}) {
  proc.exitCode = code;
  setTimeout(() => proc.exit(code), graceMs).unref();
  let pending = 2;
  const done = () => { if (--pending === 0) proc.exit(code); };
  stdout.write('', done);
  stderr.write('', done);
}

export const summarize = (results) => {
  const n = (l) => results.filter((r) => r.level === l).length;
  return { total: results.length, probed: results.length - n('skip'), ok: n('ok'), red: n('red'), yellow: n('yellow'), skipped: n('skip') };
};

/** Zkouška nesmí oslepnout potichu: nic neprošlo odmítnutím, nebo je žlutých nad 10 % zkoušených → důvod (exit 2), jinak null. */
export const BLIND_YELLOW_RATIO = 0.1;
export function blindness(results) {
  const s = summarize(results);
  if (s.probed === 0) return 'nebylo co zkoušet (prázdný plán)';
  if (s.ok === 0 && s.red === 0) return `žádný endpoint neodmítl (0 z ${s.probed})`;
  if (s.yellow / s.probed > BLIND_YELLOW_RATIO) return `žlutých ${s.yellow} z ${s.probed} (nad ${BLIND_YELLOW_RATIO * 100} %)`;
  return null;
}
// Důvod jde jen do `detail` (souhrn běhu); do kanálu verdikt a jedna akce (TG-1).
export const blindMessage = (runUrl) => ['🟡 Zkouška endpointů oslepla, nevíme, jestli pouštějí jen přihlášené → důvod je v souhrnu běhu, nechte to opravit', ...(runUrl ? [runUrl] : [])].join('\n');

/** Zpráva do notifikačního kanálu: verdikt nahoře, jedna akce na řádek, bez odkazu na endpointy (TG-1). Zelená = '' (ticho). */
export function probeMessage(results, runUrl) {
  const red = results.filter((r) => r.level === 'red');
  if (!red.length) return '';
  const lines = [`🔴 Zkouška endpointů — ${red.length} ${red.length === 1 ? 'endpoint pustil' : 'endpointy pustily'} volajícího bez přihlášení`];
  for (const r of red.slice(0, TG_MAX_ACTIONS)) lines.push(`🔴 endpoint ${r.name} → nechte ho opravit, nález je v issue SEC-PROBE`);
  if (red.length > TG_MAX_ACTIONS) lines.push(`🔴 a dalších ${red.length - TG_MAX_ACTIONS} (seznam v issue SEC-PROBE) → nechte je opravit`);
  if (runUrl) lines.push(runUrl);
  return lines.join('\n');
}

/** Markdown do souhrnu běhu a do issue — jen jména, status a kód chyby (žádné tělo odpovědi). */
export function toMarkdown(results, retry = null) {
  const s = summarize(results);
  const out = [`**Zkoušeno ${s.probed}** · ✅ ${s.ok} · 🔴 ${s.red} · 🟡 ${s.yellow} · přeskočeno ${s.skipped}`, ...(retry ? ['', retryLine(retry)] : []), ''];
  for (const [label, level] of [['🔴 Anonymní volající prošel', 'red'], ['🟡 Ke kontrole', 'yellow']]) {
    const rows = results.filter((r) => r.level === level);
    if (!rows.length) continue;
    out.push(`### ${label}`, '', ...rows.map((r) => `- \`${r.name}\` (${r.mode}) — ${r.why}`), '');
  }
  return out.join('\n');
}

/**
 * The scan result: from a file (`--scan-file`) or from the scan CLI in a child process with a time limit (SCAN_TIMEOUT_MS).
 * Exit 1 of the scan = it found red findings in the code, the JSON is complete anyway; 2 = the scan does not work.
 */
export function loadScan(scanFile, spawn = spawnSync, { root = process.cwd() } = {}) {
  if (scanFile) return JSON.parse(readFileSync(scanFile, 'utf8'));
  const r = spawn(process.execPath, [SCAN_CLI, '--json', `--root=${root}`], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, timeout: SCAN_TIMEOUT_MS });
  if (r.error?.code === 'ETIMEDOUT') throw new Error(`endpoint-auth-scan překročil ${SCAN_TIMEOUT_MS / 1000} s`);
  // exit 1 = sken našel červené nálezy v kódu, JSON je přesto kompletní; 2 = sken nefunguje.
  if (r.status !== 0 && r.status !== 1) throw new Error(`endpoint-auth-scan skončil s ${r.status}: ${(r.stderr || '').slice(0, 200)}`);
  return JSON.parse(r.stdout);
}

/** Exit běhu z výsledků PO opakování: 1 = červená, 2 = oslepla (abort nebo blindness), 0 = jinak. */
export function verdict({ results, abort }) {
  const red = summarize(results).red > 0;
  const blind = red ? null : abort?.message ?? blindness(results);
  return { code: red ? 1 : blind ? 2 : 0, blind };
}

