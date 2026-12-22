// Ported from <upstream> scripts/deploy/__tests__/symbol-impact.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// Otisky po symbolech (FP-2) — node --test, na syntetice (texty v paměti, bez disku a gitu).
//
// Syntetika schválně: test nad skutečným repem by šel „opravit“ novým zápisem otisků a přestal by
// dokazovat, že nejistota končí v „používá“ (záludnost 24).
//
// Kostra každého případu: `before` a `after` = obsah souborů na záznamovém commitu a dnes;
// `changed` = soubory, které se liší; kořen funkce `fn` = export z `index.ts`.

import { test as nodeTest } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeImpact } from '../lib/impact.mjs';
import { resolveImport } from '../lib/graph.mjs';
import { diffModule, parseModule } from '../lib/symbols.mjs';
import { STATE, classifyFunction, parseExclude, selectApplicable, summarize } from '../lib/baseline.mjs';
import { NO_TS, loadTsForTests } from './ts-loader.mjs';

const ts = loadTsForTests();
// Review of PR #44: typescript is a devDependency (npm ci in CI), so a missing one FAILS the tests instead of skipping them.
const test = (name, fn) => nodeTest(name, (t) => { if (!ts) throw new Error(NO_TS); return fn(t); });

/** Projekt v paměti: `{ 'a.ts': '…' }`; cesty jsou absolutní jako v nástroji. */
function run({ before, after, entry = 'fn', tool = false }) {
  const abs = (f) => `/p/${f}`;
  const A = Object.fromEntries(Object.entries(after).map(([k, v]) => [abs(k), v]));
  const B = Object.fromEntries(Object.entries(before).map(([k, v]) => [abs(k), v]));
  const changed = new Set(Object.keys(A).filter((f) => A[f] !== B[f]));
  const files = new Set(Object.keys(A));
  const resolve = (from, spec) => {
    if (!spec.startsWith('.')) return null;
    if (tool) return resolveImport(from, spec, files, { root: '/p' });     // the resolver of the tool (fingerprint baseline)
    const base = new URL(spec, `file://${from}`).pathname;
    for (const c of [`${base}.ts`, `${base}/index.ts`, base]) if (files.has(c)) return c;
    return null;
  };
  const res = analyzeImpact({ ts, entry: { file: abs('index.ts'), name: entry }, readAfter: (f) => A[f] ?? null, readBefore: (f) => B[f] ?? null, changed, resolve });
  return { ...res, symbols: res.hits.map((h) => h.symbol) };
}

const INDEX = "export { fn } from './fn';\nexport { other } from './other';\n";
const same = (extra) => ({ 'index.ts': INDEX, ...extra });

// ── rozbor modulu ──────────────────────────────────────────────────────────────

test('diffModule: změna jen komentáře/formátování symbol NEzmění, změna těla ano', () => {
  const a = parseModule(ts, 'export const A = 1;\nexport function f() { return 1; }\n');
  const b = parseModule(ts, '// nový komentář\nexport const A   =  1;\n\n/** doc */\nexport function f() {\n  return 1;\n}\n');
  assert.deepEqual(diffModule(a, b).runtime, []);
  const c = parseModule(ts, 'export const A = 1;\nexport function f() { return 2; }\n');
  assert.deepEqual(diffModule(a, c).runtime, ['f']);
});

test('diffModule: změna mezer UVNITŘ řetězce je změna (podpis je z tokenů, ne z přeformátovaného textu)', () => {
  const a = parseModule(ts, "export const A = 'a  b';\n");
  assert.deepEqual(diffModule(a, parseModule(ts, "export const A = 'a b';\n")).runtime, ['A']);
});

test('diffModule: typ (type/interface) se hlásí zvlášť — běhový JS nemění', () => {
  const a = parseModule(ts, "export type S = 'a' | 'b';\nexport interface I { x: number }\nexport const V = 1;\n");
  const b = parseModule(ts, "export type S = 'a' | 'b' | 'c';\nexport interface I { x: number; y: number }\nexport const V = 1;\n");
  const d = diffModule(a, b);
  assert.deepEqual(d.runtime, []);
  assert.deepEqual(d.types, ['I', 'S']);
});

