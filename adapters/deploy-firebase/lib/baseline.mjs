// Ported from <upstream> scripts/deploy/lib/baseline.mjs @ 9e9928a761237dd9cd9611c59687ae68c0bf097c (UPSTREAM.md)
// scripts/deploy/lib/baseline.mjs
//
// Srovnání evidence otisků s realitou (FP-1) — ČISTÉ funkce, bez disku, gitu a sítě.
//
// PROČ: `plan.mjs` porovnává otisk funkce NYNÍ s otiskem uloženým při posledním
// zápisu (`record.mjs`). Zápisy po částečném nasazení (`--only`) mění jen jména,
// která se nasadila — ostatní funkce drží otisk z dřívějška. Po týdnu práce pak
// plán ukazuje stovky „ZMĚNĚNÁ“, i když drtivá většina funkcí se NEZMĚNILA
// v tom, na čem záleží. Tady se pro každou ZMĚNĚNOU funkci rozhodne, jestli
// rozdíl jde PROKÁZAT jako bezvýznamný (baseline-safe), nebo ne.
//
// Tři stavy (pořadí pravidel je důležité — nejistota NIKDY nevede do baseline-safe):
//   baseline-safe  otisk uložený při posledním zápisu se na záznamovém commitu
//                  reprodukuje, kód / extra / codebase / deklarace jsou od té doby
//                  stejné a otisk se liší JEN kvůli závislostem (`package*.json`),
//                  které funkce v uzávěře vůbec neimportuje
//   needs-deploy   změna je skutečná, nebo ji nejde doložit (změněný soubor
//                  v uzávěře, změna deklarace, neshoda otisku na záznamovém commitu,
//                  změněná závislost, kterou funkce používá, …)
//   unknown        chybí zdroj, ze kterého by se dalo srovnávat (záznamový commit
//                  není v historii, funkce nemá v evidenci žádný záznam)
//
// FP-2 (`--symbol-aware`) přidává čtvrtý stav a zjemňuje „změněný soubor v uzávěře“:
//   baseline-safe-symbol  kód se od záznamu změnil, ale JEN v symbolech, které funkce
//                  (přímo ani tranzitivně) nepoužívá a které se nespouštějí při načtení
//                  souboru (`impact.mjs`); závislosti případně jako u baseline-safe

import { builtinModules } from 'node:module';

export const STATE = { safe: 'baseline-safe', safeSymbol: 'baseline-safe-symbol', needs: 'needs-deploy', unknown: 'unknown' };

const BUILTINS = new Set(builtinModules.flatMap((m) => [m, `node:${m}`]));

// ─── záznamy: ke které změně hashe funkce patří který commit ───────────────────

/**
 * Z historie souboru `deploy/fingerprints/<codebase>.json` (od nejstaršího zápisu)
 * udělá `{ jméno: { hash, recCommit, gitCommit } }` — poslední zápis, který hash
 * funkce ZMĚNIL.
 *
 * 🔴 Proč ne pole `commit` aktuálního souboru: `record.mjs --only` ho přepíše
 * na HEAD, i když změnil 18 funkcí z 242. Pole `commit` proto o 224 ostatních
 * funkcích nic neříká — pravdu mají jen jednotlivé zápisy v gitu.
 *
 * @param history `[{ gitCommit, data }]` od nejstaršího; `data` = obsah souboru v tom commitu
 */
export function anchorsFromHistory(history) {
  const out = {};
  let prev = {};
  for (const { gitCommit, data } of history) {
    for (const [name, hash] of Object.entries(data?.functions ?? {})) {
      if (prev[name] !== hash) out[name] = { hash, recCommit: data.commit ?? null, gitCommit };
    }
    for (const name of Object.keys(prev)) if (!(name in (data?.functions ?? {}))) delete out[name];
    prev = data?.functions ?? {};
  }
  return out;
}

// ─── závislosti: které balíčky se změnily a které funkce je používají ──────────

