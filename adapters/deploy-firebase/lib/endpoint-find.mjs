// Ported from <upstream> scripts/security/lib/endpoints.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// adapters/deploy-firebase/lib/endpoint-find.mjs - finds HTTP endpoints in a source and decides whether a GUARD that enforces something is CALLED in them. Pure functions.
// ČISTÉ funkce (text dovnitř, nálezy ven). Čtení souborů a registr jsou jinde (endpoint-scan.mjs, endpoint-registry.mjs).
//
// CO JE ENDPOINT: volání `onCall(` / `onCall<…>(` / `onRequest(` (i `https.onRequest(`, alias `import { onRequest as r }`,
// `const f = https.onRequest; f(…)`, `const { onRequest: r } = …`), volání tovární funkce ze seznamu `endpointFactories`
// (`toolsHttp`, `humanToolsHttp`: chrání je vlastní vrstva, proto musí být v registru) a volání obálky ze seznamu `guardWrappers`
// (`moduleCallable*`, `moduleHttp`: přístup ověřuje obálka). Triggery (`onSchedule`, `onDocument*`, Pub/Sub) HTTP nejsou → mimo.
//
// 🔴 NEROZPOZNANÉ POUŽITÍ = ČERVENÁ: jakýkoli výskyt `onCall`/`onRequest` (nebo jejich aliasu či tovární funkce), který není import,
// volání ani rozpoznané přiřazení aliasu, je nález `problems` (soubor lze obejít skrytím endpointu). Stejně tak soubor, který
// onCall/onRequest/tovární funkci importuje, ale sken v něm nenašel žádný endpoint.
//
// CHRÁNĚNÝ = v textu endpointu je volání strážce ze seznamu `guards`, které NĚCO VYNUCUJE:
//   • je na nejvyšší úrovni těla handleru (ne ve vnořené funkci, `try`, smyčce); jen `if`/`else` se strážcem v OBOU větvích projde,
//   • asynchronní strážce (`gate`, `requireAuth`, …) je s `await` (bez něj je to nevyhodnocený Promise),
//   • strážce, který jen vrací výsledek (`resultGuards`: `verifyServiceApiKey`), má výsledek v proměnné a `if (!x.ok)` vede na `return`/`throw`,
//   • strážce obálky (`returnGuards`: `runEnvelope`) je vracený (`return runEnvelope(…)` / tělo šipky),
//   • PŘED strážcem není první práce (Firestore, `fetch`, LLM, e-mail).
// ⚠️ Co sken NEVIDÍ: strážce schovaný v pomocné funkci mimo endpoint, správnost samotného strážce, klíč rozdělený do více řetězců.

import { stripCode, lineOf } from './endpoint-strip.mjs';
import { matchClose, callParen, nameBefore } from './endpoint-parse.mjs';
import { analyzeGuard } from './endpoint-guard.mjs';

export { WORK_PATTERNS, analyzeGuard } from './endpoint-guard.mjs';

const CREATORS = ['onCall', 'onRequest'];
const FF_MODULE = /^firebase-functions(?:\/v1|\/v2)?(?:\/https)?$/;

// ── Sběr endpointů ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

