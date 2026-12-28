// Ported from <upstream> scripts/release/lib/gate-risk.mjs @ a323f90beacd3515ab2185e7d936e8ce78f4dec2 (UPSTREAM.md)
// scripts/release/lib/gate-risk.mjs — třída PR pro bránu kapitána (TRAIN-FAST-1). ČISTÉ funkce, bez sítě a bez disku
// (kromě loadGateRisk). Vzory jsou v deploy/gate-risk.json.
//
// PROČ: každý PR v kapitánovi trval ~12 min bez ohledu na velikost (jest funkcí ~5,5 min, test:rules s emulátorem ~3 min).
// PR, který mění jen dokumentaci, ale žádný z těch dvou kroků nemůže rozbít — až na dokumenty, které jest čte (viz codeCoupled).
//
// 🔴 FAIL CLOSED: `docs` je výjimka, kterou si PR musí zasloužit KAŽDÝM souborem. Prázdný seznam, divná cesta, soubor bez
// známé přípony, soubor ze seznamu codeCoupled, chyba čtení konfigurace → `code`, tedy plná brána jako dřív.
// Třída se nikdy neodvozuje z titulku, štítků ani popisu PR (to autor PR ovlivní jedním řádkem) — jen ze seznamu souborů.

import { loadProjectFile, projectRoot } from '#core/config/index.mjs';

/** Načte a zvaliduje konfiguraci. Vyhodí chybu při jakékoli nesrovnalosti (volající ji bere jako `code`). */
export function loadGateRisk(root = projectRoot()) {
  const cfg = loadProjectFile('gateRisk', root);
  validateGateRisk(cfg);
  return cfg;
}

export function validateGateRisk(cfg) {
  const d = cfg?.docs;
  const strings = (a) => Array.isArray(a) && a.every((s) => typeof s === 'string' && s.length > 0);
  if (!d || !strings(d.prefixes) || !strings(d.extensions) || !strings(d.rootFiles) || !strings(d.codeCoupled)) throw new Error('gate-risk.json: chybí docs.prefixes/extensions/rootFiles/codeCoupled');
  if (d.prefixes.length === 0 || d.extensions.length === 0) throw new Error('gate-risk.json: prefixes a extensions nesmí být prázdné');
  for (const p of d.prefixes) if (!p.endsWith('/') || p.startsWith('/') || p.includes('..')) throw new Error(`gate-risk.json: prefix „${p}“ musí končit / a být relativní`);
  for (const e of d.extensions) if (!/^\.[a-z0-9]+$/.test(e)) throw new Error(`gate-risk.json: přípona „${e}“ musí být malými písmeny s tečkou`);
  for (const f of d.rootFiles) if (f.includes('/')) throw new Error(`gate-risk.json: rootFiles „${f}“ nesmí obsahovat /`);
  // Volitelné prefixy, pod kterými je dokumentací JEN markdown (např. pravidla agentů v .claude/rules/; .claude/skills|routines|hooks zůstávají kód).
  if (d.mdOnlyPrefixes !== undefined) {
    if (!strings(d.mdOnlyPrefixes)) throw new Error('gate-risk.json: docs.mdOnlyPrefixes musí být seznam řetězců');
    for (const p of d.mdOnlyPrefixes) if (!p.endsWith('/') || p.startsWith('/') || p.includes('..')) throw new Error(`gate-risk.json: mdOnlyPrefix „${p}“ musí končit / a být relativní`);
  }
  // Přesné „výjimky z docs“ musí ležet pod docs prefixem, jinak jsou zbytečné a matoucí.
  for (const f of d.codeCoupled) if (!d.prefixes.some((p) => f.startsWith(p))) throw new Error(`gate-risk.json: codeCoupled „${f}“ neleží pod žádným docs prefixem`);
}

/** Bezpečná relativní cesta v repu: žádné `..`, `.`, prázdné segmenty, zpětná lomítka, NUL ani absolutní cesta. */
export function isSafePath(p) {
  if (typeof p !== 'string' || p.length === 0) return false;
  if (p.includes('\0') || p.includes('\\') || p.startsWith('/')) return false;
  return p.split('/').every((s) => s !== '' && s !== '.' && s !== '..');
}

/** Letter case and look-alike letters do not hide a name: a Windows / macOS disk opens the same file (T88l, #893; shared with `ai-addon-guard`). */
export const foldName = (s) => s.normalize('NFKC').toLowerCase();

