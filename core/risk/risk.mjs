// Ported from <upstream> scripts/ops/lib/risk.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// scripts/ops/lib/risk.mjs — P2 FRONTA-RIZIKO: riziko PR z cest ve skutečném diffu a kolize `touches`. ČISTÉ funkce (bez sítě),
// kromě loadRisk (čte deploy/risk.json). Vzory a účty jsou v deploy/risk.json, nic natvrdo.
//
// 🔴 FAIL CLOSED: chyba konfigurace, prázdný nebo divný seznam souborů, nečekaná výjimka = B. A si PR musí zasloužit.
// Riziko se nikdy neodvozuje z titulku, štítků ani popisu issue — jen ze seznamu změněných souborů (a obsahu těch, které mohou nést endpoint).
//
// POUCENI(#605): endpoint (`onCall` / `onRequest` / obálka `moduleCallable`) mimo admin byl riziko A → po zapnutí Recenzenta by šel bez review
// Chatu. PR je proto B i tehdy, když mění SOUBOR, který endpoint obsahuje (obsah v hlavě PR, ne jen cesta). Chyba čtení = B.

import { loadProjectFile, projectRoot, protectedProjectPaths } from '#core/config/index.mjs';
import { globToRegExp } from '#core/merge/conflict-allowlist.mjs';

/** Folders where the AI tools keep instructions, skills and hooks; the tools read them in subfolders too (T88l, #893). An entry may have two parts (Copilot). One source for the risk and for `ai-addon-guard`. */
export const AI_TOOL_DIRS = Object.freeze(['.claude', '.codex', '.gemini', '.agents', '.cursor', '.windsurf', '.opencode', '.github/skills']);
/** T88l (#893): the list of approved AI add-ons. Named here, not only in the config, so changing it is B in every project. */
export const APPROVED_AI_ADDONS_PATH = 'deploy/approved-ai-addons.json';

/**
 * T88h (#848): files that steer the AI in a project (instructions, building blocks, routines, tools, review checklist and its location). Always B, in every project:
 * an installed `deploy/risk.json` belongs to the project and `sync` never rewrites it, so a template entry alone would protect only new projects.
 * The bare folder names catch a symlink put in place of the folder.
 */
export const AI_CONTROL_PATHS = Object.freeze([
  '.teamwain', '.teamwain/**', ...AI_TOOL_DIRS.flatMap((d) => [d, `${d}/**`, `**/${d}`, `**/${d}/**`]),
  APPROVED_AI_ADDONS_PATH, 'SKILL.md', '**/SKILL.md',
  '.github/copilot-instructions.md', '.github/instructions', '.github/instructions/**',
  '.mcp.json', 'REVIEW.md', 'teamwain.templates.json',
  'CLAUDE.md', '**/CLAUDE.md', 'CLAUDE.local.md', '**/CLAUDE.local.md', 'AGENTS.md', '**/AGENTS.md',
  // Codex reads the override INSTEAD of AGENTS.md in the same folder.
  'AGENTS.override.md', '**/AGENTS.override.md', 'GEMINI.md', '**/GEMINI.md',
]);
// An "anywhere" glob collides with every folder in `touches` (POUCENI #832), so planning gets only the exact ones; the real diff is judged by all of them.
const PLANNED_AI_PATHS = AI_CONTROL_PATHS.filter((p) => !p.startsWith('**/'));

export function loadRisk(root = projectRoot()) {
  const cfg = loadProjectFile('risk', root);
  validateRisk(cfg);
  // Factory control files are always B, whatever the project's risk.json says (review of PR #28).
  cfg.b.paths = [...new Set([...cfg.b.paths, ...protectedProjectPaths(root), ...PLANNED_AI_PATHS])];
  return cfg;
}

export function validateRisk(cfg) {
  const b = cfg?.b;
  if (!b || !Array.isArray(b.paths) || !Array.isArray(b.accounts)) throw new Error('risk.json: chybí b.paths nebo b.accounts');
  if (b.paths.length === 0) throw new Error('risk.json: b.paths nesmí být prázdné');
  for (const p of b.paths) if (!isSafeGlob(p)) throw new Error(`risk.json: vzor „${p}“ musí být relativní cesta bez „..“`);
  for (const a of b.accounts) if (typeof a?.name !== 'string' || a.name === '') throw new Error('risk.json: každý účet v b.accounts má mít name');
  validateContentRule(b);
}

