// Ported from <upstream> scripts/security/lib/semgrep-proc.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// core/security/semgrep-proc.mjs - subprocesses of Semgrep (environment, timeouts, temp dirs). Shared by semgrep-install.mjs and semgrep.mjs.

import { spawnSync } from 'node:child_process';
import { accessSync, constants, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanGateEnv } from '#core/checks/lib/clean-gate-env.mjs';

export const TIMEOUTS = { venv: 120_000, pip: 600_000, scan: 600_000, test: 180_000, version: 30_000 };
export const PIP_INDEX = 'https://pypi.org/simple';

const cleanups = [];
process.on('exit', () => { for (const f of cleanups) { try { f(); } catch { /* best effort */ } } });
/** Dočasná složka (0700 přes mkdtemp), která se na konci procesu smaže. */
export function tempDir(prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
let homeFallback = null;
export const bin = process.platform === 'win32' ? 'Scripts' : 'bin';
export const exe = (n) => (process.platform === 'win32' ? `${n}.exe` : n);

// ── Prostředí a podprocesy ────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Semgrep (OCaml jádro) spadne hned při startu, ukazuje-li proměnná s certifikáty (SSL_CERT_FILE, NIX_SSL_CERT_FILE, …) na soubor, který proces nesmí číst
 * (cloud: /root/.ccr/ca-bundle.crt, brána pouští testy nástrojů pod uid 65534), a zapisuje do ~/.semgrep (pod uid bez domova by padl na PermissionError).
 */
export function semgrepEnv(env = process.env) {
  const out = { ...cleanGateEnv(env), SEMGREP_SEND_METRICS: 'off', SEMGREP_ENABLE_VERSION_CHECK: '0' };
  for (const [k, v] of Object.entries(out)) {
    if (!/(CERT|CA_?BUNDLE|CAINFO|CA_CERTS|ROOTS_FILE)/i.test(k) || typeof v !== 'string' || !v.startsWith('/')) continue;
    try { accessSync(v, constants.R_OK); } catch { delete out[k]; }
  }
  try { accessSync(out.HOME ?? '', constants.W_OK | constants.X_OK); } catch {
    homeFallback ??= tempDir('semgrep-home-');
    out.HOME = homeFallback;
  }
  return out;
}

/** Každý podproces má TIMEOUT (Semgrep ani pip nesmí brzdit bránu donekonečna). */
export const run = (cmd, args, timeout, opts = {}) => spawnSync(cmd, args, { encoding: 'utf8', env: semgrepEnv(), maxBuffer: 256 * 1024 * 1024, timeout, killSignal: 'SIGKILL', ...opts });
export const isTimeout = (r) => r.error?.code === 'ETIMEDOUT' || r.signal === 'SIGKILL';

