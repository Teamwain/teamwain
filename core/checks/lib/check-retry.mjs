// Ported from <upstream> scripts/lib/check-retry.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// scripts/lib/check-retry.mjs — DLUH-121 (#1179): brána jednou zopakuje JEN padlou kontrolu.
//
// PROČ: 12. 11. 2026 padla brána dávky dvakrát na náhodném testu nesouvisejícím s PR (geo-redirect-worker „fetch failed“,
// admin vitest agentManualSample) → půlení dávky (+40 min) a neprávem `ship-blocked`. Opakování je omezené: nejvýš jednou,
// jen kontrola, která padla, a jen s přepínačem `--retry-failed` (jen v `--full`; zapíná ho workflow z masteru).
// Nic se neskrývá: každé opakování je v logu i v souhrnu a padne-li i podruhé, je to selhání jako dřív.
import { appendFileSync } from 'node:fs';

// POUCENI(#1298): a security scan is deterministic — when it fails it is a finding, not flakiness; a second run would hide it and the `check:full` stamp would be written.
// One list, one place (the names are those of the project's security checks; a project with other names renames them here).
export const NO_RETRY_PREFIXES = ['endpoint-auth-scan', 'secret-scan', 'semgrep-run', 'deps-audit'];
// Exception: `deps-audit` (the run itself, not the self-test) may be repeated when there was no finding and only the audit did NOT RUN (registry network).
const DEPS_AUDIT_SKIPPED_ONLY_RE = /^❌ deps-audit: 0 nálezů high\/critical, [1-9]\d* složek bez výsledku/m;

/** Má se kontrola pustit znovu? `attempt` = kolikrát už byla zopakována; `max` 0 = opakování vypnuté; `out` = výstup posledního běhu. */
export function shouldRetry({ name = '', code, attempt, max, noDeps = false, out = '' }) {
  if (noDeps) return false; // chybějící node_modules se opakováním nespraví — hlásí se rovnou
  if (NO_RETRY_PREFIXES.some((p) => String(name).startsWith(p))) {
    if (!(name === 'deps-audit' && DEPS_AUDIT_SKIPPED_ONLY_RE.test(String(out ?? '')))) return false;
  }
  return code !== 0 && attempt < max;
}

/** Hlášení o nestabilní kontrole (padla, při opakování prošla). */
export const flakyLine = (name, ms1, ms2) =>
  `⚠️ NESTABILNÍ: ${name} padla, při opakování prošla (${(ms1 / 1000).toFixed(1)} s → ${(ms2 / 1000).toFixed(1)} s)`;

/**
 * Pustí kontrolu přes `exec()` (→ { code, out }) a při selhání ji podle shouldRetry zopakuje.
 * @returns { code, out, ms, flaky, firstOut, firstMs } — `flaky` = padla a při opakování prošla; `firstOut` je výstup prvního
 * (padlého) běhu, je-li opakováno; `out`/`code` jsou vždy z posledního běhu.
 */
export async function runWithRetry({ name, exec, max = 0, noDeps = false, now = Date.now }) {
  let attempt = 0;
  let t0 = now();
  let res = await exec();
  let ms = now() - t0;
  let first = null;
  while (shouldRetry({ name, code: res.code, attempt, max, noDeps, out: res.out })) {
    first = first ?? { out: res.out, ms };
    attempt++;
    t0 = now();
    res = await exec();
    ms = now() - t0;
  }
  const flaky = first !== null && res.code === 0;
  return { code: res.code, out: res.out, ms, flaky, firstOut: first?.out ?? null, firstMs: first?.ms ?? null, attempts: attempt };
}

/** Souhrn nestabilních kontrol (jména); prázdné pole = null. Do `$GITHUB_STEP_SUMMARY`, když běží v Actions. */
export function flakySummary(names) {
  return names.length ? `nestabilní: ${names.length} (${names.join(', ')})` : null;
}

export function writeStepSummary(names, env = process.env, append = appendFileSync) {
  const line = flakySummary(names);
  if (!line || !env.GITHUB_STEP_SUMMARY) return false;
  try { append(env.GITHUB_STEP_SUMMARY, `\n### ⚠️ NESTABILNÍ kontroly brány\n\n${line}\n\nPadly a při opakování prošly — Chat založí opravu testu.\n`); return true; } catch { return false; }
}
