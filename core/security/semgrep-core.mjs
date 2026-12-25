// Ported from <upstream> scripts/security/lib/semgrep-core.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// core/security/semgrep-core.mjs - pure functions of the Semgrep runner (logic 1:1; inner comments stay in the upstream language). Change: the config dir is a parameter (was `.semgrep/`).

import { createHash } from 'node:crypto';

/** Nejdelší platnost záznamu v baseline (dny) — stejná myšlenka jako `auditAllowlist` (MAX_AUDIT_ALLOW_DAYS). */
export const MAX_BASELINE_DAYS = 90;
export const MIN_REASON_LENGTH = 20;
/** Default config dir (`files.semgrep` → `configDir`). A change under it changes the rules, version, lockfile or baseline → the run is BINDING and reads the config from origin/<default branch>. */
export const DEFAULT_CONFIG_DIR = '.semgrep';

/** Otisk řádku: bílé znaky se sjednotí, takže přeformátování odsazení nic nerozbije. */
export function fingerprintLine(text) {
  return createHash('sha1').update(String(text).replace(/\s+/g, ' ').trim()).digest('hex').slice(0, 12);
}

/** JSON ze Semgrepu → [{ rule, file, line, fingerprint }]. Text řádku se čte ze souboru (Semgrep bez přihlášení `lines` nevrací). */
export function toFindings(semgrepJson, readLine) {
  return (semgrepJson?.results ?? []).map((r) => {
    const file = String(r.path).split('\\').join('/');
    const line = r.start?.line ?? 0;
    return { rule: String(r.check_id).split('.').pop(), file, line, fingerprint: fingerprintLine(readLine(file, line)) };
  });
}

const keyOf = (f) => `${f.rule}|${f.file}|${f.fingerprint}`;