/** Jméno balíčku ze specifikátoru (`@a/b/c` → `@a/b`, `x/y` → `x`); builtin a relativní → null. */
export function packageNameOf(spec) {
  if (spec.startsWith('.') || spec.startsWith('/') || BUILTINS.has(spec) || spec.startsWith('node:')) return null;
  const parts = spec.split('/');
  return spec.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
}

const SPEC_RES = [
  /(?:import|export)\s+(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/g,
  /\bimport\(\s*['"]([^'"]+)['"]\s*\)/g,
  /\brequire\(\s*['"]([^'"]+)['"]\s*\)/g,
];

/** Jména balíčků z node_modules, které text importuje (všechny tři tvary jako `graph.mjs`). */
export function bareImports(text, localPackages = []) {
  const out = new Set();
  for (const re of SPEC_RES) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text))) {
      const n = packageNameOf(m[1]);
      if (n && !localPackages.includes(n)) out.add(n);
    }
  }
  return out;
}

/** Jméno balíčku z klíče lockfilu (`node_modules/a/node_modules/@s/b` → `@s/b`). */
const lockKeyName = (key) => key.split('node_modules/').pop();

/** Lockfile bez lokálních balíčků a bez kořenového záznamu `""` (ten zrcadlí package.json, porovnává se zvlášť). */
function lockEntries(lock, localPackages) {
  const out = new Map();
  for (const [k, v] of Object.entries(lock?.packages ?? {})) {
    if (k === '' || localPackages.includes(lockKeyName(k))) continue;
    out.set(k, JSON.stringify(v, Object.keys(v).sort()));
  }
  return out;
}

/** Hrany „balíček závisí na“ z obou lockfilů (jméno → Set jmen). */
function dependencyEdges(...locks) {
  const edges = new Map();
  for (const lock of locks) {
    for (const [k, v] of Object.entries(lock?.packages ?? {})) {
      if (k === '') continue;
      const from = lockKeyName(k);
      if (!edges.has(from)) edges.set(from, new Set());
      for (const key of ['dependencies', 'peerDependencies', 'optionalDependencies']) {
        for (const to of Object.keys(v[key] ?? {})) edges.get(from).add(to);
      }
    }
  }
  return edges;
}

/**
 * Co se změnilo v závislostech codebase mezi dvěma stavy a jestli se dá říct,
 * KTERÝCH balíčků se to týká. Konzervativně: cokoli mimo `dependencies`,
 * `devDependencies` a lockfile = `ok: false` (funkce pak jde do needs-deploy).
 *
 * @returns `{ ok, reason, changed: Set, affected: Set }` — `affected` = změněné balíčky
 *          a všechno, co na nich (tranzitivně) závisí
 */
export function depsImpact({ pkgBefore, pkgAfter, lockBefore, lockAfter, tsconfigBefore, tsconfigAfter, coreBefore, coreAfter, localPackages = [] }) {
  const none = { changed: new Set(), affected: new Set() };
  const strip = (p) => { const { dependencies, devDependencies, ...rest } = p ?? {}; return rest; };
  if (JSON.stringify(sortKeys(strip(pkgBefore))) !== JSON.stringify(sortKeys(strip(pkgAfter)))) {
    return { ok: false, reason: 'package.json se liší mimo dependencies/devDependencies', ...none };
  }
  if ((tsconfigBefore ?? null) !== (tsconfigAfter ?? null)) return { ok: false, reason: 'tsconfig.json se liší', ...none };
  if (JSON.stringify(sortKeys(coreBefore ?? null)) !== JSON.stringify(sortKeys(coreAfter ?? null))) {
    return { ok: false, reason: 'závislosti nebo tsconfig jádra platformy se liší', ...none };
  }
  const topKeys = (l) => JSON.stringify(sortKeys({ ...l, packages: undefined, dependencies: undefined }));
  if (lockBefore && lockAfter && topKeys(lockBefore) !== topKeys(lockAfter)) {
    return { ok: false, reason: 'lockfile se liší v hlavičce (lockfileVersion/name)', ...none };
  }

  const changed = new Set();
  for (const field of ['dependencies', 'devDependencies']) {
    const a = pkgBefore?.[field] ?? {}; const b = pkgAfter?.[field] ?? {};
    for (const n of new Set([...Object.keys(a), ...Object.keys(b)])) if (a[n] !== b[n]) changed.add(n);
  }
  const ea = lockEntries(lockBefore, localPackages); const eb = lockEntries(lockAfter, localPackages);
  for (const k of new Set([...ea.keys(), ...eb.keys()])) if (ea.get(k) !== eb.get(k)) changed.add(lockKeyName(k));

  const edges = dependencyEdges(lockBefore, lockAfter);
  const reverse = new Map();
  for (const [from, tos] of edges) for (const to of tos) { if (!reverse.has(to)) reverse.set(to, new Set()); reverse.get(to).add(from); }
  const affected = new Set(changed);
  const queue = [...changed];
  while (queue.length) {
    for (const dep of reverse.get(queue.pop()) ?? []) if (!affected.has(dep)) { affected.add(dep); queue.push(dep); }
  }
  return { ok: true, reason: null, changed, affected };
}