test('diffModule: přidání `export` k existujícímu symbolu symbol nemění', () => {
  const a = parseModule(ts, 'const h = () => 1;\nexport const g = () => h();\n');
  const b = parseModule(ts, 'export const h = () => 1;\nexport const g = () => h();\n');
  assert.deepEqual(diffModule(a, b).runtime, []);
});

// ── dosah funkce ───────────────────────────────────────────────────────────────

test('změněný symbol, který funkce NEpoužívá → neovlivněna; používaný → ovlivněna (přímo)', () => {
  const lib = (v) => `export const USED = 1;\nexport const UNUSED = ${v};\n`;
  const fn = "import { USED } from './lib';\nexport const fn = () => USED;\n";
  const before = same({ 'fn.ts': fn, 'other.ts': 'export const other = 1;\n', 'lib.ts': lib(1) });
  const r1 = run({ before, after: { ...before, 'lib.ts': lib(2) } });
  assert.equal(r1.affected, false);
  const r2 = run({ before, after: { ...before, 'lib.ts': 'export const USED = 2;\nexport const UNUSED = 1;\n' } });
  assert.equal(r2.affected, true);
  assert.deepEqual(r2.symbols, ['USED']);
});

test('tranzitivně: funkce → pomocná funkce → konstanta; změna konstanty zasáhne funkci', () => {
  const lib = (v) => `export const MODULE_IDS = [${v}] as const;\nexport const OTHER = 1;\n`;
  const mid = "import { MODULE_IDS } from './lib';\nconst SET = new Set(MODULE_IDS);\nexport const isValid = (s: string) => SET.has(s);\nexport const unrelated = () => 1;\n";
  const fn = "import { isValid } from './mid';\nexport const fn = (s: string) => isValid(s);\n";
  const before = same({ 'fn.ts': fn, 'other.ts': 'export const other = 1;\n', 'mid.ts': mid, 'lib.ts': lib("'a'") });
  const r = run({ before, after: { ...before, 'lib.ts': lib("'a', 'mail'") } });
  assert.equal(r.affected, true);
  assert.ok(r.symbols.includes('MODULE_IDS'));
  // funkce, která z mid.ts bere jen `unrelated`, zasažena není
  const fn2 = "import { unrelated } from './mid';\nexport const fn = () => unrelated();\n";
  const b2 = { ...before, 'fn.ts': fn2 };
  assert.equal(run({ before: b2, after: { ...b2, 'lib.ts': lib("'a', 'mail'") } }).affected, false);
});

test('změna typu používaného symbolu NEzasáhne funkci (typy se při překladu ztratí)', () => {
  const types = (u) => `export type Status = ${u};\nexport const KEEP = 1;\n`;
  const fn = "import { KEEP, type Status } from './types';\nexport const fn = (s: Status) => KEEP;\n";
  const before = same({ 'fn.ts': fn, 'other.ts': 'export const other = 1;\n', 'types.ts': types("'a' | 'b'") });
  assert.equal(run({ before, after: { ...before, 'types.ts': types("'a' | 'b' | 'c'") } }).affected, false);
});

test('sourozenec ve stejném souboru: změna jedné callable nezasáhne druhou (registrátor `onCall` je čistý)', () => {
  const file = (mem) => `import { onCall } from 'firebase-functions/v2/https';\n`
    + `export const fn = onCall({ timeoutSeconds: 30 }, async () => 1);\n`
    + `export const other = onCall({ memory: '${mem}' }, async () => 2);\n`;
  const before = same({ 'fn.ts': file('256MiB'), 'other.ts': "export { other } from './fn';\n" });
  const r = run({ before: { ...before, 'index.ts': "export { fn, other } from './fn';\n" }, after: { ...before, 'index.ts': "export { fn, other } from './fn';\n", 'fn.ts': file('512MiB') } });
  assert.equal(r.affected, false);
  const r2 = run({ before: { ...before, 'index.ts': "export { fn, other } from './fn';\n" }, after: { ...before, 'index.ts': "export { fn, other } from './fn';\n", 'fn.ts': file('512MiB') }, entry: 'other' });
  assert.equal(r2.affected, true);
});

