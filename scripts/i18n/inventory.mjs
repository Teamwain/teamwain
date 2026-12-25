#!/usr/bin/env node
// scripts/i18n/inventory.mjs - T7a (issue #187): read-only inventory of every user-facing text of the factory, by layer.
// Layers: (a) protocol tokens, (b) CLI / setup / doctor messages, (c) agent templates, (d) workflows + GitHub comment texts, (e) documentation.
// Output: JSON (default) or `--md`. Changes no behaviour and writes nothing (stdout only). Language of a string is a heuristic (cs / en / other).
// Usage: node scripts/i18n/inventory.mjs [--root <dir>] [--md] [--files]
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const LAYERS = ['b-cli', 'c-agent-templates', 'd-workflows', 'e-docs'];
export const LAYER_TITLES = {
  'a-tokens': '(a) protocol tokens',
  'b-cli': '(b) CLI / setup / doctor messages',
  'c-agent-templates': '(c) agent templates',
  'd-workflows': '(d) workflows + GitHub comment texts',
  'e-docs': '(e) documentation',
};

// Directories never scanned (the upstream mirror, dependencies, VCS data).
const SKIP_DIRS = new Set(['import', 'node_modules', '.git']);
const TEST_RE = /(^|\/)__tests__\/|\.test\.mjs$|(^|\/)fixtures\//;
const SCAN_EXT = /\.(mjs|md|yml|yaml)$/;