function sortKeys(v) {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])]));
  return v;
}

// ─── rozhodnutí pro jednu funkci ───────────────────────────────────────────────

const list = (xs, n = 3) => (xs.length <= n ? xs.join(', ') : `${xs.slice(0, n).join(', ')} … (+${xs.length - n})`);

/**
 * @param name        jméno funkce
 * @param anchor      `{ hash, recCommit }` z `anchorsFromHistory`, nebo undefined
 * @param anchorFound `false`, když `recCommit` není v historii (mělké klonování, přepsaná historie)
 * @param atAnchor    `{ hash, parts }` otisk zdroje na záznamovém commitu s DNEŠNÍ deklarací, nebo undefined (funkce tam nebyla)
 * @param head        `{ hash, parts }` otisk teď
 * @param changedFiles soubory uzávěry funkce (dnes), které se mezi záznamem a HEAD změnily
 * @param deps        výsledek `depsImpact` pro codebase funkce a záznamový commit
 * @param imports     `Set` jmen balíčků, které uzávěra funkce importuje
 * @param symbolImpact FP-2: funkce `() => { affected, describe, files, unusedSummary }` — rozbor po symbolech;
 *                    volá se JEN když se otisk liší výhradně v `code` (jinak symboly nic nedokazují). Bez ní chování FP-1.
 */
export function classifyFunction({ name, anchor, anchorFound = true, atAnchor, head, changedFiles = [], deps, imports = new Set(), symbolImpact }) {
  if (!anchor) return { state: STATE.unknown, reason: 'v historii evidence nemá žádný zápis otisku' };
  if (!anchor.recCommit || !anchorFound) {
    return { state: STATE.unknown, reason: `záznamový commit ${anchor.recCommit?.slice(0, 8) ?? '?'} není v historii (unshallow the clone?)` };
  }
  const at = anchor.recCommit.slice(0, 8);
  if (!atAnchor) return { state: STATE.needs, reason: `na záznamovém commitu ${at} funkce neexistuje (přesun/nová) — nelze doložit` };
  if (atAnchor.hash !== anchor.hash) {
    return { state: STATE.needs, reason: `uložený otisk se na ${at} nereprodukuje (změněná deklarace nebo evidence ≠ commit) — nelze doložit` };
  }
  const diff = ['code', 'extra', 'codebase', 'config', 'deps'].filter((k) => atAnchor.parts[k] !== head.parts[k]);
  if (!diff.length) return { state: STATE.unknown, reason: 'části otisku sedí, ale hash ne — nekonzistence nástrojů' };
  const hard = diff.filter((k) => k !== 'deps');
  let viaSymbols = null;
  if (hard.length) {
    const onlyCode = hard.length === 1 && hard[0] === 'code';
    const impact = onlyCode && symbolImpact ? symbolImpact() : null;
    if (!impact) {
      const what = hard.includes('code') && changedFiles.length ? `kód: ${list(changedFiles)}` : hard.join('+');
      return { state: STATE.needs, reason: `změna od ${at}: ${what}${diff.includes('deps') ? ' (+závislosti)' : ''}`,
        files: hard.includes('code') ? changedFiles : [] };
    }
    if (impact.affected) {
      return { state: STATE.needs, reason: `používá změněný symbol: ${impact.describe}${diff.includes('deps') ? ' (+závislosti)' : ''}`,
        files: impact.files, hits: impact.hits };
    }
    viaSymbols = impact;
  }
  // Rozdíl (i) v `deps` — jde o to, jestli se změnilo něco, co funkce používá.
  if (diff.includes('deps')) {
    if (!deps?.ok) return { state: STATE.needs, reason: `změna závislostí nejde posoudit: ${deps?.reason ?? 'chybí rozbor'}` };
    const hit = [...imports].filter((p) => deps.affected.has(p)).sort();
    if (hit.length) return { state: STATE.needs, reason: `změněná závislost v uzávěře: ${list(hit)}` };
  }
  if (viaSymbols) {
    return { state: STATE.safeSymbol, reason: `${viaSymbols.unusedSummary}; kód funkce shodný s ${at}${diff.includes('deps') ? `; závislosti (${list([...deps.changed].sort(), 4)}) neimportuje` : ''}`,
      files: [] };
  }
  return { state: STATE.safe, reason: `jen závislosti (${list([...deps.changed].sort(), 4)}), funkce je neimportuje; kód shodný s ${at}` };
}

