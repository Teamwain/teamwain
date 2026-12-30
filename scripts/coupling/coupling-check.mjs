// Machine inventory of coupling to the upstream project (names in patterns.json) (patterns.json) + CI gate (--max-file).
import { readFileSync, readdirSync, writeFileSync, statSync, existsSync } from 'node:fs';
import { join, dirname, relative, resolve, posix } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const PATTERNS_FILE = join(HERE, 'patterns.json');
const REL_CATEGORY = 'cesta-pm';
const TEXT_EXT = /\.(mjs|js|json|md|yml|yaml|sh|txt|service|timer)$/;
const IMPORT_RE = /(?:from\s+|import\s*\(\s*|require\(\s*)['"](\.{1,2}\/[^'"]+)['"]/g;

export function loadPatterns(file = PATTERNS_FILE) {
  const cfg = JSON.parse(readFileSync(file, 'utf8'));
  const ci = new Set(cfg.caseInsensitive ?? []);
  const cats = {};
  for (const [cat, list] of Object.entries(cfg.categories)) {
    cats[cat] = list.map((p) => new RegExp(p, ci.has(cat) || ci.has(p) ? 'i' : ''));
  }
  return { cfg, cats, testRe: new RegExp(cfg.testPathRegex) };
}

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (TEXT_EXT.test(name)) out.push(p);
  }
  return out;
}

function globToRe(g) {
  return new RegExp('^' + g.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*'));
}

export function areaOf(rel, cfg) {
  for (const [area, prefixes] of Object.entries(cfg.areas)) {
    if (prefixes.some((p) => globToRe(p).test(rel))) return area;
  }
  return cfg.defaultArea;
}

export function scan(root, { excludeTests = false, patterns = loadPatterns() } = {}) {
  const { cfg, cats, testRe } = patterns;
  const absRoot = resolve(root);
  const hits = [];
  for (const file of walk(absRoot).sort()) {
    const rel = relative(absRoot, file).split('\\').join('/');
    if (excludeTests && testRe.test(rel)) continue;
    const area = areaOf(rel, cfg);
    const lines = readFileSync(file, 'utf8').split('\n');
    lines.forEach((line, i) => {
      for (const [cat, res] of Object.entries(cats)) {
        if (res.some((re) => re.test(line))) hits.push({ file: rel, line: i + 1, category: cat, area });
      }
      for (const m of line.matchAll(IMPORT_RE)) {
        const target = posix.normalize(posix.join(posix.dirname(rel), m[1]));
        if (target.startsWith('..')) hits.push({ file: rel, line: i + 1, category: REL_CATEGORY, area });
      }
    });
  }
  return hits;
}

export function summarize(hits) {
  const counts = {};
  for (const h of hits) {
    counts[h.category] ??= {};
    counts[h.category][h.area] = (counts[h.category][h.area] ?? 0) + 1;
  }
  return counts;
}

export function compareToMax(counts, max) {
  const regressions = [];
  for (const [cat, areas] of Object.entries(counts)) {
    for (const [area, n] of Object.entries(areas)) {
      const allowed = max?.[cat]?.[area] ?? 0;
      if (n > allowed) regressions.push({ category: cat, area, count: n, allowed });
    }
  }
  return regressions;
}

function parseArgs(argv) {
  const o = { excludeTests: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--root') o.root = argv[++i];
    else if (a === '--json') o.json = argv[++i];
    else if (a === '--max-file') o.maxFile = argv[++i];
    else if (a === '--max-key') o.maxKey = argv[++i];
    else if (a === '--exclude-tests') o.excludeTests = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  if (!o.root) throw new Error('Usage: --root <dir> [--exclude-tests] [--json <file>] [--max-file <file>] [--max-key <name>]');
  return o;
}

export function run(argv, log = console.log) {
  const o = parseArgs(argv);
  const withTests = scan(o.root);
  const hits = o.excludeTests ? scan(o.root, { excludeTests: true }) : withTests;
  const counts = summarize(hits);
  if (o.json) {
    const noTests = o.excludeTests ? counts : summarize(scan(o.root, { excludeTests: true }));
    writeFileSync(o.json, JSON.stringify({ withTests: summarize(withTests), withoutTests: noTests }, null, 2) + '\n');
  }
  if (o.maxFile) {
    if (!existsSync(o.maxFile)) throw new Error(`Max file not found: ${o.maxFile}`);
    const stored = JSON.parse(readFileSync(o.maxFile, 'utf8'));
    // --max-key selects a standalone section (e.g. "core") instead of withTests/withoutTests.
    const max = o.maxKey ? stored[o.maxKey] : o.excludeTests ? stored.withoutTests : stored.withTests;
    if (!max) throw new Error(`Max key not found in ${o.maxFile}: ${o.maxKey}`);
    const bad = compareToMax(counts, max);
    for (const r of bad) log(`FAIL ${r.category} x ${r.area}: ${r.count} > ${r.allowed}`);
    if (bad.length) return 1;
    log('coupling gate OK');
    return 0;
  }
  for (const h of hits) log(`${h.file}:${h.line}:${h.category}`);
  for (const [cat, areas] of Object.entries(counts)) log(`# ${cat}: ${JSON.stringify(areas)}`);
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = run(process.argv.slice(2));
  } catch (e) {
    console.error(e.message);
    process.exitCode = 2;
  }
}