/** Je tenhle JEDEN soubor dokumentace, která nemůže ovlivnit jest ani test:rules? */
export function isDocsPath(p, cfg) {
  if (!isSafePath(p)) return false;
  const d = cfg.docs;
  if (d.codeCoupled.includes(p)) return false;
  if (!p.includes('/')) return d.rootFiles.includes(p);
  const mdOnly = (d.mdOnlyPrefixes ?? []).some((pre) => p.startsWith(pre));
  if (!mdOnly && !d.prefixes.some((pre) => p.startsWith(pre))) return false;
  // Přípona z názvu souboru; bez přípony (LICENSE, .gitkeep) nebo neznámá (js, ts, mjs, sh, yml…) = kód. Velikost písmen se nesjednocuje:
  // `README.MD` je pro bránu neznámý soubor, ne dokumentace.
  const base = p.slice(p.lastIndexOf('/') + 1);
  if (foldName(base) === 'skill.md') return false; // T88l (#893): an AI add-on, not documentation; the docs class would skip `ai-addon-guard`
  const dot = base.lastIndexOf('.');
  if (dot <= 0) return false;
  const ext = base.slice(dot);
  return mdOnly ? ext === '.md' : d.extensions.includes(ext);
}

/**
 * Třída PR podle seznamu změněných cest (u přejmenování obě: původní i nová).
 * @returns { kind: 'docs' | 'code', reason: string, offending: string[] }
 */
export function classifyFiles(files, cfg) {
  if (!Array.isArray(files) || files.length === 0) return { kind: 'code', reason: 'prázdný nebo neplatný seznam souborů', offending: [] };
  const offending = [...new Set(files.filter((f) => !isDocsPath(f, cfg)).map(String))];
  if (offending.length > 0) {
    const shown = offending.slice(0, 5).join(', ');
    return { kind: 'code', reason: `${offending.length} z ${files.length} souborů není čistá dokumentace (např. ${shown}${offending.length > 5 ? ', …' : ''})`, offending };
  }
  return { kind: 'docs', reason: `všech ${files.length} souborů je čistá dokumentace`, offending: [] };
}

/** Cesty ze seznamu souborů GitHub API (`GET /pulls/:n/files`): filename i previous_filename. */
export function pathsFromApiFiles(apiFiles) {
  const out = [];
  for (const f of apiFiles) {
    out.push(f?.filename);
    if (f?.previous_filename !== undefined && f?.previous_filename !== null) out.push(f.previous_filename);
  }
  return out;
}

/** GitHub vrací nejvýš 3000 souborů PR; víc nebo nesedící počet = seznam je neúplný, takže `code`. */
export const API_FILE_LIMIT = 3000;

/**
 * Cesty PR z `GET /pulls/:n` a `GET /pulls/:n/files`, nebo chyba (volající ji bere jako `code`):
 * hlavička PR musí být ta, kterou má brána vidět, a seznam souborů musí být úplný.
 */
export function pathsFromPull(pull, apiFiles, sha) {
  if (sha && pull?.head?.sha !== sha) throw new Error(`hlavička PR se změnila (${String(sha).slice(0, 8)} → ${String(pull?.head?.sha).slice(0, 8)})`);
  if (!Number.isInteger(pull?.changed_files) || pull.changed_files >= API_FILE_LIMIT) throw new Error(`PR hlásí ${pull?.changed_files} změněných souborů — seznam z API by mohl být neúplný`);
  if (!Array.isArray(apiFiles) || apiFiles.length !== pull.changed_files) throw new Error(`API vrátilo ${apiFiles?.length} souborů, PR jich má ${pull.changed_files}`);
  return pathsFromApiFiles(apiFiles);
}

// ── P4 BRANA-RYCHLE: výběr částí brány podle zasažených oblastí ─────────────────────────────────────────────────
// Oblasti, sdílené cesty a mapa „kontrola → oblasti“ jsou v deploy/gate-risk.json (`areas`). Čistá funkce, žádné importy navíc.
// 🔴 FAIL CLOSED: prázdný seznam, chyba konfigurace, nebezpečná nebo neznámá cesta, sdílená cesta → `all: true` (plná sada).
// Klasifikace docs/code (classifyFiles) na tomhle nezávisí: chybná sekce `areas` ji nerozbije.

// Glob → RegExp: dvě hvězdy = cokoli včetně lomítka, dvě hvězdy s lomítkem = žádný nebo víc adresářů, jedna hvězda = cokoli kromě lomítka. Jiné znaky doslova.
export function globToRegExp(glob) {
  let re = '';
  for (let i = 0; i < glob.length;) {
    if (glob.startsWith('**/', i)) { re += '(?:.*/)?'; i += 3; }
    else if (glob.startsWith('**', i)) { re += '.*'; i += 2; }
    else if (glob[i] === '*') { re += '[^/]*'; i += 1; }
    else { re += glob[i].replace(/[.+?^${}()|[\]\\]/g, '\\$&'); i += 1; }
  }
  return new RegExp(`^${re}$`);
}

export const matchesGlob = (p, glob) => globToRegExp(glob).test(p);