/** Souhrn řádků `{ state, class, codebase, reason }` pro tisk a JSON. */
export function summarize(rows) {
  const count = (pred) => rows.filter(pred).length;
  return {
    [STATE.safe]: count((r) => r.state === STATE.safe),
    [STATE.safeSymbol]: count((r) => r.state === STATE.safeSymbol),
    [STATE.needs]: count((r) => r.state === STATE.needs),
    [STATE.unknown]: count((r) => r.state === STATE.unknown),
  };
}

/** Seskupení needs-deploy po codebase a kritičnosti (pro plán nasazení po launchi). */
export function groupNeedsDeploy(rows) {
  const out = {};
  for (const r of rows.filter((x) => x.state === STATE.needs)) {
    const key = `${r.codebase}/${r.class}`;
    (out[key] ??= []).push(r.name);
  }
  return out;
}

/**
 * Které změněné soubory způsobují nejvíc needs-deploy (`{ soubor: počet funkcí }`, sestupně).
 * Pár sdílených souborů (hubů) obvykle vysvětlí většinu funkcí — stačí posoudit je, ne každou funkci zvlášť.
 */
export function hubFiles(rows) {
  const count = {};
  for (const r of rows) for (const f of r.files ?? []) count[f] = (count[f] ?? 0) + 1;
  return Object.entries(count).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
}

/**
 * Které řádky smí `--apply` zapsat. `exclude` = jména funkcí, které se NEZAPISUJÍ (zůstanou needs-deploy
 * v evidenci), i když by je rozbor označil za bezpečné. Jméno, které mezi řádky není, je chyba
 * (překlep by tiše zapsal funkci, kterou chtěl člověk vynechat).
 *
 * @returns `{ apply, skipped, unknown }` — `unknown` = jména z `exclude`, která v řádcích nejsou
 */
export function selectApplicable(rows, { symbolAware = false, exclude = [] } = {}) {
  const names = new Set(rows.map((r) => r.name));
  const unknown = [...new Set(exclude)].filter((n) => !names.has(n));
  const ex = new Set(exclude);
  const safe = rows.filter((r) => r.state === STATE.safe || (symbolAware && r.state === STATE.safeSymbol));
  return { apply: safe.filter((r) => !ex.has(r.name)), skipped: safe.filter((r) => ex.has(r.name)), unknown };
}

/** `--exclude=a,b` → `['a','b']` (prázdné hodnoty pryč; víc přepínačů se sčítá). */
export function parseExclude(argv) {
  return argv.filter((a) => a.startsWith('--exclude=')).flatMap((a) => a.slice('--exclude='.length).split(',')).map((x) => x.trim()).filter(Boolean);
}