// ── re-exporty ─────────────────────────────────────────────────────────────────

test('re-export: `export { X } from` i `export *` vedou ke změněnému symbolu', () => {
  const core = (v) => `export const GATE = ${v};\nexport const SPARE = 1;\n`;
  const fn = "import { GATE } from './barrel';\nexport const fn = () => GATE;\n";
  const barrel = "export * from './core';\n";
  const before = same({ 'fn.ts': fn, 'other.ts': 'export const other = 1;\n', 'barrel.ts': barrel, 'core.ts': core(1) });
  assert.equal(run({ before, after: { ...before, 'core.ts': core(2) } }).affected, true);
  const barrel2 = "export { GATE, SPARE } from './core';\n";
  const b2 = { ...before, 'barrel.ts': barrel2 };
  assert.equal(run({ before: b2, after: { ...b2, 'core.ts': core(2) } }).affected, true);
});

test('re-export: změna nepoužitého symbolu za barelem funkci NEzasáhne', () => {
  const core = (v) => `export const GATE = 1;\nexport const SPARE = ${v};\n`;
  const fn = "import { GATE } from './barrel';\nexport const fn = () => GATE;\n";
  const before = same({ 'fn.ts': fn, 'other.ts': 'export const other = 1;\n', 'barrel.ts': "export * from './core';\n", 'core.ts': core(1) });
  assert.equal(run({ before, after: { ...before, 'core.ts': core(2) } }).affected, false);
});

test('re-export: změněný řádek re-exportu (jiný zdroj / alias) je změna i při shodných symbolech', () => {
  const fn = "import { GATE } from './barrel';\nexport const fn = () => GATE;\n";
  const before = same({ 'fn.ts': fn, 'other.ts': 'export const other = 1;\n', 'barrel.ts': "export { GATE } from './a';\n", 'a.ts': 'export const GATE = 1;\n', 'b.ts': 'export const GATE = 1;\n' });
  const r = run({ before, after: { ...before, 'barrel.ts': "export { GATE } from './b';\n" } });
  assert.equal(r.affected, true);
});

test('re-export: `import * as ns` bere celý soubor (nejistota = používá)', () => {
  const core = (v) => `export const A = 1;\nexport const B = ${v};\n`;
  const fn = "import * as c from './core';\nexport const fn = () => c.A;\n";
  const before = same({ 'fn.ts': fn, 'other.ts': 'export const other = 1;\n', 'core.ts': core(1) });
  assert.equal(run({ before, after: { ...before, 'core.ts': core(2) } }).affected, true);
});

// ── side-effecty při načtení ───────────────────────────────────────────────────

test('side-effect: změna top-level volání ve VYUŽÍVANÉM souboru zasáhne funkci, i když ji nic nevolá', () => {
  const lib = (arg) => `import * as admin from 'firebase-admin';\nadmin.initializeApp(${arg});\nexport const USED = 1;\n`;
  const fn = "import { USED } from './lib';\nexport const fn = () => USED;\n";
  const before = same({ 'fn.ts': fn, 'other.ts': 'export const other = 1;\n', 'lib.ts': lib('') });
  const r = run({ before, after: { ...before, 'lib.ts': lib("{ projectId: 'x' }") } });
  assert.equal(r.affected, true);
  assert.match(r.hits[0].why, /při načtení/);
});

test('side-effect: nečistý inicializátor nepoužívaného symbolu se vykoná při načtení → zasáhne', () => {
  const lib = (arg) => `import { make } from 'some-sdk';\nexport const USED = 1;\nexport const CLIENT = make(${arg});\n`;
  const fn = "import { USED } from './lib';\nexport const fn = () => USED;\n";
  const before = same({ 'fn.ts': fn, 'other.ts': 'export const other = 1;\n', 'lib.ts': lib("'a'") });
  assert.equal(run({ before, after: { ...before, 'lib.ts': lib("'b'") } }).affected, true);
});

