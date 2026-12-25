// Ported from <upstream> scripts/release/lib/veto-paths.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// Port: imports retargeted to core/; `cfg` = project release-train file (files.releaseTrain), `runtimeSa` = files.runtimeSa (passed by the caller). Logic 1:1.
// scripts/release/lib/veto-paths.mjs — SHIP-VETO-A1a (#822): kdo smí dostat veto místo klepnutí u rizika B. ČISTÉ funkce, bez sítě a secretů.
// Volající: recenzent-signer ('final'), b-veto ('plan', 'final'), dispatcher-snapshot (plán); samotné funkce nic nevynucují.
//
// 🔴 FAIL CLOSED: neplatná konfigurace, chyba čtečky, chybějící patch / status, neznámý stage, neznámý důvod, neznámý tvar = klepnutí (ok: false).
// Veto smí jen změna uvnitř allowlistu `vetoPaths`, mimo `tapPaths`, bez peněz, bez nastavení endpointu, bez nového endpointu a bez širokého účtu.

import { globToRegExp } from '#core/merge/conflict-allowlist.mjs';
import { classifyPr } from '#core/train/train.mjs';
import { isSafeGlob, loadRisk } from '#core/risk/risk.mjs';

const CODE_FILE = /\.(?:ts|js|mjs|cjs|tsx|jsx|astro)$/;
const STAGES = ['prefilter', 'plan', 'final'];
const NEW_FILE_STATUSES = ['added', 'renamed', 'copied'];
const TEST_DIR = /(^|\/)__tests__\//;

/** Nastavení endpointu v přidaném / odebraném řádku patche (secrets, invoker, CORS vč. ruční hlavičky, App Check, ingress). E-maily širokých účtů se přidávají z `runtimeSa` (files.runtimeSa) (`endpointSettingsRe`). */
export const ENDPOINT_SETTINGS = /\b(?:defineSecret|invoker|serviceAccount|cors|enforceAppCheck|consumeAppCheckToken|ingressSettings)\b|\bsecrets\s*:|\baccess-control-(?:allow|expose)-/i;

