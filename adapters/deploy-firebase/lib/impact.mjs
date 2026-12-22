// Ported from <upstream> scripts/deploy/lib/impact.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// scripts/deploy/lib/impact.mjs
//
// Používá funkce některý ZMĚNĚNÝ symbol? (FP-2) — dosah z kořene funkce přes importy po symbolech.
//
// Vstup je abstraktní (texty a resolvery), takže se dá testovat na syntetice bez disku a gitu:
//   readAfter(file)   text souboru dnes (HEAD)
//   readBefore(file)  text souboru na záznamovém commitu, nebo null (tam nebyl)
//   changed           Set souborů, které se mezi záznamem a HEAD liší (ostatní jsou shodné → nečtou se)
//   resolve(from, spec) soubor, na který import míří, nebo null (balíček z node_modules, builtin)
//
// Modelování běhu (CommonJS výstup `tsc`):
//   • načtení souboru provede jeho `effects` a načte moduly z `loads` (import použitý ve value pozici,
//     `import './x'`, re-exporty, `require`) — tohle se děje vždy, i když z modulu nikdo nic nebere
//   • symbol je dosažený, když na něj vede odkaz z dosaženého symbolu, z efektu načteného souboru,
//     nebo z jádra `index.ts` (jeho text bez `export … from` je v otisku KAŽDÉ funkce)
//   • typy (`runtime: false`) se při překladu ztratí → nic nenačítají a jejich změna se nepočítá
//
// 🔴 Nejistota = „používá“: import `* as`, `require` s neznámým cílem, nenalezený export, soubor,
// který nejde rozebrat, nový soubor v dosahu, nově načítaný modul s efekty, nerozřešený relativní import → hit.

import { diffModule, parseModule } from './symbols.mjs';

const TS_RE = /\.ts$/;
const norm = (t) => (t.charCodeAt(0) === 0xfeff ? t.slice(1) : t).replace(/\r\n/g, '\n');
const canonicalJson = (t) => { try { return JSON.stringify(JSON.parse(norm(t)), (k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map((x) => [x, v[x]])) : v)); } catch { return norm(t); } };

/**
 * @param entry      `{ file, name }` — soubor `index.ts` a exportované jméno funkce
 * @returns `{ affected, hits: [{ file, symbol, why }] }`
 */