/** Nové nálezy (červená) a zmizelé záznamy baseline (žlutá). Multiset: dva stejné řádky v souboru = dva záznamy. */
export function diffBaseline(findings, baseline) {
  const left = new Map();
  for (const b of baseline) left.set(keyOf(b), (left.get(keyOf(b)) ?? 0) + 1);
  const fresh = [];
  for (const f of findings) {
    const k = keyOf(f);
    if ((left.get(k) ?? 0) > 0) left.set(k, left.get(k) - 1);
    else fresh.push(f);
  }
  const stale = [];
  const seen = new Map(left);
  for (const b of baseline) {
    const k = keyOf(b);
    if ((seen.get(k) ?? 0) > 0) { seen.set(k, seen.get(k) - 1); stale.push(b); }
  }
  return { fresh, stale };
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const days = (a, b) => (Date.parse(b) - Date.parse(a)) / 86_400_000;

/** Problémy tvaru jednoho záznamu (rule, file, fingerprint, reason ≥ 20 znaků, owner, added, expires ≤ 90 dní po added). */
export function baselineEntryProblems(b, i = 0) {
  const p = [];
  for (const k of ['rule', 'file', 'fingerprint', 'owner']) if (typeof b?.[k] !== 'string' || b[k].trim() === '') p.push(`záznam ${i}: chybí ${k}`);
  if (typeof b?.reason !== 'string' || b.reason.trim().length < MIN_REASON_LENGTH) p.push(`záznam ${i}: důvod musí mít aspoň ${MIN_REASON_LENGTH} znaků`);
  if (!DATE.test(b?.added ?? '') || !DATE.test(b?.expires ?? '') || Number.isNaN(Date.parse(b?.added)) || Number.isNaN(Date.parse(b?.expires))) {
    p.push(`záznam ${i}: added/expires musí být YYYY-MM-DD`);
  } else if (days(b.added, b.expires) < 0 || days(b.added, b.expires) > MAX_BASELINE_DAYS) {
    p.push(`záznam ${i}: expires je nejvýš ${MAX_BASELINE_DAYS} dní po added`);
  }
  return p;
}

/** { problems: tvar celé baseline, expired: záznamy s expires před `today` }. */
export function evaluateBaseline(baseline, today) {
  if (!Array.isArray(baseline)) return { problems: ['baseline není pole'], expired: [] };
  return {
    problems: baseline.flatMap((b, i) => baselineEntryProblems(b, i)),
    expired: baseline.filter((b) => DATE.test(b?.expires ?? '') && b.expires < today),
  };
}

export const addDays = (date, n) => new Date(Date.parse(date) + n * 86_400_000).toISOString().slice(0, 10);

/**
 * Nová baseline z aktuálních nálezů: záznamy, které už existují, zůstanou beze změny (včetně důvodu a expirace);
 * nové dostanou `owner`, `reason`, `added = today`, `expires = today + 90`. Bez důvodu a vlastníka se nové záznamy nevytvoří.
 */
export function mergeBaseline(old, findings, { owner, reason, today }) {
  const left = new Map();
  for (const b of old) left.set(keyOf(b), [...(left.get(keyOf(b)) ?? []), b]);
  const out = [];
  const fresh = [];
  for (const f of findings) {
    const hit = left.get(keyOf(f))?.shift();
    if (hit) out.push({ ...hit, line: f.line });
    else fresh.push(f);
  }
  if (fresh.length > 0 && (!owner || !reason || reason.trim().length < MIN_REASON_LENGTH)) {
    throw new Error(`${fresh.length} nových nálezů: zadej --owner=<kdo opraví> a --reason="<aspoň ${MIN_REASON_LENGTH} znaků, proč není hned opraveno>"`);
  }
  for (const f of fresh) out.push({ rule: f.rule, file: f.file, line: f.line, fingerprint: f.fingerprint, owner, reason: reason.trim(), added: today, expires: addDays(today, MAX_BASELINE_DAYS) });
  return out.sort((a, b) => a.rule.localeCompare(b.rule) || a.file.localeCompare(b.file) || a.line - b.line);
}

/**
 * Závaznost běhu (vzor `decideStrictness` v deps-audit). ZÁVAZNÝ = chybějící / neinstalovatelný Semgrep, varování Semgrepu
 * a prošlá baseline jsou ČERVENÁ, konfigurace se čte z origin/master. Jinak jsou to jen žlutá varování.
 * @param {{ hasBase: boolean, ahead: boolean, changedFiles: string[]|null, envStrict?: boolean }} ctx
 */
export function decideStrictness({ hasBase, ahead, changedFiles, envStrict = false, configDir = DEFAULT_CONFIG_DIR }) {
  if (envStrict) return { strict: true, why: 'SEMGREP_STRICT=1' };
  if (!hasBase) return { strict: true, why: 'základ (origin/master) není k dispozici, nelze určit rozdíl PR (fail closed)' };
  if (!ahead) return { strict: true, why: 'žádný rozdíl proti masteru (master / hlídač masteru)' };
  if (!Array.isArray(changedFiles)) return { strict: true, why: 'seznam změněných souborů nejde zjistit (fail closed)' };
  const cfg = changedFiles.filter((f) => f.startsWith(`${configDir}/`));
  return cfg.length > 0 ? { strict: true, why: `PR mění konfiguraci Semgrepu (${cfg.slice(0, 3).join(', ')})` } : { strict: false, why: `PR nemění ${configDir}/**: chybějící Semgrep je jen varování, závazný běh je v hlídači masteru` };
}

/** Varování Semgrepu (syntax error, timeout souboru…), po kterých soubor zůstal neskenovaný nebo jen částečně: [{ type, path, text }]. */
export function semgrepWarnings(json) {
  return (json?.errors ?? []).filter((e) => e.level !== 'error').map((e) => {
    const type = Array.isArray(e.type) ? e.type[0] : String(e.type);
    return { type, path: String(e.path ?? '?'), text: `${type}: ${e.path ?? '?'} — ${String(e.message ?? '').split('\n')[0].slice(0, 120)}` };
  });
}

/** Varování bez schváleného záznamu v `.semgrep/accepted-warnings.json` + záznamy, které už nic nekryje (žlutá „smaž“). */
export function splitWarnings(warnings, accepted) {
  const used = new Set();
  const open = warnings.filter((w) => {
    const i = accepted.findIndex((a) => a.type === w.type && a.path === w.path);
    if (i >= 0) used.add(i);
    return i < 0;
  });
  return { open, unused: accepted.filter((_, i) => !used.has(i)) };
}

/** Tvar `accepted-warnings.json`: type, path, owner, reason ≥ 20 znaků, added/expires (≤ 90 dní) — stejná pravidla jako baseline. */
export function acceptedWarningProblems(list, today) {
  if (!Array.isArray(list)) return { problems: ['accepted-warnings.json není pole'], expired: [] };
  const shaped = list.map((a) => ({ ...a, rule: a?.type, file: a?.path, fingerprint: 'x' }));
  return evaluateBaseline(shaped, today);
}

/** Chyby pravidel / běhu (level error). */
export const semgrepFatalErrors = (json) => (json?.errors ?? []).filter((e) => e.level === 'error').map((e) => String(e.message ?? e.type).split('\n')[0].slice(0, 160));

/** Hash-pinned lockfile musí připínat přesně `semgrep==<VERSION>` a každý řádek balíčku musí mít `--hash=`. */
export function lockfileProblems(text, version) {
  const p = [];
  if (!new RegExp(`^semgrep==${version.replace(/\./g, '\\.')}(\\s|\\\\|;|$)`, 'm').test(text)) p.push(`requirements.txt nepřipíná semgrep==${version}`);
  const entries = text.split(/\n(?=[A-Za-z0-9_.-]+==)/).filter((e) => /^[A-Za-z0-9_.-]+==/.test(e));
  if (entries.length < 10) p.push(`requirements.txt má jen ${entries.length} balíčků (čekáno desítky tranzitivních závislostí)`);
  for (const e of entries) if (!/--hash=sha256:[0-9a-f]{64}/.test(e)) p.push(`bez hashe: ${e.split(/[=\s]/)[0]}`);
  if (/^\s*(-e|--index-url|--extra-index-url|-i|git\+|https?:)/m.test(text)) p.push('requirements.txt nesmí obsahovat odkazy na jiný index, URL ani editovatelné zdroje');
  if (/^\s*[A-Za-z0-9_.-]+(\[[^\]]*\])?\s*@\s*\S+/m.test(text)) p.push('requirements.txt nesmí obsahovat přímé odkazy `jméno @ URL` (obchvat hashů a indexu)');
  return p;
}

