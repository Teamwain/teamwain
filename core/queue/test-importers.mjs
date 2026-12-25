// Ported from <upstream> scripts/ops/lib/test-importers.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md); the `git cat-file --batch` reader moved to bin/repo-inputs.mjs (no child_process in core lib).
// scripts/ops/lib/test-importers.mjs — EFEKT-3-TOUCHES (#1147): které testy importují dané soubory (přímo nebo přes ≤ 2 úrovně
// relativních importů). ČISTÁ funkce: seznam souborů a čtení obsahu dostane od volajícího (git ls-files / git show), bez npm a bez shellu.
//
// Rozpoznává statické `import … from '…'`, `import '…'`, `export … from '…'`, `await import('literál')` a `require('literál')`.
// Dynamický import s proměnnou se ignoruje. Jen relativní specifikátory (`./`, `../`); .js ↔ .ts přípona se zkouší obojí.

import { posix } from 'node:path';

export const TEST_FILE_RE = /(?:^|\/)__tests__\/[^/]+\.test\.(?:mjs|js|ts|tsx)$|(?:^|\/)test\/[^/]+\.test\.mjs$/;
const EXTS = ['', '.mjs', '.js', '.ts', '.tsx', '/index.mjs', '/index.js', '/index.ts'];
// POUCENI(#1298): žádný líný regex `[^'";]*?` nad celým zbytkem textu — `import x ` × 100 000 byl kvadratický a zdržel validátor i Dispečera.
// Příkazy se hledají jedním průchodem (klíčové slovo → nejbližší uvozovka/`;` z cache → zpětná kontrola `\sfrom\s*`); test měří výkon i shodu se starým regexem.
const STATIC_KEYWORD_RE = /\b(import|export)\s+/g;
const STOP_RE = /['";]/g;
const LITERAL_TAIL_RE = /([^'"]+)['"]/y;
const SPEC_RES = [
  /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
];
const isWs = (ch) => ch !== undefined && /\s/.test(ch);

/** Specifikátory ze statických `import … from '…'`, `import '…'`, `export … from '…'` — stejný výsledek jako dřívější regex, ale lineárně. */
function staticSpecifiers(text) {
  const found = [];
  STATIC_KEYWORD_RE.lastIndex = 0;
  let stripAt = -1; // cache: `stopAt` bez mezer zprava, počítané jednou na každou uvozovku
  let stopAt = -1; // cache: nejbližší `'` `"` `;` od posledního dotazu (jen roste → celkem O(n))
  let m;
  while ((m = STATIC_KEYWORD_RE.exec(text)) !== null) {
    const wEnd = STATIC_KEYWORD_RE.lastIndex;
    const minStart = m.index + m[1].length + 1; // `\s+` musí zabrat aspoň jeden znak
    if (stopAt !== -2 && stopAt < wEnd) {
      STOP_RE.lastIndex = wEnd;
      const s = STOP_RE.exec(text);
      stopAt = s ? s.index : -2;
      if (s) { stripAt = stopAt; while (stripAt > 0 && isWs(text[stripAt - 1])) stripAt--; }
    }
    if (stopAt === -2) break; // žádná uvozovka ani `;` dál → žádný další import nemůže vyhovět
    if (text[stopAt] === ';') continue;
    if (stopAt > wEnd) { // volitelná část `… from` musí končit těsně před uvozovkou
      if (stripAt - 5 < minStart || text.slice(stripAt - 4, stripAt) !== 'from' || !isWs(text[stripAt - 5])) continue;
    }
    LITERAL_TAIL_RE.lastIndex = stopAt + 1;
    const lit = LITERAL_TAIL_RE.exec(text);
    if (!lit) continue;
    found.push([m.index, lit[1]]);
    STATIC_KEYWORD_RE.lastIndex = LITERAL_TAIL_RE.lastIndex;
  }
  return found;
}

/** Relativní specifikátory ze zdrojového textu (literály, v pořadí výskytu, bez duplicit). */
export function importSpecifiers(text) {
  const out = new Set();
  const src = String(text ?? '');
  const rel = (spec) => spec.startsWith('./') || spec.startsWith('../');
  for (const [, spec] of staticSpecifiers(src)) if (rel(spec)) out.add(spec);
  for (const re of SPEC_RES) {
    for (const m of src.matchAll(re)) if (rel(m[1])) out.add(m[1]);
  }
  return [...out];
}

/**
 * @param files      cesty měněných souborů (relativně ke kořeni repa)
 * @param opts.repoFiles  cesty souborů repa (git ls-files)
 * @param opts.readFile   (cesta) => string | null
 * @param opts.maxDepth   kolik úrovní importů se sleduje (výchozí 2; 1 = jen přímé)
 * @returns { [testPath]: string[] } testy → seřazené měněné soubory, které importují (jen neprázdné)
 */
export function findImporterTests(files, { repoFiles = [], readFile = () => null, maxDepth = 2 } = {}) {
  const wanted = new Set(files);
  const known = new Set(repoFiles);
  const cache = new Map();
  const read = (f) => { if (!cache.has(f)) cache.set(f, readFile(f)); return cache.get(f); };
  const resolveSpec = (from, spec) => {
    const base = posix.normalize(posix.join(posix.dirname(from), spec));
    const bases = [base, base.replace(/\.js$/, '.ts'), base.replace(/\.js$/, '.tsx')];
    for (const b of bases) for (const e of EXTS) if (known.has(b + e)) return b + e;
    return null;
  };
  const result = {};
  for (const test of repoFiles.filter((f) => TEST_FILE_RE.test(f))) {
    const hit = new Set();
    let frontier = [test];
    const seen = new Set(frontier);
    for (let depth = 1; depth <= maxDepth && frontier.length > 0; depth++) {
      const next = [];
      for (const f of frontier) {
        for (const spec of importSpecifiers(read(f))) {
          const target = resolveSpec(f, spec);
          if (!target) continue;
          if (wanted.has(target)) hit.add(target);
          if (!seen.has(target)) { seen.add(target); next.push(target); }
        }
      }
      frontier = next;
    }
    if (hit.size > 0) result[test] = [...hit].sort();
  }
  return result;
}