export function analyzeImpact({ ts, entry, readAfter, readBefore, changed, resolve }) {
  const afterCache = new Map(); const beforeCache = new Map();
  const getMod = (file) => {
    if (!TS_RE.test(file)) return null;
    if (!afterCache.has(file)) {
      const t = readAfter(file);
      afterCache.set(file, t == null ? null : parseModule(ts, t, file));
    }
    return afterCache.get(file);
  };
  const getBefore = (file) => {
    if (!beforeCache.has(file)) {
      const t = readBefore(file);
      beforeCache.set(file, t == null ? null : (TS_RE.test(file) ? parseModule(ts, t, file) : t));
    }
    return beforeCache.get(file);
  };

  const hits = []; const hitKeys = new Set();
  // `cur` = uzel, ze kterého se právě jde dál; `parents` z něj dělá řetěz „proč je tohle v dosahu“ (--explain).
  let cur = 'kořen'; const parents = new Map();
  const hit = (file, symbol, why) => { const k = `${file}|${symbol}|${why}`; if (!hitKeys.has(k)) { hitKeys.add(k); hits.push({ file, symbol, why, via: cur }); } };

  const seen = new Set();
  const once = (key) => { if (seen.has(key)) return false; seen.add(key); parents.set(key, cur); return true; };
  const inCtx = (key, fn) => { const prev = cur; cur = key; try { return fn(); } finally { cur = prev; } };
  const tsTarget = (from, spec) => { const t = resolve(from, spec); return t ?? null; };
  // POUCENI(#1992): nerozřešený RELATIVNÍ import není balíček z node_modules — tichý `return` skryl změnu jeho cíle
  // (`./types.js`, chybějící generovaný soubor). Pro cestu, po které se cíl načte nebo použije: nejistota = zásah.
  const useTarget = (from, spec, symbol) => { const t = tsTarget(from, spec); if (!t && spec.startsWith('.')) hit(from, symbol, 'cíl relativního importu nejde určit'); return t; };

  // Má modul (tranzitivně) něco, co se při načtení vykoná? Pro „nově načítaný“ modul.
  const effectCache = new Map();
  const hasEffectsDeep = (file, stack = new Set()) => {
    if (effectCache.has(file)) return effectCache.get(file);
    if (stack.has(file)) return false;
    const m = getMod(file);
    if (!m) { effectCache.set(file, !TS_RE.test(file) ? false : true); return effectCache.get(file); }   // nečitelný .ts = nejistota
    stack.add(file);
    let r = m.effects.length > 0 || m.dynamicLoad;
    for (const spec of m.loads) { if (r) break; const t = tsTarget(file, spec); if (t && hasEffectsDeep(t, stack)) r = true; }
    stack.delete(file);
    effectCache.set(file, r);
    return r;
  };

  // Jádro `index.ts`: re-exporty nepatří do otisku funkce (jinak by ji měnila každá jiná funkce) — načte se
  // jen to, co index importuje kvůli inicializaci (side-effect import nebo import použitý ve value pozici).
  const reexportsOf = (m) => new Set([...m.stars, ...[...m.exports.values()].filter((x) => x.kind === 'from').map((x) => x.spec)]);
  const initSpecsOf = (m) => new Set([...m.sideImports, ...[...m.imports.values()].filter((i) => !i.typeOnly).map((i) => i.spec)]);

  function loadFile(file, { skipReexports = false } = {}) {
    const key = `load|${file}|${skipReexports}`;
    if (!once(key)) return;
    inCtx(key, () => loadBody(file, skipReexports));
  }

  function loadBody(file, skipReexports) {
    if (!TS_RE.test(file)) {                                             // JSON apod.
      if (changed.has(file)) {
        const b = getBefore(file); const a = readAfter(file);
        if (b == null) hit(file, '*', 'nový soubor v dosahu');
        else if (canonicalJson(b) !== canonicalJson(a ?? '')) hit(file, '*', 'změněná data');
      }
      return;
    }
    const m = getMod(file);
    if (!m) { hit(file, '*', 'soubor nejde rozebrat'); return; }
    if (changed.has(file)) {
      const b = getBefore(file);
      if (!b) { if (hasEffectsDeep(file)) hit(file, '*', 'nový soubor s kódem při načtení'); }   // čistý nový soubor je inertní, dokud ho něco nepoužije
      else {
        const d = diffModule(b, m);
        if (d.effects) hit(file, '*', 'změna kódu, který se vykoná při načtení souboru');
        const loadsOf = (x) => (skipReexports ? x.loads.filter((spec) => initSpecsOf(x).has(spec) || !reexportsOf(x).has(spec)) : x.loads);
        if (JSON.stringify(loadsOf(b)) !== JSON.stringify(loadsOf(m))) {
          const before = new Set(loadsOf(b)); const after = new Set(loadsOf(m));
          for (const spec of new Set([...before, ...after])) {
            if (before.has(spec) && after.has(spec)) continue;
            const t = tsTarget(file, spec);
            if (t === null) { if (!spec.startsWith('.')) hit(file, spec, 'změna načítaného balíčku'); else hit(file, spec, 'změna načítaného modulu (cíl nejde určit)'); }
            else if (hasEffectsDeep(t)) hit(file, spec, `${after.has(spec) ? 'nově načítaný' : 'přestal se načítat'} modul s kódem při načtení`);
          }
        }
      }
    }
    if (m.dynamicLoad) hit(file, '*', 'require/dynamic import s neznámým cílem');
    for (const e of m.effects) { e.refs.forEach((r) => local(file, r)); e.reqs.forEach((r) => requireAll(file, r)); }
    for (const spec of m.loads) {
      if (skipReexports && reexportsOf(m).has(spec) && !initSpecsOf(m).has(spec)) continue;
      const t = useTarget(file, spec, spec);
      if (t) loadFile(t);
    }
  }

  function requireAll(file, spec) {
    const t = useTarget(file, spec, spec);
    if (t) allOf(t);
  }

  function allOf(file) {
    const key = `all|${file}`;
    if (!once(key)) return;
    inCtx(key, () => allBody(file));
  }

  function allBody(file) {
    loadFile(file);
    const m = getMod(file);
    if (!m) return;
    for (const [n, s] of m.symbols) if (s.runtime) local(file, n);
    for (const spec of m.loads) { const t = tsTarget(file, spec); if (t) allOf(t); }
  }

  function local(file, name) {
    const m = getMod(file);
    if (!m) return;
    const sym = m.symbols.get(name);
    const imp = m.imports.get(name);
    if (!sym && !imp) return;                                            // globální jméno nebo lokální proměnná
    const key = `local|${file}|${name}`;
    if (!once(key)) return;
    inCtx(key, () => localBody(file, name, m, sym, imp));
  }

  function localBody(file, name, m, sym, imp) {
    if (sym) {
      if (!sym.runtime) return;
      if (changed.has(file)) {
        const b = getBefore(file);
        const bs = b?.symbols.get(name);
        if (!b || !bs || bs.sig !== sym.sig || !bs.runtime) hit(file, name, 'změněný symbol');
      }
      if (sym.dynamic) hit(file, name, 'require/dynamic import s neznámým cílem');
      sym.refs.forEach((r) => local(file, r));
      sym.reqs.forEach((r) => requireAll(file, r));
      return;
    }
    if (imp.typeOnly) return;
    if (changed.has(file)) {
      const b = getBefore(file);
      const bi = b?.imports.get(name);
      if (!b || JSON.stringify(bi ?? null) !== JSON.stringify(imp)) hit(file, `import ${name}`, 'změněný import');
    }
    const t = useTarget(file, imp.spec, `import ${name}`);
    if (!t) return;                                                      // balíček z node_modules (relativní = zásah výš)
    loadFile(t);
    if (!TS_RE.test(t)) return;
    if (imp.imported === '*') allOf(t); else exportOf(t, imp.imported);
  }

  const exportsName = (file, name, stack = new Set()) => {
    if (stack.has(file)) return false;
    const m = getMod(file);
    if (!m) return false;
    if (m.exports.has(name)) return true;
    stack.add(file);
    const r = m.stars.some((spec) => { const t = tsTarget(file, spec); return t ? exportsName(t, name, stack) : false; });
    stack.delete(file);
    return r;
  };

  function exportOf(file, name) {
    const key = `export|${file}|${name}`;
    if (!once(key)) return;
    inCtx(key, () => exportBody(file, name));
  }

  function exportBody(file, name) {
    const m = getMod(file);
    if (!m) return;
    const e = m.exports.get(name);
    if (e) {
      if (changed.has(file)) {
        const b = getBefore(file);
        if (!b || JSON.stringify(b.exports.get(name) ?? null) !== JSON.stringify(e)) hit(file, `export ${name}`, 'změněný export');
      }
      if (e.kind === 'local') { local(file, e.local); return; }
      const t = useTarget(file, e.spec, `export ${name}`);
      if (!t) return;
      if (!TS_RE.test(t)) { loadFile(t); return; }
      if (e.orig === '*') allOf(t); else exportOf(t, e.orig);
      return;
    }
    let found = false;
    for (const spec of m.stars) {
      const t = tsTarget(file, spec);
      if (t && exportsName(t, name)) { found = true; exportOf(t, name); }
    }
    if (!found) allOf(file);                                             // jméno nenalezeno → konzervativně celý soubor
  }

  // ── kořeny ────────────────────────────────────────────────────────────────────────────
  // 1) jádro `index.ts`: všechno kromě `export … from` je v otisku každé funkce
  const idx = getMod(entry.file);
  if (!idx) hit(entry.file, '*', 'index.ts nejde rozebrat');
  else {
    loadFile(entry.file, { skipReexports: true });
    for (const [n, s] of idx.symbols) if (s.runtime) local(entry.file, n);
  }
  // 2) kořen funkce: její export z `index.ts`
  exportOf(entry.file, entry.name);

  /** Řetěz uzlů od kořene k místu zásahu (nejnovější poslední). */
  const explain = (h) => { const out = []; let k = h.via; while (k && k !== 'kořen' && out.length < 40) { out.push(k); k = parents.get(k); } return out.reverse(); };
  return { affected: hits.length > 0, hits, explain };
}

/** Čitelný popis dopadu pro důvod v tabulce: „symbol X (soubor), …“. */
export function describeHits(hits, rel = (f) => f, n = 3) {
  const items = hits.map((h) => (h.symbol === '*' ? `${rel(h.file)} (${h.why})` : `${h.symbol} (${rel(h.file)}${h.why === 'změněný symbol' ? '' : `: ${h.why}`})`));
  const uniq = [...new Set(items)];
  return uniq.length <= n ? uniq.join(', ') : `${uniq.slice(0, n).join(', ')} … (+${uniq.length - n})`;
}
