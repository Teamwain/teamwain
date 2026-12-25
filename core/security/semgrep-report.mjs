// Ported from <upstream> scripts/security/semgrep-run.mjs (the evaluation after the scan) @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// core/security/semgrep-report.mjs - baseline / accepted-warnings evaluation and the verdict of a finished scan (logic 1:1, `process.exit` → returned exit code).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ruleIds } from './semgrep-paths.mjs';
import * as core from './semgrep-core.mjs';

/** @returns {number} exit code (0 = clean, 1 = red, 2 = tool error) */
export function report({ root, cfg, data, json, findings, gctx, strict, today, version, ms, io: { out, err, warn } }) {
  const { configDir } = data;
  const baseline = JSON.parse(readFileSync(join(cfg.dir, configDir, 'baseline.json'), 'utf8'));
  const ev = core.evaluateBaseline(baseline, today);
  if (ev.problems.length > 0) { err(`🔴 semgrep-run: baseline je vadná — ${ev.problems.slice(0, 5).join('; ')}`); return 2; }
  const { fresh, stale } = core.diffBaseline(findings, baseline);
  const perRule = {};
  for (const b of baseline) perRule[b.rule] = (perRule[b.rule] ?? 0) + 1;
  out(`semgrep-run: Semgrep ${version}, ${ruleIds(cfg.dir, configDir).length} pravidel, ${json.paths.scanned.length} souborů, ${findings.length} nálezů (v baseline ${baseline.length}: ${Object.entries(perRule).map(([k, v]) => `${k}=${v}`).join(', ') || '—'}), ${(ms / 1000).toFixed(1)} s`);

  let red = 0;
  const say = strict ? err : warn;
  const mark = strict ? '🔴' : '⚠️ ';
  const acceptedFile = join(cfg.dir, configDir, 'accepted-warnings.json');
  const accepted = existsSync(acceptedFile) ? JSON.parse(readFileSync(acceptedFile, 'utf8')) : [];
  const av = core.acceptedWarningProblems(accepted, today);
  if (av.problems.length > 0) { err(`🔴 semgrep-run: accepted-warnings.json je vadný — ${av.problems.slice(0, 5).join('; ')}`); return 2; }
  const allWarnings = core.semgrepWarnings(json);
  const onChanged = core.warningsOnChangedFiles(allWarnings, gctx.changedFiles);
  if (onChanged.length > 0) {
    err(`🔴 Semgrep neumí přečíst soubor, který tento PR mění (i při schválené výjimce) — uprav zápis, ať jde naparsovat:\n    ${onChanged.slice(0, 10).map((w) => w.text).join('\n    ')}`);
    red += onChanged.length;
  }
  const { open, unused } = core.splitWarnings(allWarnings, accepted.filter((a) => !av.expired.includes(a)));
  if (open.length > 0) {
    say(`${mark} Semgrep hlásí ${open.length} neschválených varování (soubor zůstal neskenovaný nebo jen částečně; schválené výjimky: ${configDir}/accepted-warnings.json):\n    ${open.slice(0, 10).map((w) => w.text).join('\n    ')}`);
    if (strict) red += open.length;
  }
  for (const a of av.expired) { say(`${mark} accepted-warnings: výjimka vypršela ${a.expires} (${a.owner}): ${a.type} ${a.path}`); if (strict) red += 1; }
  for (const a of unused) warn(`⚠️  smaž z accepted-warnings (varování zmizelo): ${a.type} ${a.path}`);
  for (const e of ev.expired) { say(`${mark} baseline: záznam vypršel ${e.expires} (${e.owner}): ${e.rule} ${e.file}:${e.line} — oprav kód, nebo prodlouž s novým důvodem`); if (strict) red += 1; }
  const suspicious = core.staleStillPresent(stale, (f) => { try { return readFileSync(join(root, f), 'utf8').split('\n'); } catch { return null; } });
  for (const s of stale) {
    const sus = suspicious.includes(s);
    (sus && strict ? err : warn)(`${sus && strict ? '🔴' : '⚠️ '} ${sus ? 'nález zmizel, ale řádek v souboru POŘÁD je (Semgrep ho přestal hlásit)' : 'smaž z baseline (nález zmizel)'}: ${s.rule} ${s.file}:${s.line}`);
    if (sus && strict) red += 1;
  }
  const help = existsSync(join(cfg.dir, configDir, 'README.md')) ? `${configDir}/README.md` : `${configDir}/baseline.json: rule, file, fingerprint, owner, reason, added, expires`;
  for (const f of fresh) err(`🔴 NOVÝ nález ${f.rule} ${f.file}:${f.line} — oprav kód; do baseline jen s důvodem (${help})`);
  if (fresh.length > 0 || red > 0) return 1;
  out('✅ semgrep-run: žádný nový nález mimo baseline');
  return 0;
}
