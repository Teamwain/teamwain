// Ported from <upstream> scripts/findings/close.mjs @ 9e9928a761237dd9cd9611c59687ae68c0bf097c (UPSTREAM.md)
//
// core/findings/close.mjs — uzavření nálezu: FIXED → CLOSED po nasazení (WEB-123, P10)
// a INBOX / OPEN / UNVERIFIED → NOT-A-BUG / WONTFIX / DUPLICATE (FINDINGS-TOOL-1, S1 § 8 body 8–9).
//
//   node core/findings/bin/close.mjs ABC-001 --target "<co se nasadilo>" --date 2026-09-26 --by "<kdo>" [--root <repo>]
//   node core/findings/bin/close.mjs ABC-069 --as NOT-A-BUG --reason "<proč>" --evidence "<odkaz na důkaz>" --date 2026-10-09 --by "<kdo>" [--dry-run]
//   node core/findings/bin/close.mjs ABC-056 --as WONTFIX   --reason "<proč>" --evidence "<odkaz na důkaz>" --date … --by …
//   node core/findings/bin/close.mjs ABC-050 --as DUPLICATE --duplicate-of ABC-102 --reason "<proč>" --date … --by …
//
// Co dělá (bez `--as`, beze změny):
//   1. přečte JEDEN nález; musí být ve stavu FIXED a mít ověření (failed_at + passed_at
//      z verify.mjs, nebo úplné verify.manual) — CLOSED bez ověření lint stejně odmítne
//   2. zapíše `deployed: {cil, datum, kdo}` a stav CLOSED — jen do hlavičky tohoto souboru
//
// Co dělá (s `--as`): přepne JEDEN nález z INBOX / OPEN / UNVERIFIED do stavu bez opravy a zapíše
// `reason` (důvod + důkaz + kdo a kdy; schéma hlavičky se nemění) a u DUPLICATE `duplicate_of`.
// Odmítne: chybějící důvod, u NOT-A-BUG / WONTFIX chybějící odkaz na důkaz, DUPLICATE bez existujícího
// originálu, originál = sám nález, smyčku duplicit (A→B→…→A), FIXED / CLOSED (ověřená oprava) a už
// uzavřené stavy. `--dry-run` nic nezapíše, jen vypíše, co by se změnilo.
//
// Proč zvlášť, a ne v verify.mjs: verify zapisuje výsledek TESTU, CLOSED je NASAZENÍ (P10).
// README zakazuje ruční přepis stavu, takže bez tohoto nástroje nešlo nasazenou opravu uzavřít.
// 🔴 Hromadně nikdy: skript bere právě jedno ID. Nasazení nezjišťuje ani neověřuje — zapíše
// to, co mu řekne člověk, který nasazení provedl (`--by`).

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { findingsDir, repoConfig, TERMINAL_STATES } from './lib/model.mjs';
import { personalDataKind } from './lib/personal.mjs';
import { splitFinding } from './lib/yaml.mjs';
import { parseArgs, rootFrom } from './lib/args.mjs';

const ANY_ID_RE = /^[A-Z]{2,5}-\d{3}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MANUAL_FIELDS = ['kdo', 'kdy', 'na_cem', 'artefakt', 'proc_ne_test'];