// Protocol tokens: the strings the core compares or writes (kept as data; the proposal in docs/rozhodnuti/T7-jazyky.md wants ONE place for them).
export const TOKENS = [
  { id: 'label.navrh', literal: 'prompt:navrh' },
  { id: 'label.pripraveno', literal: 'prompt:pripraveno' },
  { id: 'label.bezi', literal: 'prompt:bezi' },
  { id: 'label.review', literal: 'prompt:review' },
  { id: 'label.slouceno', literal: 'prompt:slouceno' },
  { id: 'heading.report', literal: '## REPORT pro Chat' },
  { id: 'heading.recenze', literal: '## RECENZE' },
  { id: 'heading.den', literal: '## DEN' },
  { id: 'heading.start', literal: '## START' },
  { id: 'heading.revize', literal: '## Revize fronty' },
  { id: 'label.chat-ok', literal: 'chat-ok' },
  { id: 'meta.prompt-meta', literal: 'prompt-meta' },
];
// A line that COMPARES / matches a token (not merely mentions it): equality, includes, startsWith, regex, Set/array membership.
const COMPARE_RE = /===|!==|\.includes\(|\.startsWith\(|\.has\(|\.test\(|\.match\(|\.indexOf\(|new RegExp|\/[^/\n]*\//;

// ---- language heuristic ---------------------------------------------------------------------------------------------------------------
const CS_STOP = new Set('a i je se na že to do pro jako ale nebo když který která které jsou byl bylo není musí může lze nelze není pokud jen také už ještě než při před podle bez ani tak kde jak co proto protože issue session chyba nalezeno žádné všechny soubor soubory nastavení štítek zadání'.split(' ').filter((w) => !['issue', 'session', 'a', 'i'].includes(w)));
const EN_STOP = new Set('the is are was be been of to in for and or not with from this that it as at by on if when then than which must may can cannot no only also all any each has have does do did will would should into out are its their there here but so'.split(' '));
const CS_DIACRITICS = /[áčďéěíňóřšťúůýžÁČĎÉĚÍŇÓŘŠŤÚŮÝŽ]/g;

/** @returns {'cs'|'en'|'other'} 'other' = too short / no signal (identifiers, paths, numbers, single words). */
export function classifyLanguage(text) {
  const t = String(text);
  const words = t.toLowerCase().match(/[\p{L}]+/gu) ?? [];
  if (words.length < 2) return 'other';
  const dia = (t.match(CS_DIACRITICS) ?? []).length;
  let cs = dia * 2;
  let en = 0;
  for (const w of words) { if (CS_STOP.has(w)) cs += 1; if (EN_STOP.has(w)) en += 1; }
  if (cs === 0 && en === 0) return 'other';
  return cs > en ? 'cs' : en > cs ? 'en' : 'other';
}

// ---- string extraction ----------------------------------------------------------------------------------------------------------------
const STRING_RE = /'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g;
/** A user-facing candidate: >= 2 words, >= 8 chars, has a space and a letter, not a path / identifier / import specifier. */
const isProse = (s) => s.length >= 8 && /\s/.test(s.trim()) && /\p{L}{2}/u.test(s) && !/^[./#@\w-]+$/.test(s) && !/^(\.{1,2}\/|node:|#core|#adapters)/.test(s);

/** Strings of a .mjs source (comment lines skipped, import lines skipped). Template literals are one string each. */
export function extractMjsStrings(source) {
  const out = [];
  let inBlock = false;
  for (const raw of source.split('\n')) {
    const line = raw.trim();
    if (inBlock) { if (line.includes('*/')) inBlock = false; continue; }
    if (line.startsWith('/*')) { if (!line.includes('*/')) inBlock = true; continue; }
    if (line.startsWith('//') || line.startsWith('*') || /^(import|export\s+\*|export\s*\{)[^=]*\sfrom\s/.test(line)) continue;
    const code = line.replace(/\s\/\/.*$/, (m) => (m.includes('://') ? m : '')); // trailing line comment
    for (const m of code.matchAll(STRING_RE)) { const s = m[1] ?? m[2] ?? m[3] ?? ''; if (isProse(s)) out.push(s); }
  }
  return out;
}

/** Prose lines of Markdown (code fences, tables rules, empty lines and pure link/URL lines skipped); one entry per non-empty line. */
export function extractMdStrings(source) {
  const out = [];
  let fence = false;
  for (const raw of source.split('\n')) {
    const line = raw.trim();
    if (line.startsWith('```')) { fence = !fence; continue; }
    if (fence || !line || /^[-|: ]+$/.test(line) || /^<!--.*-->$/.test(line) || /^https?:\/\/\S+$/.test(line)) continue;
    const text = line.replace(/^[#>*\-\d.\s|]+/, '');
    if (/\p{L}{2}/u.test(text)) out.push(text);
  }
  return out;
}

/** YAML workflows: comments and quoted / `name:` / `run:` text values that look like prose, plus `body:` / `echo` bodies in run blocks. */
export function extractYmlStrings(source) {
  const out = [];
  for (const raw of source.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('#')) { const t = line.replace(/^#+\s*/, ''); if (isProse(t)) out.push(t); continue; }
    for (const m of line.matchAll(STRING_RE)) { const s = m[1] ?? m[2] ?? m[3] ?? ''; if (isProse(s)) out.push(s); }
    const kv = /^(?:-\s+)?(?:name|description|title|summary):\s*([^'"\n][^\n]*)$/.exec(line);
    if (kv && isProse(kv[1])) out.push(kv[1]);
  }
  return out;
}

export function extractStrings(rel, source) {
  if (rel.endsWith('.md')) return extractMdStrings(source);
  if (/\.ya?ml$/.test(rel)) return extractYmlStrings(source);
  return extractMjsStrings(source);
}

// ---- layers ---------------------------------------------------------------------------------------------------------------------------
/** Which layer a repo-relative file belongs to (a file is in exactly one layer; (a) tokens are counted separately across all layers). */
export function layerOf(rel) {
  if (/^templates\/(routines|rules|chat|hooks|setup)\//.test(rel) || rel === 'templates/settings.json' || /^docs\/chat\//.test(rel) || /^\.claude\//.test(rel)) return 'c-agent-templates';
  if (/^(\.github\/workflows|templates\/workflows|scripts\/workflows|actions)\//.test(rel)) return 'd-workflows';
  if (/\.md$/.test(rel)) return 'e-docs';
  if (/^(bin|core\/setup|core\/doctor|core\/messages|core\/init|core\/gate|core\/merge|core\/approval|core\/ops|core\/checks|core\/security|core\/findings|core\/github|core\/train|core\/queue|core\/dispatch|core\/runners|core\/build|core\/templates|core\/risk|core\/config|adapters|scripts)\//.test(rel)) return 'b-cli';
  return 'b-cli';
}

function walk(root, dir, out) {
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    const rel = relative(root, p).split('\\').join('/');
    if (statSync(p).isDirectory()) { if (name === 'node_modules' || name === '.git' || (dir === root && SKIP_DIRS.has(name))) continue; walk(root, p, out); continue; }
    if (SCAN_EXT.test(name) && !TEST_RE.test(rel)) out.push({ rel, abs: p });
  }
}

/** Protocol token usage: per token the number of source files / occurrences and the files with a line that compares it. */
function scanTokens(files) {
  const tokens = TOKENS.map((t) => ({ ...t, files: 0, occurrences: 0, compareFiles: [], compareLines: 0 }));
  for (const f of files) {
    if (f.rel.startsWith('scripts/i18n/')) continue; // this script lists the literals itself
    const lines = f.text.split('\n');
    for (const t of tokens) {
      let occ = 0; let cmp = 0;
      for (const line of lines) {
        const n = line.split(t.literal).length - 1;
        if (!n) continue;
        occ += n;
        if (f.rel.endsWith('.mjs') && COMPARE_RE.test(line) && !/^\s*(\/\/|\*)/.test(line)) cmp += 1;
      }
      if (occ) { t.files += 1; t.occurrences += occ; }
      if (cmp) { t.compareFiles.push(f.rel); t.compareLines += cmp; }
    }
  }
  return tokens;
}

/** @returns the whole inventory object (deterministic: no clock, sorted). */
export function inventory(rootDir, { withFiles = false } = {}) {
  const root = resolve(rootDir);
  const found = [];
  walk(root, root, found);
  const files = found.map((f) => ({ ...f, text: readFileSync(f.abs, 'utf8') }));
  const layers = {};
  for (const id of LAYERS) layers[id] = { files: 0, strings: 0, cs: 0, en: 0, other: 0, byFile: [] };
  for (const f of files) {
    const strings = extractStrings(f.rel, f.text);
    if (!strings.length) continue;
    const layer = layers[layerOf(f.rel)];
    const counts = { cs: 0, en: 0, other: 0 };
    for (const s of strings) counts[classifyLanguage(s)] += 1;
    layer.files += 1; layer.strings += strings.length;
    layer.cs += counts.cs; layer.en += counts.en; layer.other += counts.other;
    layer.byFile.push({ file: f.rel, strings: strings.length, ...counts });
  }
  for (const l of Object.values(layers)) { l.byFile.sort((a, b) => b.strings - a.strings || a.file.localeCompare(b.file)); if (!withFiles) l.byFile = l.byFile.slice(0, 15); }
  const tokens = scanTokens(files);
  return { root: '.', scannedFiles: files.length, layers, tokens };
}

export function toMarkdown(inv) {
  const L = [];
  L.push('# Inventory of user-facing texts (T7a)', '', `Scanned files: ${inv.scannedFiles} (without a local \`import\` directory, \`node_modules\`, tests and fixtures). Language = heuristic (cs / en / other = no signal).`, '');
  L.push('## Layers (b)-(e)', '', '| layer | files | strings | cs | en | other |', '|---|---:|---:|---:|---:|---:|');
  for (const id of LAYERS) { const l = inv.layers[id]; L.push(`| ${LAYER_TITLES[id]} | ${l.files} | ${l.strings} | ${l.cs} | ${l.en} | ${l.other} |`); }
  L.push('', '## (a) Protocol tokens', '', '| token | literal | files | occurrences | files comparing it | comparing lines |', '|---|---|---:|---:|---:|---:|');
  for (const t of inv.tokens) L.push(`| ${t.id} | \`${t.literal}\` | ${t.files} | ${t.occurrences} | ${t.compareFiles.length} | ${t.compareLines} |`);
  for (const id of LAYERS) {
    const l = inv.layers[id];
    L.push('', `## Largest files - ${LAYER_TITLES[id]}`, '', '| file | strings | cs | en | other |', '|---|---:|---:|---:|---:|');
    for (const f of l.byFile) L.push(`| ${f.file} | ${f.strings} | ${f.cs} | ${f.en} | ${f.other} |`);
  }
  return `${L.join('\n')}\n`;
}

// ---- CLI ------------------------------------------------------------------------------------------------------------------------------
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const at = args.indexOf('--root');
  const root = at >= 0 && args[at + 1] ? args[at + 1] : join(dirname(fileURLToPath(import.meta.url)), '..', '..');
  const inv = inventory(root, { withFiles: args.includes('--files') });
  process.stdout.write(args.includes('--md') ? toMarkdown(inv) : `${JSON.stringify(inv, null, 2)}\n`);
}