/** Pravidlo „soubor s endpointem je B“ (b.contentScope + b.contentPatterns) je nepovinné, ale když je, musí být celé a platné. */
export function validateContentRule(b) {
  if (b.contentScope === undefined && b.contentPatterns === undefined) return;
  if (!Array.isArray(b.contentScope) || b.contentScope.length === 0) throw new Error('risk.json: b.contentScope musí být neprázdný seznam vzorů cest');
  for (const p of b.contentScope) if (!isSafeGlob(p)) throw new Error(`risk.json: contentScope „${p}“ musí být relativní cesta bez „..“`);
  if (!Array.isArray(b.contentPatterns) || b.contentPatterns.length === 0) throw new Error('risk.json: b.contentPatterns musí být neprázdný seznam regulárních výrazů');
  for (const re of b.contentPatterns) {
    try { new RegExp(re); } catch { throw new Error(`risk.json: contentPatterns „${re}“ není platný regulární výraz`); }
  }
}

/** Bezpečná relativní cesta/vzor: žádné `..`, `.`, prázdné segmenty (kromě koncového `/`), zpětná lomítka, NUL, absolutní cesta ani písmeno disku. */
export function isSafeGlob(p) {
  if (typeof p !== 'string' || p.length === 0) return false;
  if (p.includes('\0') || p.includes('\\') || p.startsWith('/') || /^[A-Za-z]:/.test(p)) return false;
  const body = p.endsWith('/') ? p.slice(0, -1) : p;
  if (body === '') return false;
  return body.split('/').every((s) => s !== '' && s !== '.' && s !== '..');
}

/** Soubor, který může nést endpoint: zdrojový kód nebo stránka Astro (SSR). */
const CODE_FILE = /\.(?:[cm]?[jt]sx?|astro)$/;
/**
 * Co `tsconfig` opravdu nekompiluje a nenasadí: jen složky `__tests__` a deklarace typů. Složky `test/`, `tests/` a soubory `*.test.ts`
 * mimo `__tests__` se kompilují, takže nechráněný `onRequest` v test helper souboru mimo `__tests__` by se nasadil → čtou se jako ostatní kód.
 */
const isTestFile = (f) => /(^|\/)__tests__\//.test(f) || /\.d\.ts$/.test(f);

/** Změněné soubory, jejichž obsah se má číst (kód v rozsahu `b.contentScope`, ne testy). Volající si je předem načte (GitHub contents API na hlavě PR). */
export function contentCandidates(changedFiles, riskConfig) {
  const b = riskConfig?.b;
  if (!Array.isArray(changedFiles) || !Array.isArray(b?.contentScope) || !Array.isArray(b?.contentPatterns)) return [];
  const scope = b.contentScope.map((glob) => globToRegExp(glob));
  return [...new Set(changedFiles)].filter((f) => typeof f === 'string' && CODE_FILE.test(f) && !isTestFile(f) && scope.some((re) => re.test(f)));
}

/**
 * Obsahuje soubor endpoint (`b.contentPatterns`)? Důvody B vrací jako pole.
 * `readFile(path)` → text | null (soubor v hlavě PR není); `readBase(path)` (nepovinné) → text | null z původního stavu.
 * 🔴 FAIL CLOSED: chyba čtení, neexistující soubor bez možnosti zjistit původní obsah = B.
 */
function contentReasons(file, b, { readFile, readBase }) {
  if (typeof readFile !== 'function') return [`${file}: nebyla předána čtečka obsahu souboru z hlavy PR — nelze vyloučit endpoint (fail closed)`];
  const patterns = b.contentPatterns.map((re) => new RegExp(re));
  const hasEndpoint = (text) => patterns.some((re) => re.test(text));
  let head;
  try { head = readFile(file); } catch (err) { return [`${file}: obsah nejde přečíst (${err?.message ?? err}) — nelze vyloučit endpoint (fail closed)`]; }
  if (typeof head === 'string') {
    if (hasEndpoint(head)) return [`${file} obsahuje endpoint (onCall / onRequest / obálka callable) — změna endpointu je B`];
    if (typeof readBase !== 'function') return [];
  } else if (head !== null) {
    return [`${file}: čtečka vrátila nečekaný typ (fail closed)`];
  }
  if (typeof readBase !== 'function') return [`${file}: v hlavě PR není a původní obsah není k dispozici — nelze vyloučit, že nesl endpoint (fail closed)`];
  let base;
  try { base = readBase(file); } catch (err) { return [`${file}: původní obsah nejde přečíst (${err?.message ?? err}) — nelze vyloučit endpoint (fail closed)`]; }
  if (typeof base === 'string' && hasEndpoint(base)) return [`${file} původně obsahoval endpoint (smazán nebo přesunut) — změna endpointu je B`];
  return [];
}