const filled = (v) => v !== null && v !== undefined && String(v).trim() !== '';
const quote = (s) => `"${String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

/** Má nález ověření opravy? (stejné pravidlo jako lint pro FIXED/CLOSED) */
export function isVerified(header) {
  const v = header.verify;
  if (!v || typeof v !== 'object') return false;
  if (filled(v.failed_at) && filled(v.passed_at)) return true;
  return !!v.manual && typeof v.manual === 'object' && MANUAL_FIELDS.every((k) => filled(v.manual[k]));
}

/**
 * Vrátí nový obsah souboru se stavem CLOSED a vyplněným `deployed`. Vyhodí Error s důvodem,
 * proč nejde zavřít. Mění jen řádek `status:` a řádek `deployed: null`, text nálezu zůstává.
 */
export function closeResult(content, { cil, datum, kdo }) {
  const { header } = splitFinding(content);
  if (header.status !== 'FIXED') throw new Error(`nález je ve stavu ${header.status}, zavřít jde jen FIXED`);
  if (!isVerified(header)) throw new Error('FIXED bez ověření (failed_at + passed_at, nebo úplné verify.manual) — nejdřív ověřte opravu');
  if (header.deployed !== null && header.deployed !== undefined) throw new Error('`deployed` je už vyplněné — nepřepisuje se');
  for (const [k, v] of Object.entries({ cil, datum, kdo })) {
    if (!filled(v)) throw new Error(`chybí --${k === 'cil' ? 'target' : k === 'datum' ? 'date' : 'by'}`);
  }
  if (!DATE_RE.test(datum)) throw new Error(`--date musí být RRRR-MM-DD, je: ${datum}`);

  const m = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  let head = m[1];
  const nl = /\r\n/.test(head) ? '\r\n' : '\n';
  if (!/^deployed: null\s*$/m.test(head)) throw new Error('v hlavičce chybí řádek `deployed: null`');
  head = head.replace(/^status: FIXED\b.*$/m, 'status: CLOSED');
  head = head.replace(/^deployed: null\s*$/m,
    ['deployed:', `  cil: ${quote(cil)}`, `  datum: ${datum}`, `  kdo: ${quote(kdo)}`].join(nl));
  return content.replace(m[1], () => head);
}

/** Z jakých stavů smí nález do NOT-A-BUG / WONTFIX / DUPLICATE (FIXED / CLOSED mají ověřenou opravu). */
export const RESOLVE_FROM = ['INBOX', 'OPEN', 'UNVERIFIED'];

/**
 * Nález → NOT-A-BUG / WONTFIX / DUPLICATE. Vrací nový obsah souboru, nebo vyhodí Error s důvodem.
 * Mění jen řádky `status:`, `reason:` a (DUPLICATE) `duplicate_of:`; text nálezu zůstává.
 * @param {string} content
 * @param {{status: string, reason: string, evidence?: string, datum: string, kdo: string, duplicateOf?: string}} p
 * @param {{idRe: RegExp, lookup: (id: string) => object|null}} ctx  `lookup` vrátí hlavičku nálezu stejného repa, nebo null
 */
export function resolveResult(content, { status, reason, evidence, datum, kdo, duplicateOf }, { idRe, lookup }) {
  const { header } = splitFinding(content);
  if (!TERMINAL_STATES.includes(status)) throw new Error(`--as musí být ${TERMINAL_STATES.join(' | ')}, je: ${status}`);
  if (!RESOLVE_FROM.includes(header.status)) {
    throw new Error(`nález je ve stavu ${header.status}, do ${status} jde jen z ${RESOLVE_FROM.join(' / ')} (FIXED a CLOSED mají ověřenou opravu)`);
  }
  if (!filled(reason)) throw new Error('chybí --reason (důvod)');
  for (const [flag, v] of Object.entries({ reason, evidence, by: kdo, duplicateOf })) {
    if (filled(v) && /[\r\n]/.test(v)) throw new Error(`--${flag === 'duplicateOf' ? 'duplicate-of' : flag} musí být na jednom řádku`);
  }
  if (!filled(kdo)) throw new Error('chybí --by');
  if (!filled(datum)) throw new Error('chybí --date');
  if (!DATE_RE.test(datum)) throw new Error(`--date musí být RRRR-MM-DD, je: ${datum}`);

  if (status === 'DUPLICATE') {
    if (!filled(duplicateOf)) throw new Error('DUPLICATE vyžaduje --duplicate-of ABC-###');
    if (!idRe.test(duplicateOf)) throw new Error(`--duplicate-of „${duplicateOf}" není ID nálezu tohoto repa`);
    if (duplicateOf === header.id) throw new Error('nález nemůže být duplicitou sám sebe');
    const original = lookup(duplicateOf);
    if (!original) throw new Error(`originál ${duplicateOf} neexistuje`);
    // smyčka: originál (nebo kdokoli v jeho řetězci duplicit) už ukazuje zpět na tento nález
    const seen = new Set([header.id]);
    for (let cur = original; cur && cur.status === 'DUPLICATE' && filled(cur.duplicate_of); cur = lookup(cur.duplicate_of)) {
      if (seen.has(cur.duplicate_of)) throw new Error(`smyčka duplicit: ${duplicateOf} už je duplicitou ${cur.duplicate_of} — ${header.id} by se uzavřel do kruhu`);
      seen.add(cur.duplicate_of);
    }
    if (original.status === 'DUPLICATE') throw new Error(`${duplicateOf} je sám DUPLICATE ${original.duplicate_of} — ukažte na konečný originál`);
  } else {
    if (filled(duplicateOf)) throw new Error('--duplicate-of patří jen k --as DUPLICATE');
    if (!filled(evidence)) throw new Error(`${status} vyžaduje --evidence (odkaz na důkaz: soubor, commit, PR, nález)`);
  }

  const text = `${reason.trim()}${filled(evidence) ? ` (důkaz: ${evidence.trim()})` : ''} — ${kdo.trim()}, ${datum}`;
  const kind = personalDataKind(text);
  if (kind) throw new Error(`důvod obsahuje osobní údaj (${kind}) — do evidence nepatří`);

  const m = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  let head = m[1];
  if (!/^reason: null\s*$/m.test(head)) throw new Error('v hlavičce chybí řádek `reason: null` (reason už je vyplněné?) — nepřepisuje se');
  if (!/^duplicate_of: null\s*$/m.test(head)) throw new Error('v hlavičce chybí řádek `duplicate_of: null`');
  head = head.replace(/^status: .*$/m, `status: ${status}`);
  head = head.replace(/^reason: null\s*$/m, () => `reason: ${quote(text)}`);
  if (status === 'DUPLICATE') head = head.replace(/^duplicate_of: null\s*$/m, `duplicate_of: ${duplicateOf}`);
  return content.replace(m[1], () => head);
}