const escapeRe = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Přesné texty důvodů z `scripts/ops/lib/risk.mjs` (contentReasons). Test je pinuje voláním `classifyRisk`.
 * POUCENI(#822): důvody se porovnávají PŘESNOU rovností, ne regexem ani `includes`. Cesta smí obsahovat mezery (isSafeGlob) a důvod začíná
 * jménem souboru → soubor „x obsahuje endpoint (onCall … B.ts“ by vyrobil text, na který by regex padl. Změna textu v risk.mjs = klepnutí.
 */
export const endpointReasonTexts = (f) => [
  `${f} obsahuje endpoint (onCall / onRequest / obálka callable) — změna endpointu je B`,
  `${f} původně obsahoval endpoint (smazán nebo přesunut) — změna endpointu je B`,
];

const notOk = (...reasons) => ({ ok: false, reasons });
const ci = (re) => new RegExp(re.source, 'i');

/** Glob → RegExp, `[` `]` = neplatná konfigurace (globToRegExp je escapuje, takový glob by nic nechytil). */
function compileGlobs(list, name, flags = '') {
  if (!Array.isArray(list)) throw new Error(`${name} není pole`);
  return list.map((g) => {
    if (typeof g !== 'string' || g === '' || /[[\]]/.test(g)) throw new Error(`${name}: neplatný glob „${String(g)}“`);
    const re = globToRegExp(g);
    return flags ? new RegExp(re.source, flags) : re;
  });
}

const pathList = (list, name) => {
  if (!Array.isArray(list) || list.length === 0) throw new Error(`${name} není neprázdné pole`);
  for (const p of list) if (typeof p !== 'string' || p === '' || !isSafeGlob(p) || /[*?[\]]/.test(p)) throw new Error(`${name}: neplatná cesta „${String(p)}“`);
  return list;
};

/**
 * Importní uzávěra kořenů důvěry (kód, který rozhoduje o vetu nebo drží podpisový klíč): soubor PR v ní = klepnutí (přesná shoda cesty).
 * POUCENI(#1268): ručně psané tapPaths nepokryjí každý import jádra → uzávěra je předpočítaná v `riskB.trustClosure` a veto-paths.test.mjs ji
 *   přepočítá z `trustRoots` nad stromem (nový import = červený check:full). Chybějící / neplatná / kořen mimo uzávěru = klepnutí (fail closed).
 */
function trustSet(rb) {
  const roots = pathList(rb.trustRoots, 'trustRoots');
  const closure = new Set(pathList(rb.trustClosure, 'trustClosure'));
  for (const r of roots) if (!closure.has(r)) throw new Error(`trustRoots: ${r} chybí v trustClosure`);
  // POUCENI(#1453): zakázané seznamy bez velikosti písmen, povolené přesně.
  return new Set([...closure].map((p) => p.toLowerCase()));
}

/** Zkompiluje a zvaliduje pravidla veta; vyhodí při jakékoli vadě. */
function compileRules(cfg, runtimeSa) {
  const rb = cfg?.riskB;
  if (!rb || typeof rb !== 'object') throw new Error('chybí riskB');
  const maxFiles = rb.recenzent?.maxFiles;
  if (!Number.isInteger(maxFiles) || maxFiles <= 0) throw new Error('riskB.recenzent.maxFiles není kladné celé číslo');
  if (typeof rb.moneyWords !== 'string' || rb.moneyWords === '') throw new Error('riskB.moneyWords chybí');
  const accounts = runtimeSa?.accounts;
  if (!accounts || typeof accounts !== 'object' || Array.isArray(accounts)) throw new Error('runtimeSa bez accounts');
  return {
    maxFiles,
    veto: compileGlobs(rb.vetoPaths, 'vetoPaths'),
    tap: compileGlobs(rb.tapPaths, 'tapPaths', 'i'),
    trust: trustSet(rb),
    money: new RegExp(rb.moneyWords, 'i'),
    wideNames: wideAccountNames(accounts),
    settings: endpointSettingsRe(accounts),
  };
}

/**
 * Jména konstant účtů, které veto nikdy nesmí potkat: `wideRights === true` nebo `deployerActAs === false`.
 * `codeConst` = objekt, nebo pole objektů, se stringem `name`; jiný tvar u takového účtu = chyba (ne pro všechno).
 * Nepozná helper, který importuje jen taková funkce (soubor sám jméno konstanty neobsahuje).
 */
export function wideAccountNames(accounts) {
  const names = [];
  for (const [id, acct] of Object.entries(accounts)) {
    if (acct?.wideRights !== true && acct?.deployerActAs !== false) continue;
    const consts = Array.isArray(acct.codeConst) ? acct.codeConst : [acct.codeConst];
    if (consts.length === 0) throw new Error(`účet ${id}: prázdné codeConst`);
    for (const c of consts) {
      if (!c || typeof c !== 'object' || Array.isArray(c) || typeof c.name !== 'string' || c.name === '') throw new Error(`účet ${id}: neznámý tvar codeConst`);
      names.push(c.name);
    }
  }
  return names;
}

/** Jako `ENDPOINT_SETTINGS`, plus natvrdo napsaný e-mail (část před `@`) každého účtu s `wideRights === true` / `deployerActAs === false`; chybějící `email` u takového účtu vyhodí. */
export function endpointSettingsRe(accounts) {
  const emails = [];
  for (const [id, acct] of Object.entries(accounts)) {
    if (acct?.wideRights !== true && acct?.deployerActAs !== false) continue;
    if (typeof acct.email !== 'string' || !acct.email.includes('@')) throw new Error(`účet ${id}: chybí email`);
    emails.push(`${escapeRe(acct.email.split('@')[0])}@`);
  }
  return emails.length === 0 ? ENDPOINT_SETTINGS : new RegExp(`${ENDPOINT_SETTINGS.source}|${emails.join('|')}`, 'i');
}

/** `riskB.mode`: jen přesné `"veto"` zapíná veto, cokoli jiného (i chybějící) = `"tap"`. */
export const vetoMode = (cfg) => (cfg?.riskB?.mode === 'veto' ? 'veto' : 'tap');

/** Řádky patche, které mění obsah. GitHub `patch` nemá hlavičky souborů (začíná `@@`); hlavička = nečekaný tvar → vyhodí. */
function changedLines(patch) {
  const lines = patch.split('\n');
  for (const l of lines) {
    if (/^(?:diff --git |\+\+\+ (?:b\/|\/dev\/null)|--- (?:a\/|\/dev\/null))/.test(l)) throw new Error('patch má hlavičku souboru (nečekaný tvar)');
  }
  return lines.filter((l) => l.startsWith('+') || l.startsWith('-'));
}

function pathReasons(files, rules, title, cfg) {
  const out = [];
  if (files.length === 0) return ['žádné soubory'];
  if (files.length > rules.maxFiles) out.push(`víc než ${rules.maxFiles} souborů`);
  const folded = new Set();
  for (const f of files) {
    if (typeof f !== 'string' || !isSafeGlob(f)) { out.push(`nečekaná cesta „${String(f)}“`); continue; }
    if (folded.has(f.toLowerCase())) out.push(`${f}: cesta se liší jen velikostí písmen`);
    folded.add(f.toLowerCase());
    if (!rules.veto.some((re) => re.test(f))) out.push(`${f}: mimo vetoPaths`);
    if (rules.tap.some((re) => re.test(f))) out.push(`${f}: tapPaths`);
    if (rules.trust.has(f.toLowerCase())) out.push(`${f}: jádro důvěry (trustClosure)`);
    if (rules.money.test(f)) out.push(`${f}: peníze v cestě`);
  }
  if (typeof title !== 'string') out.push('titulek chybí');
  else if (classifyPr({ title, files }, cfg).kind === 'shared') out.push('sdílený modul ([shared])');
  return out;
}

function patchReasons(files, patches, rules) {
  const out = [];
  for (const f of files) {
    const patch = patches?.[f];
    if (typeof patch !== 'string') { out.push(`${f}: chybí patch`); continue; }
    let lines;
    try { lines = changedLines(patch); } catch (err) { out.push(`${f}: ${err.message}`); continue; }
    if (lines.some((l) => rules.money.test(l))) out.push(`${f}: peníze v patchi`);
    if (lines.some((l) => rules.settings.test(l))) out.push(`${f}: nastavení endpointu v patchi`);
  }
  return out;
}

/** Soubor s endpointovým důvodem nebo v `b.contentScope` nesmí být nový / přejmenovaný / kopie; chybějící status = ne. */
function newEndpointReasons(files, fileStatus, riskReasons, scopeRes) {
  const out = [];
  for (const f of files) {
    const endpointFile = Array.isArray(riskReasons) && riskReasons.some((r) => endpointReasonTexts(f).includes(r));
    // POUCENI(#2141, upstream): a file in `__tests__/` is not compiled by tsconfig → a new test is not a new endpoint. Only `__tests__`, as isTestFile in risk.mjs:
    // `*.test.ts` outside it is compiled, and in a pages folder it is a route.
    if (!endpointFile && (TEST_DIR.test(f) || !scopeRes.some((re) => re.test(f)))) continue;
    const st = fileStatus?.[f];
    if (typeof st !== 'string') out.push(`${f}: chybí status souboru`);
    else if (NEW_FILE_STATUSES.includes(st)) out.push(`${f}: nový / přejmenovaný endpoint (${st})`);
  }
  return out;
}

/** Změněný kód nesmí v hlavě ani základu obsahovat jméno konstanty širokého účtu. Chyba čtečky = ne. */
function accountReasons(files, rules, { readFile, readBase }) {
  const codeFiles = files.filter((f) => CODE_FILE.test(f));
  if (codeFiles.length > 0 && (typeof readFile !== 'function' || typeof readBase !== 'function')) return ['chybí čtečka obsahu souboru'];
  const out = [];
  for (const f of codeFiles) {
    for (const read of [readFile, readBase]) {
      let text;
      try { text = read(f); } catch (err) { out.push(`${f}: obsah nejde přečíst (${err?.message ?? err})`); break; }
      if (text === null) continue;
      if (typeof text !== 'string') { out.push(`${f}: čtečka vrátila nečekaný typ`); break; }
      const hit = rules.wideNames.find((n) => text.includes(n));
      if (hit) { out.push(`${f}: účet se širokými právy (${hit})`); break; }
    }
  }
  return out;
}

/** Přesný text důvodu cesty z `scripts/ops/lib/risk.mjs` (classifyRisk): `glob` = PRVNÍ vzor `b.paths`, který cestu chytí. Test ho pinuje voláním `classifyRisk`. */
export const pathReasonText = (f, glob) => `${f} patří mezi citlivé cesty (${glob})`;

/** Důvody cest, které classifyRisk pro změněné soubory vyrobí (stejný výběr prvního vzoru). Neplatné `b.paths` vyhodí. */
function pathReasonTexts(files, riskCfg) {
  const res = compileGlobs(riskCfg?.b?.paths, 'b.paths').map((re, i) => ({ re, glob: riskCfg.b.paths[i] }));
  return files.flatMap((f) => {
    const hit = typeof f === 'string' ? res.find((r) => r.re.test(f)) : undefined;
    return hit ? [pathReasonText(f, hit.glob)] : [];
  });
}

/**
 * Každý důvod rizika se přesně rovná endpointovému textu (viz POUCENI u endpointReasonTexts) nebo důvodu cesty pro některý změněný soubor.
 * POUCENI(#1266): kód Teamwain (scripts/**, deploy/**, .claude/**) je B podle CESTY (deploy/risk.json › b.paths) — bez přijetí důvodu cesty by
 *   rozšíření `vetoPaths` nemělo účinek. Citlivost cesty hlídá `tapPaths` (každý vzor b.paths uvnitř vetoPaths je v testu buď tap, nebo vyjmenovaný).
 */
function riskReasonReasons(files, riskReasons, riskCfg) {
  if (!Array.isArray(riskReasons) || riskReasons.length === 0) return ['důvody rizika chybí nebo jsou prázdné'];
  const known = new Set([...files.flatMap((f) => (typeof f === 'string' ? endpointReasonTexts(f) : [])), ...pathReasonTexts(files, riskCfg)]);
  return riskReasons.filter((r) => typeof r !== 'string' || !known.has(r)).map((r) => `jiný důvod rizika než endpoint nebo cesta: ${String(r).slice(0, 120)}`);
}

/**
 * Smí PR dostat veto místo klepnutí?
 * `stage`: 'prefilter' = Recenzent (důvody rizika nemá) → vše kromě důvodů; 'plan' = plán kapitána bez obsahu (jen cesty, titulek, důvody;
 * nikdy nerozhoduje o sloučení); 'final' = vše. Neznámý stage = ne.
 * `cfg` = deploy/release-train.json, `runtimeSa` = project file files.runtimeSa; `riskConfig` (nepovinné) = deploy/risk.json (výchozí se načte; i ve stage 'plan' kvůli důvodům cest).
 * `files` = všechny cesty včetně `previous_filename`, `patches` = cesta → patch, `fileStatus` = cesta → status z `/pulls/N/files`.
 * @returns { ok: boolean, reasons: string[] } — `reasons` jsou důvody ZAMÍTNUTÍ veta (u ok: true prázdné)
 */
export function vetoEligibility({ files, fileStatus, patches, title, riskReasons, readFile, readBase, stage, riskConfig } = {}, cfg, runtimeSa) {
  try {
    if (!STAGES.includes(stage)) return notOk(`neznámý stage „${String(stage)}“`);
    if (!Array.isArray(files)) return notOk('files není pole');
    const rules = compileRules(cfg, runtimeSa);
    const riskCfg = riskConfig ?? loadRisk();
    const reasons = pathReasons(files, rules, title, cfg);
    if (stage !== 'plan') {
      const scopeRes = compileGlobs(riskCfg.b.contentScope, 'b.contentScope');
      reasons.push(...patchReasons(files, patches, rules), ...newEndpointReasons(files, fileStatus, riskReasons, scopeRes), ...accountReasons(files, rules, { readFile, readBase }));
    }
    if (stage !== 'prefilter') reasons.push(...riskReasonReasons(files, riskReasons, riskCfg));
    return reasons.length === 0 ? { ok: true, reasons: [] } : notOk(...reasons);
  } catch (err) {
    return notOk(`neplatná konfigurace nebo vstup: ${err?.message ?? err} (fail closed)`);
  }
}