/**
 * Riziko PR podle seznamu změněných cest (u přejmenování obě: původní i nová) a obsahu změněných zdrojáků s možným endpointem.
 * `functionsByAccount` = hotový seznam změněných funkcí podle účtu `{ account: [fn, …] }` (mapování funkce → soubory dělá P5).
 * `readFile` / `readBase` = čtečky obsahu souboru v hlavě PR / v původním stavu (viz contentReasons). Bez `readFile` je KAŽDÝ soubor v `b.contentScope` B
 * (pracovní strom nemusí být hlava PR, takže výchozí čtečka by pustila nový `onCall` v existujícím souboru jako A). Signaturu drží #615.
 * @returns { level: 'A' | 'B', reasons: string[] }
 */
export function classifyRisk(changedFiles, riskConfig, { functionsByAccount, readFile, readBase } = {}) {
  try {
    validateRisk(riskConfig);
    if (!Array.isArray(changedFiles) || changedFiles.length === 0) return { level: 'B', reasons: ['prázdný nebo neplatný seznam souborů (fail closed)'] };
    const reasons = [];
    // POUCENI(#1453): forbidden lists match case-insensitively, allowed ones exactly (when in doubt, the stricter path).
    // Here and not only in loadRisk: the train builds its config from the default branch without loadRisk (core/train/cli/context.mjs).
    const res = [...new Set([...riskConfig.b.paths, ...AI_CONTROL_PATHS])].map((glob) => ({ glob, re: globToRegExp(glob), ci: globToRegExp(glob, { ignoreCase: true }) }));
    const seenFolded = new Map();
    for (const f of new Set(changedFiles)) {
      if (!isSafeGlob(f) || /[*?]/.test(f)) { reasons.push(`nečekaná cesta „${String(f)}“ (fail closed)`); continue; }
      const hit = res.find((r) => r.ci.test(f));
      if (hit) {
        reasons.push(`${f} patří mezi citlivé cesty (${hit.glob})`);
        if (!hit.re.test(f)) reasons.push(`cesta se liší jen velikostí písmen (${f})`);
      }
      const folded = f.toLowerCase();
      if (seenFolded.has(folded)) reasons.push(`cesta se liší jen velikostí písmen (${f})`);
      else seenFolded.set(folded, f);
    }
    if (riskConfig.b.contentPatterns) {
      for (const f of contentCandidates(changedFiles, riskConfig)) {
        if (reasons.some((r) => r.startsWith(`${f} `))) continue; // už je B podle cesty
        reasons.push(...contentReasons(f, riskConfig.b, { readFile, readBase }));
      }
    }
    if (functionsByAccount !== undefined) {
      if (functionsByAccount === null || typeof functionsByAccount !== 'object' || Array.isArray(functionsByAccount)) {
        reasons.push('functionsByAccount nemá tvar { účet: [funkce] } (fail closed)');
      } else {
        for (const { name } of riskConfig.b.accounts) {
          const fns = functionsByAccount[name];
          if (fns === undefined) continue;
          if (!Array.isArray(fns)) { reasons.push(`functionsByAccount.${name} není seznam (fail closed)`); continue; }
          if (fns.length > 0) reasons.push(`mění funkci účtu ${name}: ${fns.join(', ')}`);
        }
      }
    }
    return reasons.length > 0 ? { level: 'B', reasons } : { level: 'A', reasons: [`žádná z ${new Set(changedFiles).size} cest není citlivá`] };
  } catch (err) {
    return { level: 'B', reasons: [`chyba klasifikace: ${err?.message ?? err} (fail closed)`] };
  }
}

// ── Kolize `touches` ────────────────────────────────────────────────────────────────────────────────────────────────────────

const hasWild = (p) => /[*?]/.test(p);
/** Literální začátek vzoru (před první hvězdičkou / otazníkem). */
const literalPrefix = (p) => p.slice(0, p.search(/[*?]/) === -1 ? p.length : p.search(/[*?]/));
const trimSlash = (p) => (p.endsWith('/') ? p.slice(0, -1) : p);

/**
 * Kolidují dva záznamy `touches`? Soubor = sám sebe i složka = vše pod ní; glob se shoduje přes `globToRegExp`,
 * dva globy se porovnají podle literálního začátku (konzervativně: shoda začátků = kolize).
 */
export function entriesCollide(a, b, { ignoreCase = false } = {}) {
  const fold = (v) => (ignoreCase ? v.toLowerCase() : v);
  const x = fold(trimSlash(a));
  const y = fold(trimSlash(b));
  if (!hasWild(x) && !hasWild(y)) return x === y || x.startsWith(`${y}/`) || y.startsWith(`${x}/`);
  if (hasWild(x) && hasWild(y)) {
    const px = literalPrefix(x);
    const py = literalPrefix(y);
    return px.startsWith(py) || py.startsWith(px);
  }
  const [lit, glob] = hasWild(x) ? [y, x] : [x, y];
  const gp = literalPrefix(glob);
  return globToRegExp(glob, { ignoreCase }).test(lit) || gp.startsWith(`${lit}/`) || globReachesUnder(glob, lit);
}