/**
 * Zmizelé záznamy baseline, jejichž řádek v souboru POŘÁD je: kód se nezměnil, jen ho Semgrep přestal hlásit (podvržený nástroj, ignorování,
 * rozbité pravidlo). Skutečná oprava řádek změní nebo smaže, takže hromadné opravy touhle kontrolou neprojdou jako podezřelé.
 * @param {Array<{file: string, fingerprint: string}>} stale
 * @param {(file: string) => string[]|null} readLines řádky souboru (null = soubor neexistuje)
 */
export function staleStillPresent(stale, readLines) {
  return stale.filter((s) => (readLines(s.file) ?? []).some((l) => fingerprintLine(l) === s.fingerprint));
}

/** Varování Semgrepu na souborech, které PR mění (soubor, který Semgrep neumí přečíst celý, může schovat nový kód). Seznam `null` = neznámý rozdíl. */
export function warningsOnChangedFiles(warnings, changedFiles) {
  if (!Array.isArray(changedFiles)) return [];
  const set = new Set(changedFiles);
  return warnings.filter((w) => set.has(w.path));
}

/**
 * Čitelný důvod selhání `pip install` z jeho stderr: řádky ERROR / WARNING / Ignored (verze vyřazené kvůli Pythonu), nejvýš 8, bez cest k domovu.
 * Důvod: 21. 10. na self-hosted runneru hlásil pip jen „from versions: none“; příčina (egress allowlist) byla v řádcích výš, které log zahodil.
 */
export function describePipFailure(stderr) {
  const lines = String(stderr ?? '').split('\n').map((l) => l.trim()).filter((l) => /^(ERROR|WARNING|Ignored)|Retrying|Max retries|Connection|SSL|Temporary failure|Could not find|No matching/i.test(l));
  return lines.slice(-8).map((l) => l.slice(0, 220)).join(' | ') || 'bez výstupu pipu';
}