const IMPORT_RE = /\bimport\s+(?:type\s+)?([\w$*\s,{}]+?)\s*\bfrom\s*(['"])([^'"\n]*)\2/g;
const wordRe = (n) => new RegExp(`(?<![\\w$])${n.replace(/\$/g, '\\$')}(?![\\w$])`, 'g');

/**
 * `https["onRequest"](…)` / `functions.https['onCall']` / `https?.["onRequest"]`: přístup k tvůrci endpointu přes hranaté závorky s literálem se
 * přepíše na `.onRequest` (stejná délka), takže ho zbytek rozboru vidí jako obyčejný přístup přes tečku. Dynamický přístup (`https[x]`,
 * `h["on" + "Request"]`) sken nepozná — viz známá omezení v docs/rozhodnuti/T2d1-bezpecnost.md.
 */
function bracketAccessToDot(src, code) {
  const out = code.split('');
  for (const b of src.matchAll(/(\?\.)?\[\s*(['"`])(onCall|onRequest)\2\s*\]/g)) {
    if (code[b.index] === ' ') continue; // v komentáři / řetězci
    const text = `${b[1] ? '?.' : '.'}${b[3]}`;
    for (let i = 0; i < b[0].length; i += 1) out[b.index + i] = i < text.length ? text[i] : ' ';
  }
  return out.join('');
}

/**
 * Importy / re-exporty / `require` / `import()` z testovacích složek (`__tests__`, `test`, `tests`) v produkčním souboru. `tsc` vyloučený soubor
 * zkompiluje, jakmile ho něco importuje, a nasadí se (např. `export { h } from "./api/__tests__/h"` v index.ts).
 * @returns {Array<{ spec: string, line: number }>}
 */
export function testImports(src) {
  const code = stripCode(src);
  const out = [];
  for (const m of src.matchAll(/\b(?:from|import|require)\s*\(?\s*(['"])([^'"\n]+)\1/g)) {
    if (code[m.index] === ' ') continue; // v komentáři / řetězci
    if (m[2].split('/').some((seg) => seg === '__tests__' || seg === 'test' || seg === 'tests')) out.push({ spec: m[2], line: lineOf(code, m.index) });
  }
  return out;
}

/**
 * Rozbor jednoho zdrojáku: { endpoints, problems }.
 * `problems` = nerozpoznané použití onCall/onRequest/tovární funkce (soubor by mohl endpoint skrýt) → červená (d).
 * @param {string} src obsah souboru @param {string} file cesta (jen pro výstup)
 * @param {{guards: string[], guardWrappers?: string[], endpointFactories?: string[], resultGuards?: string[], returnGuards?: string[]}} cfg
 */
export function analyzeSource(src, file, cfg) {
  const code = bracketAccessToDot(src, stripCode(src));
  const wrappers = cfg.guardWrappers ?? [];
  const factories = cfg.endpointFactories ?? [];
  const endpoints = [];
  const problems = [];
  const decl = new Set(); // pozice deklarací aliasů (ne použití)
  const spans = [];
  let importsCreator = false;

  // jména, která vytvářejí endpoint: onCall / onRequest a jejich aliasy → druh
  const names = new Map(CREATORS.map((n) => [n, n]));
  for (const f of factories) names.set(f, 'factory');

  // 1) importy (obsah řetězců je v `code` vymazaný, proto se čte původní text; jen tam, kde `code` není komentář)
  IMPORT_RE.lastIndex = 0;
  let im;
  while ((im = IMPORT_RE.exec(src))) {
    if (code[im.index] !== 'i') continue;
    spans.push([im.index, im.index + im[0].length]);
    const fromFirebase = FF_MODULE.test(im[3]);
    // namespace (`* as https`) a default import (`functions`) z firebase-functions: endpoint se z nich dělá přes `ns.onRequest(`
    if (fromFirebase && (/\*\s*as\s+[\w$]+/.test(im[1]) || /^\s*[\w$]+\s*(?:,|$)/.test(im[1].replace(/^type\s+/, '')))) importsCreator = true;
    const braces = /\{([^}]*)\}/.exec(im[1]);
    for (const part of (braces?.[1] ?? '').split(',')) {
      const sp = /^\s*(?:type\s+)?([\w$]+)(?:\s+as\s+([\w$]+))?\s*$/.exec(part);
      if (!sp) continue;
      const [, orig, local = orig] = sp;
      if (fromFirebase && CREATORS.includes(orig)) { names.set(local, orig); importsCreator = true; }
      if (factories.includes(orig)) { names.set(local, 'factory'); importsCreator = true; }
      if (fromFirebase && (orig === 'https' || orig === 'functions')) importsCreator = true;
    }
  }
  // `require('firebase-functions…')` (včetně `.https`)
  for (const rq of src.matchAll(/\brequire\s*\(\s*(['"])([^'"\n]*)\1\s*\)/g)) {
    if (code[rq.index] === 'r' && FF_MODULE.test(rq[2])) importsCreator = true;
  }
  const inSpan = (i) => spans.some(([s, e]) => i >= s && i < e);

  // 2) aliasy: destrukturování, přiřazení `const f = https.onRequest`, `= require('…').onRequest`
  for (let round = 0; round < 3; round += 1) {
    const known = [...names.keys()];
    const alt = known.map((n) => n.replace(/\$/g, '\\$')).join('|');
    for (const d of code.matchAll(/\b(?:const|let|var)\s*\{([^}]*)\}\s*=/g)) {
      for (const part of d[1].split(',')) {
        const kv = /^\s*([\w$]+)(?:\s*:\s*([\w$]+))?\s*$/.exec(part);
        if (kv && known.includes(kv[1]) && names.get(kv[1]) !== 'factory') {
          const local = kv[2] ?? kv[1];
          if (!names.has(local)) names.set(local, names.get(kv[1]));
          decl.add(d.index + d[0].indexOf(part) + part.indexOf(kv[1]));
          if (kv[2]) decl.add(d.index + d[0].indexOf(part) + part.lastIndexOf(kv[2]));
        }
      }
    }
    const assign = new RegExp(`\\b(?:const|let|var)\\s+([\\w$]+)\\s*(?::[^=;]+)?=\\s*(?:(?:[\\w$]+\\s*\\.\\s*)*|require\\s*\\(\\s*(['"])\\s*\\2\\s*\\)\\s*\\.\\s*)(${alt})(?![\\w$])(?!\\s*[(<])`, 'g');
    for (const a of code.matchAll(assign)) {
      if (!names.has(a[1])) names.set(a[1], names.get(a[3]));
      decl.add(a.index + a[0].lastIndexOf(a[3]));
      decl.add(a.index + a[0].indexOf(a[1]));
    }
  }

  // 3) výskyty všech jmen
  let used = 0;
  for (const [name, kind] of names) {
    let m;
    const re = wordRe(name);
    while ((m = re.exec(code))) {
      const idx = m.index;
      if (inSpan(idx) || decl.has(idx)) continue;
      const before = code.slice(Math.max(0, idx - 60), idx);
      if (/\bfunction\s+$/.test(before)) continue;
      // klíč objektu `{ onRequest: … }` není použití
      if (/[{,]\s*$/.test(before) && /^\s*:/.test(code.slice(idx + name.length, idx + name.length + 3))) continue;
      // alias (jméno jiné než onCall/onRequest) jako vlastnost cizího objektu `x.alias(` je něco jiného
      if (kind !== 'factory' && !CREATORS.includes(name) && /\.\s*$/.test(before)) continue;
      const open = callParen(code, idx + name.length);
      const line = lineOf(code, idx);
      if (open < 0) { problems.push({ file, line, text: `„${name}“ se používá jinak než voláním (alias, předání jako hodnota) — sken nemůže rozhodnout, zda jde o endpoint` }); continue; }
      const close = matchClose(code, open, '(', ')');
      if (close < 0) { problems.push({ file, line, text: `„${name}(“ nemá uzavírací závorku — soubor nejde rozebrat` }); continue; }
      const bound = nameBefore(code, idx);
      const epName = bound?.name ?? `${file}:${line}`;
      const g = analyzeGuard(code.slice(open, close + 1), cfg, line);
      used += 1;
      endpoints.push({ name: epName, file, line, kind: kind === 'factory' ? 'factory' : CREATORS.includes(kind) ? kind : 'onCall', exported: bound?.exported ?? false, protected: g.protected, guard: g.guard, guardLine: g.line, reason: g.reason });
    }
  }

  // 4) obálky: přístup ověřuje obálka sama
  for (const w of wrappers) {
    const re = wordRe(w);
    let m;
    while ((m = re.exec(code))) {
      if (inSpan(m.index) || /\bfunction\s+$/.test(code.slice(Math.max(0, m.index - 12), m.index))) continue;
      if (/\.\s*$/.test(code.slice(Math.max(0, m.index - 3), m.index))) continue;
      const open = callParen(code, m.index + w.length);
      if (open < 0) continue;
      const bound = nameBefore(code, m.index);
      const line = lineOf(code, m.index);
      endpoints.push({ name: bound?.name ?? `${file}:${line}`, file, line, kind: 'wrapper', exported: bound?.exported ?? false, protected: true, guard: w, guardLine: line, reason: `obálka ${w} (přístup se ověřuje v obálce)` });
    }
  }

  // 5) soubor importuje tvůrce endpointu, ale sken v něm žádný nenašel → nelze vyloučit skrytý endpoint
  if (importsCreator && used === 0 && problems.length === 0) {
    problems.push({ file, line: 1, text: 'soubor importuje onCall / onRequest / tovární funkci endpointu, ale sken v něm nenašel žádný endpoint' });
  }
  endpoints.sort((a, b) => a.line - b.line);
  return { endpoints, problems };
}

/** Jen seznam endpointů (zpětně kompatibilní tvar). */
export function findEndpoints(src, file, cfg) {
  return analyzeSource(src, file, cfg).endpoints;
}
