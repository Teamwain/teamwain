// Ported from <upstream> scripts/security/lib/audit.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// core/security/deps-audit-eval.mjs - pure evaluation of `npm audit --json`, exceptions by advisory and the strictness decision (logic 1:1; the inner comments stay in the upstream language).
// ČISTÉ funkce (JSON dovnitř, nálezy ven), `today` se předává, aby test nezávisel na dnešku.

import { MAX_AUDIT_ALLOW_DAYS } from './registry.mjs';

const DAY_MS = 24 * 60 * 60 * 1000;
export const BLOCKING = ['high', 'critical'];
/** Identifikátor doporučení: GHSA-xxxx-xxxx-xxxx, nebo číslo zdroje npm. */
export const ADVISORY_ID = /^(?:GHSA(?:-[a-z0-9]{4}){3}|\d{4,}|pkg:[\w@/.-]+)$/;

/** Problémy jedné výjimky (prázdné pole = platná k datu `today`). Výjimka je vázaná na doporučení (GHSA), ne na balíček. */
export function allowEntryProblems(a, today) {
  const out = [];
  if (!a || typeof a !== 'object') return ['zápis není objekt'];
  if (typeof a.ghsa !== 'string' || !ADVISORY_ID.test(a.ghsa)) out.push('chybí ghsa (GHSA-xxxx-xxxx-xxxx, číslo zdroje npm nebo pkg:<jméno>)');
  if (typeof a.dir !== 'string' || a.dir === '') out.push('chybí dir');
  if (typeof a.reason !== 'string' || a.reason.trim().length < 10) out.push('chybí reason (aspoň 10 znaků)');
  const added = Date.parse(a.added);
  const expires = Date.parse(a.expires);
  if (Number.isNaN(added)) out.push('chybí added (YYYY-MM-DD)');
  if (Number.isNaN(expires)) out.push('chybí expires (YYYY-MM-DD)');
  if (!Number.isNaN(added) && !Number.isNaN(expires)) {
    if (expires - added > MAX_AUDIT_ALLOW_DAYS * DAY_MS) out.push(`platnost výjimky je delší než ${MAX_AUDIT_ALLOW_DAYS} dní`);
    if (expires < Date.parse(today)) out.push(`výjimka vypršela ${a.expires}`);
  }
  return out;
}

/** Id doporučení z položky `via` (objekt s url GHSA, jinak číslo zdroje). */
export function advisoryIdOf(via) {
  const fromUrl = /GHSA(?:-[a-z0-9]{4}){3}/i.exec(String(via?.url ?? ''));
  if (fromUrl) return fromUrl[0].replace(/^ghsa/i, 'GHSA').toLowerCase().replace(/^ghsa/, 'GHSA');
  return via?.source != null ? String(via.source) : null;
}

/**
 * @param {string} dir složka codebase (`functions`) @param {object|null} json výstup npm audit (nebo null při selhání parsování)
 * @returns {{status:'ok'|'red'|'skipped', findings:Array<{package:string,severity:string,advisory:string}>, allowed:string[], notes:string[]}}
 * Nález je JEDNO doporučení high/critical u jednoho balíčku. Položka, jejíž `via` jsou jen jména jiných zranitelných balíčků,
 * vlastní doporučení nemá (zdědila je) → hlásí se až kořenový balíček; netransparentní řetěz se hlásí pod `pkg:<jméno>`.
 */
export function evaluateAudit(dir, json, allowlist, today) {
  const notes = [];
  if (!json || typeof json !== 'object') return { status: 'skipped', findings: [], allowed: [], notes: ['výstup npm audit nejde přečíst'] };
  // T88e: any error answer of npm (network, 429, 5xx, anything without an audit result) = the audit did not run, never a finding about a library.
  if (json.error) return { status: 'skipped', findings: [], allowed: [], notes: [`registr nedostupný nebo npm audit selhal (${String(json.error.code ?? json.statusCode ?? 'bez kódu').slice(0, 40)})`] };
  const vulns = json.vulnerabilities;
  if (!vulns || typeof vulns !== 'object') return { status: 'skipped', findings: [], allowed: [], notes: ['výstup npm audit nemá sekci vulnerabilities'] };

  const findings = [];
  const allowed = [];
  const seen = new Set();
  const stale = new Set();
  for (const v of Object.values(vulns)) {
    if (!v || !BLOCKING.includes(v.severity)) continue;
    const own = (v.via ?? []).filter((x) => x && typeof x === 'object' && BLOCKING.includes(x.severity));
    const ids = [...new Set(own.map(advisoryIdOf).filter(Boolean))];
    if (ids.length === 0) {
      const chain = (v.via ?? []).filter((x) => typeof x === 'string');
      if (chain.length > 0 && chain.every((c) => vulns[c])) continue; // zděděno, kořen se hlásí sám
      ids.push(`pkg:${v.name}`);
    }
    for (const id of ids) {
      const key = `${v.name}#${id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const rule = allowlist.find((a) => a && a.dir === dir && a.ghsa === id);
      if (rule) {
        const problems = allowEntryProblems(rule, today);
        if (problems.length === 0) { allowed.push(`${v.name}:${id}`); continue; }
        if (!stale.has(id)) { stale.add(id); notes.push(`výjimka ${dir}:${id} neplatí: ${problems.join(', ')}`); }
      }
      findings.push({ package: v.name, severity: v.severity, advisory: id });
    }
  }
  return { status: findings.length > 0 ? 'red' : 'ok', findings, allowed, notes };
}

/** Soubory, které mění, jaké závislosti se nainstalují (nebo odkud): změna kteréhokoli = audit je pro PR závazný. */
export const DEPENDENCY_FILE = /(?:^|\/)(?:package\.json|package-lock\.json|npm-shrinkwrap\.json|\.npmrc)$/;

/**
 * Je audit pro tenhle běh závazný (červená) a ne jen informativní (žlutá)?
 * Závazný je: na masteru / bez PR rozdílu, při změně `package*.json` / lockfile / `.npmrc`, při `AUDIT_STRICT=1` a kdykoli nejde určit základ (fail closed).
 * @param {{ hasBase: boolean, ahead: boolean, changedFiles: string[]|null, envStrict?: boolean }} ctx
 * @returns {{ strict: boolean, why: string }}
 */
export function decideStrictness({ hasBase, ahead, changedFiles, envStrict = false }) {
  if (envStrict) return { strict: true, why: 'AUDIT_STRICT=1' };
  if (!hasBase) return { strict: true, why: 'základ (origin/master) není k dispozici, nelze určit rozdíl PR (fail closed)' };
  if (!ahead) return { strict: true, why: 'žádný rozdíl proti masteru (master / hlídač masteru): plný audit' };
  if (!Array.isArray(changedFiles)) return { strict: true, why: 'seznam změněných souborů nejde zjistit (fail closed)' };
  const dep = changedFiles.filter((f) => DEPENDENCY_FILE.test(f));
  return dep.length > 0 ? { strict: true, why: `PR mění závislosti (${dep.slice(0, 3).join(', ')})` } : { strict: false, why: 'PR nemění package*.json, lockfile ani .npmrc: audit je jen varování, plný běží v hlídači masteru' };
}
