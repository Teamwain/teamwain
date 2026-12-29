// core/repomap/build.mjs — T23d: a small, deterministic map of a repository (`.teamwain/map.md`) so a session does not browse the tree blindly.
// No LLM, no network, no clock: the same files give the same text (sorted everywhere). The map is NOT documentation for the slop guard: it is generated and the
// workflow keeps it current. Sections: tree (depth 3, file counts), entry points, modules (first comment / exported names), tests, configuration.
import { readFileSync, readdirSync, statSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, posix, dirname } from 'node:path';
import { matcher } from '#core/checks/slop-guard.mjs';

/** Where the map lives (relative to the repo root) and the hard ceiling of its lines (one source for the CLI, the workflow and the tests). */
export const MAP_PATH = '.teamwain/map.md';
/** T88d (#823): the branch the workflow writes the map to (only that file; the default branch may be protected). */
export const MAP_BRANCH = 'teamwain-map';
export const MAP_MAX_LINES = 200;
/** Line budget of each section; the sum plus the headings stays below MAP_MAX_LINES (a test pins it). */
export const SECTION_LINES = Object.freeze({ tree: 55, entry: 30, modules: 65, tests: 12, config: 14 });
export const TREE_DEPTH = 3;
const COMMENT_MAX = 100;
const READ_BYTES = 65536;

/** Directories that are never mapped, at any depth. */
export const IGNORED_DIRS = Object.freeze(['node_modules', '.git', 'dist', 'build', 'out', 'coverage', '.next', '.astro', '.turbo', '.cache', '.venv', '__pycache__', 'vendor', '.teamwain-src', '.teamwain']);
const SOURCE_EXT = new Set(['.mjs', '.js', '.cjs', '.ts', '.tsx', '.jsx', '.astro', '.py', '.go', '.rs', '.java', '.kt', '.swift', '.dart', '.sh']);
const TEST_DIRS = new Set(['__tests__', 'test', 'tests', 'spec', 'specs']);
const TEST_FILE_RE = /\.(test|spec)\.[a-z]+$|(^|\/)test_[^/]+\.py$|_test\.(go|py)$/;
const ENTRY_NAMES = ['index', 'main', 'mod', '__init__'];
const CONFIG_RE = /^(\.[a-z]+rc(\.[a-z]+)?|[^/]*\.config\.[a-z]+|tsconfig[^/]*\.json|package\.json|teamwain[^/]*\.json|Dockerfile|docker-compose[^/]*\.ya?ml|\.env\.example|Makefile|pyproject\.toml|requirements\.txt|\.gitignore|firebase\.json|vite\.config\.[a-z]+)$/;

/** One line of `.gitignore` -> globs for `matcher` (negations and comments are skipped: the map errs on the side of showing more). */
export function gitignoreGlobs(text) {
  const out = [];
  for (const raw of String(text).split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || line.startsWith('!')) continue;
    const dirOnly = line.endsWith('/');
    const body = line.replace(/\/+$/, '').replace(/^\//, '');
    if (!body) continue;
    const anchored = line.startsWith('/') || body.includes('/');
    const base = anchored ? body : `**/${body}`;
    out.push(`${base}/**`);
    if (!dirOnly) out.push(base);
  }
  return out;
}

/** Walk the repo (result sorted, no symlinks followed) and return the relative file paths. `.gitignore` of the root and the built-in ignores apply; the map file itself is skipped. */
export function listFiles(root) {
  const ignoreFile = join(root, '.gitignore');
  const ignored = matcher(existsSync(ignoreFile) ? gitignoreGlobs(readFileSync(ignoreFile, 'utf8')) : []);
  const out = [];
  const walk = (rel) => {
    const entries = readdirSync(join(root, rel), { withFileTypes: true });
    for (const e of entries) {
      const p = rel ? `${rel}/${e.name}` : e.name;
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) { if (!IGNORED_DIRS.includes(e.name) && !ignored(p)) walk(p); continue; }
      if (e.isFile() && p !== MAP_PATH && !ignored(p)) out.push(p);
    }
  };
  walk('');
  return out.sort(); // the one place that fixes the order: the readdir order of a disk is not stable
}