test('side-effect: čistý inicializátor (literály, Set, Object.freeze, IIFE nad vlastním polem) nezasáhne', () => {
  const lib = (v) => `export const USED = 1;\n`
    + `export const SET = new Set([${v}]);\nexport const FROZEN = Object.freeze({ a: ${v} });\n`
    + 'export const TABLE = (() => { const t = new Uint32Array(4); for (let i = 0; i < 4; i++) { t[i] = i * ' + v + '; } return t; })();\n';
  const fn = "import { USED } from './lib';\nexport const fn = () => USED;\n";
  const before = same({ 'fn.ts': fn, 'other.ts': 'export const other = 1;\n', 'lib.ts': lib(1) });
  assert.equal(run({ before, after: { ...before, 'lib.ts': lib(2) } }).affected, false);
});

test('side-effect: IIFE, která sahá na cizí stav (zápis do importu), je nečistá', () => {
  const lib = (v) => `import { shared } from './shared';\nexport const USED = 1;\nexport const X = (() => { shared[0] = ${v}; return 1; })();\n`;
  const fn = "import { USED } from './lib';\nexport const fn = () => USED;\n";
  const before = same({ 'fn.ts': fn, 'other.ts': 'export const other = 1;\n', 'lib.ts': lib(1), 'shared.ts': 'export const shared: number[] = [];\n' });
  assert.equal(run({ before, after: { ...before, 'lib.ts': lib(2) } }).affected, true);
});

test('side-effect: nově načítaný modul s kódem při načtení zasáhne, čistý nový modul ne', () => {
  const lib = (extra) => `${extra}export const USED = 1;\n`;
  const fn = "import { USED } from './lib';\nexport const fn = () => USED;\n";
  const base = same({ 'fn.ts': fn, 'other.ts': 'export const other = 1;\n', 'lib.ts': lib(''), 'pure.ts': 'export const P = 1;\n', 'eff.ts': "console.log('start');\nexport const E = 1;\n" });
  const useP = lib("import { P } from './pure';\nexport const wrap = () => P;\n");
  assert.equal(run({ before: base, after: { ...base, 'lib.ts': useP } }).affected, false);
  const useE = lib("import { E } from './eff';\nexport const wrap = () => E;\n");
  assert.equal(run({ before: base, after: { ...base, 'lib.ts': useE } }).affected, true);
});

test('jádro index.ts: změna inicializace v index.ts (mimo `export … from`) zasáhne každou funkci', () => {
  const idx = (v) => `import * as admin from 'firebase-admin';\nadmin.initializeApp(${v});\nexport { fn } from './fn';\nexport { other } from './other';\n`;
  const before = { 'index.ts': idx('{}'), 'fn.ts': 'export const fn = () => 1;\n', 'other.ts': 'export const other = 1;\n' };
  assert.equal(run({ before, after: { ...before, 'index.ts': idx("{ projectId: 'x' }") } }).affected, true);
  // nový řádek `export … from` jádro nemění
  const added = `${idx('{}')}export { third } from './third';\n`;
  assert.equal(run({ before, after: { ...before, 'index.ts': added, 'third.ts': 'export const third = 1;\n' } }).affected, false);
});

test('nový soubor v dosahu přes použitý symbol → zasáhne', () => {
  const fnOld = 'export const fn = () => 1;\n';
  const fnNew = "import { N } from './brandnew';\nexport const fn = () => N;\n";
  const before = same({ 'fn.ts': fnOld, 'other.ts': 'export const other = 1;\n' });
  const r = run({ before, after: { ...before, 'fn.ts': fnNew, 'brandnew.ts': 'export const N = 1;\n' } });
  assert.equal(r.affected, true);
});

