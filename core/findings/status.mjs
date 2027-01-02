// Ported from <upstream> scripts/findings/status.mjs @ 9e9928a761237dd9cd9611c59687ae68c0bf097c (UPSTREAM.md)
//
// core/findings/status.mjs — jeden příkaz: co je otevřené (C6, G5). Jen čte.
//
//   node core/findings/bin/status.mjs [--json] [--all]
//
// Více evidencí: `--root <repo>` vybere vlastní projekt (výchozí projectRoot()), další evidence
// se najdou podle `siblings` v configu a mají evidenci jen pokud leží vedle — jinak řádek „nedostupné".
// 🔴 Nedostupné druhé repo NIKDY není chyba: přehled mezi repy hlásí, neblokuje.
// Exit je vždy 0, pokud se nepovedlo přečíst vlastní repo (pak 1).
//
// Starý ledger (`findings.legacyLedger`) se tu nepočítá — jeho stavy jsou volný
// text (D98, inventura) a odhad z nich by byl přesně ten „handoff tvrdil 9,
// reálně 64" (G5), kterému se evidence vyhýbá. Vypisuje se jen počet
// nemigrovaných položek, aby bylo vidět, že dluh mimo přehled existuje.

import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  OPEN_LIKE, SEVERITIES, repoConfig, findingsRel, loadFindings, loadLegacyIds, countByStatus,
} from './lib/model.mjs';
import { parseArgs, rootFrom } from './lib/args.mjs';

export function openOf(findings, { all = false } = {}) {
  const wanted = all ? null : new Set([...OPEN_LIKE, 'FIXED']);
  return findings
    .filter((f) => f.header && (!wanted || wanted.has(f.header.status)))
    .sort((a, b) => SEVERITIES.indexOf(a.header.severity) - SEVERITIES.indexOf(b.header.severity)
      || String(a.header.id).localeCompare(String(b.header.id)));
}

export function repoStatus(root, label, opts = {}) {
  const findings = loadFindings(root);
  const broken = findings.filter((f) => f.parseError).map((f) => f.file);
  const legacy = loadLegacyIds(root);
  const migrated = new Set(findings.map((f) => f.header?.legacy_id).filter(Boolean));
  return {
    repo: label,
    available: true,
    counts: countByStatus(findings),
    items: openOf(findings, opts).map((f) => ({
      id: f.header.id, status: f.header.status, severity: f.header.severity, area: f.header.area,
      title: f.header.title, legacy_id: f.header.legacy_id ?? null,
    })),
    broken,
    legacyNotMigrated: [...legacy].filter((id) => !migrated.has(id)).length,
  };
}

/** Popisek evidence: `<repo> (<PREFIX>)` z jejího configu; evidence bez čitelného configu = jen prefix. */
function labelOf(root, prefix) {
  try {
    return `${repoConfig(root).repo} (${prefix})`;
  } catch {
    return prefix;
  }
}

/** Stav sousedních repí z `siblings` configu (repo vedle bez evidence / bez složky = „nedostupné"). */
export function siblingStatuses(root, opts = {}) {
  const out = [];
  for (const [prefix, rel] of Object.entries(repoConfig(root).siblings ?? {})) {
    const sibRoot = resolve(root, rel);
    const label = labelOf(sibRoot, prefix);
    if (!existsSync(sibRoot)) {
      out.push({ repo: label, available: false, reason: `${rel} nenalezeno vedle tohoto repa` });
      continue;
    }
    const sibDir = findingsRel(sibRoot);
    if (!existsSync(join(sibRoot, sibDir))) {
      out.push({ repo: label, available: false, reason: `${rel} nalezeno, ale ${sibDir} tam zatím není` });
      continue;
    }
    try {
      out.push({ ...repoStatus(sibRoot, label, opts) });
    } catch (err) {
      out.push({ repo: label, available: false, reason: `čtení selhalo: ${err.message}` });
    }
  }
  return out;
}

/** Zpětně kompatibilní: první sousední evidence. */
export function appStatus(root, opts = {}) {
  return siblingStatuses(root, opts)[0]
    ?? { repo: '(sibling)', available: false, reason: 'sousední repo není v configu' };
}

function print(s) {
  if (!s.available) {
    console.log(`\n■ ${s.repo}: nedostupné — ${s.reason} (neblokuje)`);
    return;
  }
  const c = s.counts;
  console.log(`\n■ ${s.repo}`);
  console.log(`  INBOX ${c.INBOX} · OPEN ${c.OPEN} · UNVERIFIED ${c.UNVERIFIED} · FIXED (čeká na nasazení) ${c.FIXED} · CLOSED ${c.CLOSED}`
    + ` · bez opravy ${c.WONTFIX + c.DUPLICATE + c['NOT-A-BUG']}`);
  for (const it of s.items) {
    console.log(`  ${it.severity}  ${it.id}  ${it.status.padEnd(10)} ${it.area.padEnd(8)} ${it.title}${it.legacy_id ? `  [${it.legacy_id}]` : ''}`);
  }
  if (!s.items.length) console.log('  (nic otevřeného)');
  if (s.broken.length) console.log(`  ⚠️ nečitelná hlavička: ${s.broken.join(', ')} — spusťte findings:lint`);
  if (s.legacyNotMigrated) console.log(`  ℹ️ starý ledger: ${s.legacyNotMigrated} položek ještě nemigrováno (stavy volným textem, nepočítají se)`);
}

export function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  const root = rootFrom(args);
  const opts = { all: args.all === true };
  let own;
  try {
    const cfg = repoConfig(root);
    own = repoStatus(root, `${cfg.repo} (${cfg.prefix})`, opts);
  } catch (err) {
    console.error(`❌ čtení evidence selhalo: ${err.message}`);
    process.exit(1);
  }
  const others = siblingStatuses(root, opts);
  if (args.json === true) {
    console.log(JSON.stringify({ repos: [own, ...others] }, null, 2));
  } else {
    print(own);
    for (const o of others) print(o);
  }
}