/** Vyhodí chybu při jakékoli nesrovnalosti sekce `areas` (volající `selectChecks` ji bere jako `all: true`). */
export function validateAreas(cfg) {
  const a = cfg?.areas;
  const globs = (v) => Array.isArray(v) && v.length > 0 && v.every((g) => typeof g === 'string' && g.length > 0 && !g.startsWith('/') && !g.includes('\\') && !g.includes('..'));
  if (!a || typeof a !== 'object') throw new Error('gate-risk.json: chybí sekce areas');
  if (!globs(a.shared)) throw new Error('gate-risk.json: areas.shared musí být neprázdný seznam globů');
  if (!a.paths || typeof a.paths !== 'object' || Array.isArray(a.paths)) throw new Error('gate-risk.json: chybí areas.paths');
  const names = Object.keys(a.paths);
  if (names.length === 0) throw new Error('gate-risk.json: areas.paths je prázdné');
  for (const n of names) {
    if (!/^[a-z][a-z0-9-]*$/.test(n) || n === 'all' || n === 'shared') throw new Error(`gate-risk.json: neplatné jméno oblasti „${n}“`);
    if (!globs(a.paths[n])) throw new Error(`gate-risk.json: oblast „${n}“ musí mít aspoň jeden glob`);
  }
  if (!a.checks || typeof a.checks !== 'object' || Array.isArray(a.checks)) throw new Error('gate-risk.json: chybí areas.checks');
  for (const [check, req] of Object.entries(a.checks)) {
    if (!Array.isArray(req) || req.length === 0) throw new Error(`gate-risk.json: kontrola „${check}“ nemá žádnou oblast`);
    for (const r of req) if (r !== '*' && !names.includes(r)) throw new Error(`gate-risk.json: kontrola „${check}“ odkazuje na neznámou oblast „${r}“`);
  }
}

/** Kontroly, které vyžaduje některá z `areas` (nebo `*`); `areas === null` = všechny. Pořadí jako v konfiguraci. */
export function checksForAreas(cfg, areas) {
  return Object.entries(cfg.areas.checks).filter(([, req]) => areas === null || req.includes('*') || req.some((r) => areas.includes(r))).map(([n]) => n);
}

/**
 * Které části brány pustit pro daný seznam změněných cest (u přejmenování obě cesty).
 * @returns { all: boolean, areas: string[], checks: string[], reasons: string[] }
 */
export function selectChecks(files, cfg) {
  const fail = (reason) => {
    let areas = [];
    let checks = [];
    try { validateAreas(cfg); areas = Object.keys(cfg.areas.paths); checks = checksForAreas(cfg, null); } catch { /* rozbitá konfigurace: prázdné seznamy, all zůstává true */ }
    return { all: true, areas, checks, reasons: [reason] };
  };
  try { validateAreas(cfg); } catch (err) { return fail(`konfigurace oblastí: ${String(err.message).split('\n')[0]}`); }
  if (!Array.isArray(files) || files.length === 0) return fail('prázdný nebo neplatný seznam souborů');
  const shared = cfg.areas.shared.map(globToRegExp);
  const paths = Object.entries(cfg.areas.paths).filter(([n]) => n !== 'docs').map(([n, gs]) => [n, gs.map(globToRegExp)]);
  const hit = new Set();
  // docs.codeCoupledArea names the area whose tests read the codeCoupled documents (default `functions`, the previous behaviour).
  // Default name missing from areas.paths = the project has no such area, nothing is coupled; an explicit name missing there is a config error (all = true).
  // Own keys only (no prototype names like "toString"), never "docs"; a coupled document without a resolvable area = all checks (fail closed, as upstream).
  const explicitArea = cfg.docs?.codeCoupledArea;
  const isArea = (a) => typeof a === 'string' && a !== 'docs' && Object.hasOwn(cfg.areas.paths, a);
  if (explicitArea !== undefined && !isArea(explicitArea)) return fail(`docs.codeCoupledArea „${explicitArea}“ není oblast z areas.paths`);
  const coupledArea = explicitArea ?? (isArea('functions') ? 'functions' : null);
  for (const f of files) {
    if (!isSafePath(f)) return fail(`nebezpečná nebo neplatná cesta: ${JSON.stringify(f)}`);
    if (shared.some((re) => re.test(f))) return fail(`sdílená cesta: ${f}`);
    if (cfg.docs?.codeCoupled?.includes(f)) { if (!coupledArea) return fail(`dokument ${f} čtou testy kódu, ale oblast kódu nejde určit (docs.codeCoupledArea)`); hit.add('docs'); hit.add(coupledArea); continue; } // document read by the tests of `coupledArea`
    if (isDocsPath(f, cfg)) { hit.add('docs'); continue; }
    const areas = paths.filter(([, res]) => res.some((re) => re.test(f))).map(([n]) => n);
    if (areas.length === 0) return fail(`cesta nepatří žádné oblasti: ${f}`);
    for (const n of areas) hit.add(n);
  }
  for (const n of hit) if (!Object.hasOwn(cfg.areas.paths, n)) return fail(`oblast „${n}“ chybí v areas.paths`);
  const areas = Object.keys(cfg.areas.paths).filter((n) => hit.has(n));
  return { all: false, areas, checks: checksForAreas(cfg, areas), reasons: [`oblasti: ${areas.join(', ')}`] };
}