test('změna vlastního těla funkce zasáhne, změna komentáře ne', () => {
  const fn = (body) => `// komentář ${body}\nexport const fn = () => ${body};\n`;
  const before = same({ 'fn.ts': fn('1'), 'other.ts': 'export const other = 1;\n' });
  assert.equal(run({ before, after: { ...before, 'fn.ts': fn('2') } }).affected, true);
  const commentOnly = { ...before, 'fn.ts': '// jiný komentář\nexport const fn = () => 1;\n' };
  assert.equal(run({ before, after: commentOnly }).affected, false);
});

test('require/dynamický import s neznámým cílem → zasáhne (nejistota)', () => {
  const fn = (arg) => `export const fn = async () => import(${arg});\n`;
  const before = same({ 'fn.ts': fn("'./x'"), 'x.ts': 'export const X = 1;\n', 'other.ts': 'export const other = 1;\n' });
  const r = run({ before, after: { ...before, 'fn.ts': fn('name') } });
  assert.equal(r.affected, true);
});

// ── napojení na classifyFunction ───────────────────────────────────────────────

const parts = (over = {}) => ({ code: 'c1', deps: 'd1', extra: null, config: 'k1', codebase: 'default', ...over });
const base = () => ({
  name: 'f', anchor: { hash: 'h1', recCommit: 'abcdef1234567890' },
  atAnchor: { hash: 'h1', parts: parts() }, head: { hash: 'h2', parts: parts({ code: 'c2' }) },
  changedFiles: ['backend/src/lib.ts'],
});

test('classifyFunction bez `symbolImpact` se chová jako FP-1 (změněný soubor = needs-deploy)', () => {
  assert.equal(classifyFunction(base()).state, STATE.needs);
});

test('classifyFunction: symbolImpact nezasažen → baseline-safe-symbol; zasažen → needs-deploy s důvodem', () => {
  const ok = classifyFunction({ ...base(), symbolImpact: () => ({ affected: false, unusedSummary: 'změněné symboly funkce nepoužívá: X (lib.ts)' }) });
  assert.equal(ok.state, STATE.safeSymbol);
  assert.match(ok.reason, /nepoužívá: X/);
  const bad = classifyFunction({ ...base(), symbolImpact: () => ({ affected: true, describe: 'MODULE_IDS (constants.generated.ts)', files: ['a.ts'], hits: [] }) });
  assert.equal(bad.state, STATE.needs);
  assert.match(bad.reason, /používá změněný symbol: MODULE_IDS/);
});

test('classifyFunction: změna deklarace/extra/codebase se symboly NEobejde (rozbor se ani nevolá)', () => {
  let called = false;
  const r = classifyFunction({ ...base(), head: { hash: 'h2', parts: parts({ code: 'c2', config: 'k2' }) }, symbolImpact: () => { called = true; return { affected: false, unusedSummary: 'x' }; } });
  assert.equal(r.state, STATE.needs);
  assert.equal(called, false);
});

test('classifyFunction: symboly + změněná závislost, kterou funkce importuje → needs-deploy; neimportuje → safe-symbol', () => {
  const head = { hash: 'h2', parts: parts({ code: 'c2', deps: 'd2' }) };
  const sym = () => ({ affected: false, unusedSummary: 'změněné symboly funkce nepoužívá: X (lib.ts)' });
  const deps = (affected) => ({ ok: true, changed: new Set(['pkg']), affected: new Set(affected) });
  assert.equal(classifyFunction({ ...base(), head, symbolImpact: sym, deps: deps(['pkg']), imports: new Set(['pkg']) }).state, STATE.needs);
  assert.equal(classifyFunction({ ...base(), head, symbolImpact: sym, deps: deps(['pkg']), imports: new Set(['jiny']) }).state, STATE.safeSymbol);
  assert.equal(classifyFunction({ ...base(), head, symbolImpact: sym, deps: { ok: false, reason: 'tsconfig.json se liší' } }).state, STATE.needs);
});

test('classifyFunction: nejistota (chybí záznamový commit) zůstává unknown i se symboly', () => {
  const r = classifyFunction({ ...base(), anchorFound: false, symbolImpact: () => ({ affected: false, unusedSummary: 'x' }) });
  assert.equal(r.state, STATE.unknown);
});