/**
 * Může glob zasáhnout nějakou cestu POD složkou `lit` (nebo je `lit` předek toho, co glob zasahuje)? Po segmentech:
 * `**` = ano; segment s hvězdičkou musí sedět na segment `lit`; vyčerpaný `lit` = ano (složka může obsahovat shodu).
 * Konzervativní (fail closed), ale `scripts/ops/*.mjs` × `scripts/ops/lib/a.mjs` je správně false.
 */
function globReachesUnder(glob, lit) {
  const g = glob.split('/');
  const l = lit.split('/');
  for (let i = 0; i < g.length; i += 1) {
    if (i >= l.length || g[i] === '**') return true;
    if (g[i] === l[i]) continue;
    if (!hasWild(g[i]) || !globToRegExp(g[i]).test(l[i])) return false;
  }
  return true;
}

/**
 * Implicit `touches`: rules "a change of path `when` also bundles files `add` that are not in `touches`".
 * Upstream keeps the array empty since DLUH-135 step 4 (the core tarball is no longer committed); the mechanism stays.
 */
export const IMPLIED_TOUCHES = [];

/** Paths a task with the given `touches` actually changes on top (planning only gets stricter). */
export function impliedTouches(list) {
  const out = [];
  for (const rule of IMPLIED_TOUCHES) {
    if ((list ?? []).some((t) => entriesCollide(t, rule.when))) for (const p of rule.add) if (!out.includes(p)) out.push(p);
  }
  return out;
}

/**
 * Do two `touches` sets collide? `sharedA` / `sharedB` are "one file per entry" paths that do not count. An empty set does not collide (runnable checks that).
 * Implied paths (`impliedTouches`) are added after `shared:` is applied, so `shared:` never unblocks a bundled file.
 */
export function touchesCollide(a, b, { sharedA = [], sharedB = [] } = {}) {
  const skip = new Set([...sharedA, ...sharedB].map(trimSlash));
  const xs = [...a.filter((p) => !skip.has(trimSlash(p))), ...impliedTouches(a)];
  const ys = [...b.filter((p) => !skip.has(trimSlash(p))), ...impliedTouches(b)];
  const hits = [];
  for (const x of xs) for (const y of ys) if (entriesCollide(x, y)) hits.push(x === y ? x : `${x} ↔ ${y}`);
  return hits;
}

/**
 * Cesty z `touches`, které Implementátor bere jen jako Opus s `N` od Dispečera (`limits.day.forbiddenTouches`, Recenzent B #756, #999).
 * Fail closed jako `sensitiveTouches`: soubor = shoda se vzorem, složka/glob/cesta bez přípony = překryv s kterýmkoli vzorem;
 * navíc každý záznam s posledním segmentem `CLAUDE.md` (i nový, v jakékoli složce).
 * POUCENI(#1255): matching ignores letter case (Windows/macOS FS) — `Scripts/IAM/x.mjs` is the same file as `scripts/iam/x.mjs`.
 */
export function forbiddenTouches(touches, patterns = []) {
  const isFile = (t) => !/[*?]/.test(t) && !t.endsWith('/');
  const hasExt = (t) => /[^/]\.[A-Za-z0-9]+$/.test(t);
  const hits = [];
  for (const raw of touches ?? []) {
    const t = String(raw).trim().replace(/^\+/, '').replace(/\\/g, '/').replace(/\/{2,}/g, '/').replace(/^(\.\/)+/, '');
    const asFile = isFile(t) ? patterns.find((g) => globToRegExp(g, { ignoreCase: true }).test(t)) : undefined;
    const asDir = !isFile(t) || !hasExt(t) ? patterns.find((g) => entriesCollide(t, g, { ignoreCase: true })) : undefined;
    // POUCENI(#832): CLAUDE.md se hlídá podle jména souboru, ne vzorem `**/CLAUDE.md` — ten se překrývá s každou složkou
    // (entriesCollide) a zakázal by skoro každé `…/**`. Seznam existujících souborů je ve vzorech, tohle chytí i nový CLAUDE.md.
    const byName = t.split('/').pop().toLowerCase() === 'claude.md' ? 'CLAUDE.md' : undefined;
    const g = asFile ?? asDir ?? byName;
    if (g) hits.push(`${t} (${g})`);
  }
  return hits;
}