/** Načte hlavičku nálezu stejného repa, nebo null (neexistuje / nejde přečíst). */
function headerLookup(root) {
  return (id) => {
    try { return splitFinding(readFileSync(join(findingsDir(root), `${id}.md`), 'utf8')).header; } catch { return null; }
  };
}

export function resolveFinding(root, id, params, { dryRun = false } = {}) {
  if (!ANY_ID_RE.test(id)) throw new Error(`neplatné ID: ${id}`);
  const path = join(findingsDir(root), `${id}.md`);
  let content;
  try { content = readFileSync(path, 'utf8'); } catch { throw new Error(`nález ${id} nenalezen (${path})`); }
  const out = resolveResult(content, params, { idRe: repoConfig(root).idRe, lookup: headerLookup(root) });
  if (!dryRun) writeFileSync(path, out);
  return { path, before: content, after: out };
}

export function closeFinding(root, id, { cil, datum, kdo }) {
  if (!ANY_ID_RE.test(id)) throw new Error(`neplatné ID: ${id}`);
  const path = join(findingsDir(root), `${id}.md`);
  let content;
  try { content = readFileSync(path, 'utf8'); } catch { throw new Error(`nález ${id} nenalezen (${path})`); }
  writeFileSync(path, closeResult(content, { cil, datum, kdo }));
  return path;
}

export function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  const valueFlags = ['target', 'date', 'by', 'root', 'as', 'reason', 'evidence', 'duplicate-of'];
  const positional = argv.filter((a, i) => !a.startsWith('--') && !(i > 0 && valueFlags.includes(argv[i - 1].replace(/^--/, '')) && argv[i - 1].startsWith('--')));
  if (positional.length !== 1 || !ANY_ID_RE.test(positional[0])) {
    console.error('Použití: node core/findings/bin/close.mjs ABC-### --target "<co se nasadilo>" --date RRRR-MM-DD --by "<kdo>" [--root <repo>]');
    console.error('       … --as NOT-A-BUG|WONTFIX --reason "<proč>" --evidence "<odkaz>" --date RRRR-MM-DD --by "<kdo>" [--dry-run]');
    console.error('       … --as DUPLICATE --duplicate-of ABC-### --reason "<proč>" --date RRRR-MM-DD --by "<kdo>" [--dry-run]');
    console.error('Právě jeden nález — hromadné zavírání neexistuje.');
    process.exit(2);
  }
  const str = (v) => (typeof v === 'string' ? v : '');
  try {
    if (args.as !== undefined || args.reason !== undefined || args.evidence !== undefined || args['duplicate-of'] !== undefined) {
      if (typeof args.as !== 'string') {
        console.error('❌ --reason, --evidence a --duplicate-of patří k --as NOT-A-BUG|WONTFIX|DUPLICATE');
        process.exit(2);
      }
      const dryRun = args['dry-run'] !== undefined;
      const r = resolveFinding(rootFrom(args), positional[0], {
        status: args.as, reason: str(args.reason), evidence: str(args.evidence),
        datum: str(args.date), kdo: str(args.by), duplicateOf: str(args['duplicate-of']),
      }, { dryRun });
      const changed = r.after.split('\n').filter((l, i) => l !== r.before.split('\n')[i]);
      console.log(`${dryRun ? '🔎 dry run — nic nezapsáno:' : '✅'} ${positional[0]} → ${args.as} (${dryRun ? r.path : `zapsáno do ${r.path}, jen tento nález`})`);
      for (const l of changed) console.log(`   + ${l}`);
      return;
    }
    const path = closeFinding(rootFrom(args), positional[0], {
      cil: typeof args.target === 'string' ? args.target : '',
      datum: typeof args.date === 'string' ? args.date : '',
      kdo: typeof args.by === 'string' ? args.by : '',
    });
    console.log(`✅ ${positional[0]} → CLOSED (zapsáno do ${path}, jen tento nález)`);
  } catch (err) {
    console.error(`❌ ${err.message}`);
    process.exit(1);
  }
}