test('summarize počítá i baseline-safe-symbol', () => {
  const s = summarize([{ state: STATE.safeSymbol }, { state: STATE.safeSymbol }, { state: STATE.needs }]);
  assert.equal(s[STATE.safeSymbol], 2);
  assert.equal(s[STATE.needs], 1);
});

// ── --exclude ──────────────────────────────────────────────────────────────────

const R = (name, state) => ({ name, state });
const rows3 = [R('a', STATE.safeSymbol), R('b', STATE.safeSymbol), R('c', STATE.safe), R('d', STATE.needs), R('e', STATE.unknown)];

test('parseExclude: čárky, mezery, prázdné hodnoty a víc přepínačů', () => {
  assert.deepEqual(parseExclude(['--apply', '--exclude=a, b,,c', '--exclude=d']), ['a', 'b', 'c', 'd']);
  assert.deepEqual(parseExclude(['--apply']), []);
});

test('selectApplicable: bez --symbol-aware se zapisuje jen baseline-safe, se symboly i safe-symbol', () => {
  assert.deepEqual(selectApplicable(rows3).apply.map((r) => r.name), ['c']);
  assert.deepEqual(selectApplicable(rows3, { symbolAware: true }).apply.map((r) => r.name), ['a', 'b', 'c']);
});

test('selectApplicable: vyjmenované funkce se nezapíšou a jsou v `skipped`; needs-deploy/unknown se nikdy nezapíše', () => {
  const r = selectApplicable(rows3, { symbolAware: true, exclude: ['b', 'd'] });
  assert.deepEqual(r.apply.map((x) => x.name), ['a', 'c']);
  assert.deepEqual(r.skipped.map((x) => x.name), ['b']);
  assert.deepEqual(r.unknown, []);
});

test('selectApplicable: jméno mimo řádky srovnání je hlášeno jako `unknown` (překlep nesmí tiše projít)', () => {
  const r = selectApplicable(rows3, { symbolAware: true, exclude: ['a', 'neexistuje'] });
  assert.deepEqual(r.unknown, ['neexistuje']);
});

test('#1992: `./types.js` s resolverem nástroje míří na types.ts — změna použitého symbolu zasáhne, nepoužitého ne', () => {
  const types = (g, x) => `export const G = ${g};\nexport const X = ${x};\n`;
  const fn = "import { G } from './types.js';\nexport const fn = () => G;\n";
  const before = same({ 'fn.ts': fn, 'other.ts': 'export const other = 1;\n', 'types.ts': types(1, 1) });
  const r = run({ before, after: { ...before, 'types.ts': types(2, 1) }, tool: true });
  assert.deepEqual(r.hits.map((h) => `${h.symbol}: ${h.why}`), ['G: změněný symbol']);
  assert.equal(run({ before, after: { ...before, 'types.ts': types(1, 2) }, tool: true }).affected, false);
});

test('#1992: nerozřešený RELATIVNÍ import je zásah (nejistota), nerozřešený balíček ne', () => {
  const fn = (v) => `import { GEN } from './compiled/gen';\nimport { make } from 'some-sdk';\nexport const fn = () => [GEN, make(${v})];\n`;
  const before = same({ 'fn.ts': fn(1), 'other.ts': 'export const other = 1;\n' });
  const r = run({ before, after: { ...before, 'fn.ts': fn(2) } });
  assert.ok(r.hits.some((h) => h.symbol === 'import GEN' && h.why === 'cíl relativního importu nejde určit'), JSON.stringify(r.hits));
  assert.ok(!r.hits.some((h) => /some-sdk/.test(h.symbol)), JSON.stringify(r.hits));
  // even without a change of the own file: the target cannot be read, so its change cannot be ruled out
  const r2 = run({ before, after: { ...before, 'other.ts': 'export const other = 2;\n' } });
  assert.deepEqual([...new Set(r2.hits.map((h) => h.why))], ['cíl relativního importu nejde určit']);
});