const isTestFile = (f) => TEST_FILE_RE.test(f) || f.split('/').some((s) => TEST_DIRS.has(s));
const isSource = (f) => SOURCE_EXT.has(posix.extname(f)) && !isTestFile(f);
const clip = (s, n = COMMENT_MAX) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
/** Cut a section to `max` lines; a cut ends with one line saying how many were left out. */
const fit = (lines, max) => (lines.length <= max ? lines : [...lines.slice(0, max - 1), `- … +${lines.length - max + 1} more`]);

// First useful comment line of a source text (line comment, block comment, hash comment, docstring), skipping shebangs and lint pragmas. '' = none.
export function firstComment(text) {
  const skip = /^(eslint|@ts-|prettier|istanbul|c8 |global |-\*-|use strict|slop-ok)/i;
  let block = null; // closing token of an open block comment
  for (const raw of text.split('\n').slice(0, 40)) {
    let line = raw.trim();
    if (block === null) {
      if (!line || line.startsWith('#!')) continue;
      if (line.startsWith('/*')) { block = '*/'; line = line.slice(2); }
      else if (line.startsWith('"""') || line.startsWith("'''")) { block = line.slice(0, 3); line = line.slice(3); }
      else if (line.startsWith('//') || line.startsWith('#')) line = line.replace(/^(\/\/+|#+)\s?/, '');
      else if (line.startsWith('<!--')) { block = '-->'; line = line.slice(4); }
      else break; // code starts: no leading comment
    }
    if (block !== null && line.includes(block)) { line = line.slice(0, line.indexOf(block)); block = null; }
    line = line.replace(/^\*+\s?/, '').trim();
    if (line && !skip.test(line) && /[A-Za-z]/.test(line)) return clip(line);
  }
  return '';
}

/** Names exported at the top level (JS / TS: `export ...`; Python: top-level def / class), in file order, max `limit`. */
export function exportNames(text, ext, limit = 6) {
  const names = [];
  const add = (n) => { if (n && !names.includes(n)) names.push(n); };
  if (['.mjs', '.js', '.cjs', '.ts', '.tsx', '.jsx'].includes(ext)) {
    for (const m of text.matchAll(/^export\s+(?:default\s+)?(?:async\s+)?(?:function\*?|class|const|let|var)\s+([A-Za-z_$][\w$]*)/gm)) add(m[1]);
    for (const m of text.matchAll(/^export\s*\{([^}]*)\}/gm)) for (const part of m[1].split(',')) add(part.trim().split(/\s+as\s+/).pop().trim());
  } else if (ext === '.py') {
    for (const m of text.matchAll(/^(?:async\s+)?(?:def|class)\s+([A-Za-z_]\w*)/gm)) if (!m[1].startsWith('_')) add(m[1]);
  }
  return names.slice(0, limit);
}

const readHead = (root, f) => { try { return readFileSync(join(root, f), 'utf8').slice(0, READ_BYTES); } catch { return ''; } };
const dirOf = (f) => (f.includes('/') ? f.slice(0, f.lastIndexOf('/')) : '');

/** Tree lines: directories to TREE_DEPTH with recursive file counts; too long -> the deepest level is dropped until it fits (coverage over detail). */
export function treeLines(files, max = SECTION_LINES.tree) {
  const counts = new Map();
  for (const f of files) {
    const parts = f.split('/').slice(0, -1);
    for (let i = 1; i <= parts.length; i++) { const d = parts.slice(0, i).join('/'); counts.set(d, (counts.get(d) ?? 0) + 1); }
  }
  for (let depth = TREE_DEPTH; depth >= 1; depth--) {
    const lines = [...counts.keys()].filter((d) => d.split('/').length <= depth).sort().map((d) => `${'  '.repeat(d.split('/').length - 1)}- ${posix.basename(d)}/ (${counts.get(d)})`);
    if (lines.length <= max || depth === 1) return fit(lines, max);
  }
  return [];
}

/** Modules: directories of depth 1-2 with source files of their own (tests excluded). One line: main file, first comment or exported names. */
export function moduleLines(root, files, max = SECTION_LINES.modules) {
  const byDir = new Map();
  for (const f of files.filter(isSource)) {
    const d = dirOf(f);
    if (!d || d.split('/').length > 2) continue;
    byDir.set(d, [...(byDir.get(d) ?? []), f]);
  }
  const lines = [];
  for (const d of [...byDir.keys()].sort()) {
    const own = byDir.get(d).sort();
    const main = own.find((f) => ENTRY_NAMES.includes(posix.basename(f, posix.extname(f)))) ?? own[0];
    const text = readHead(root, main);
    const ext = posix.extname(main);
    const note = firstComment(text);
    const names = exportNames(text, ext);
    const tail = clip([note, names.length ? `exports: ${names.join(', ')}` : ''].filter(Boolean).join(' · '), 170);
    lines.push(`- \`${d}\` (${own.length}) ${posix.basename(main)}${tail ? ` — ${tail}` : ''}`);
  }
  return fit(lines, max);
}

/** Entry points: `bin/*`, package.json scripts (names + command), workflows. */
export function entryLines(root, files, max = SECTION_LINES.entry) {
  const lines = files.filter((x) => /^bin\/[^/]+$/.test(x)).map((f) => `- \`${f}\``);
  const wf = files.filter((x) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(x)).map((x) => posix.basename(x));
  if (wf.length) lines.push(`- workflows (\`.github/workflows\`): ${clip(wf.join(', '), 150)}`);
  try {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
    for (const name of Object.keys(pkg.scripts ?? {}).sort()) lines.push(`- npm run ${name} — ${clip(String(pkg.scripts[name]), 70)}`);
  } catch { /* no package.json or not JSON: no scripts to list */ }
  return fit(lines, max);
}

/** Tests: per top-level folder the number of test files and the folder names they sit in. */
export function testLines(files, max = SECTION_LINES.tests) {
  const groups = new Map();
  for (const f of files.filter(isTestFile)) {
    const top = f.includes('/') ? f.split('/')[0] : '.';
    const g = groups.get(top) ?? { n: 0, where: new Set() };
    g.n += 1;
    g.where.add(f.split('/').find((s) => TEST_DIRS.has(s)) ?? '*.test files');
    groups.set(top, g);
  }
  return fit([...groups.keys()].sort().map((k) => `- \`${k}/\`: ${groups.get(k).n} test files (${[...groups.get(k).where].sort().join(', ')})`), max);
}

/** Configuration: well-known config files at any depth <= 2, plus the top-level hidden config folders. */
export function configLines(files, max = SECTION_LINES.config) {
  const hit = files.filter((f) => f.split('/').length <= 2 && CONFIG_RE.test(posix.basename(f))).sort();
  return fit(hit.map((f) => `- \`${f}\``), max);
}

/** The whole map as text (ends with one newline, never longer than MAP_MAX_LINES). */
export function buildMapText(root) {
  const files = listFiles(root);
  const sections = [
    ['Tree (dirs, depth ≤ 3, recursive file counts)', treeLines(files)],
    ['Entry points', entryLines(root, files)],
    ['Modules (directory (source files) main file — first comment · exports)', moduleLines(root, files)],
    ['Tests', testLines(files)],
    ['Configuration', configLines(files)],
  ];
  const out = ['# Repo map', '', `Generated by \`teamwain repomap\` — do not edit by hand. ${files.length} files.`];
  for (const [title, body] of sections) if (body.length) out.push('', `## ${title}`, ...body);
  return `${fit(out, MAP_MAX_LINES).join('\n')}\n`;
}

/** Write the map (creates `.teamwain/`). @returns {{ path: string, lines: number, changed: boolean }} */
export function writeMap(root) {
  const text = buildMapText(root);
  const path = join(root, MAP_PATH);
  const before = existsSync(path) ? readFileSync(path, 'utf8') : null;
  if (before !== text) { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); }
  return { path: MAP_PATH, lines: text.split('\n').length - 1, changed: before !== text };
}

/** `--check`: does the committed map equal the fresh one? @returns {{ ok: boolean, reason?: 'missing'|'differs' }} */
export function checkMap(root) {
  const path = join(root, MAP_PATH);
  if (!existsSync(path) || !statSync(path).isFile()) return { ok: false, reason: 'missing' };
  return readFileSync(path, 'utf8') === buildMapText(root) ? { ok: true } : { ok: false, reason: 'differs' };
}
