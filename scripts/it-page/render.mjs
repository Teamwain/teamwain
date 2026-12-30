#!/usr/bin/env node
// scripts/it-page/render.mjs - T57 (#554): keeps docs/pro-it.md and docs/for-it.md in step with the code. It renders the GENERATED permission block from the workflows a project
// gets and from worker/github-app.json, and it moves the `#L<n>` of every evidence link `[..](../file#L<n> "text of that line")` to the line that holds the text.
//   node scripts/it-page/render.mjs            check (exit 1 = stale)
//   node scripts/it-page/render.mjs --write    rewrite the two pages
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parse } from 'yaml';
import { templateFiles } from '#core/template/build.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const WORKFLOWS_DIR = 'templates/workflows';
const APP_FILE = 'worker/github-app.json';
export const PAGES = Object.freeze({ cs: 'docs/pro-it.md', en: 'docs/for-it.md' });
export const START = '<!-- GENERATED:permissions START (node scripts/it-page/render.mjs --write) -->';
export const END = '<!-- GENERATED:permissions END -->';
/** A cited line may be this far from the line that holds the text before the page counts as stale (edits above it must not turn every pull request red). */
export const LINE_TOLERANCE = 20;

const TEXT = {
  cs: { app: 'Oprávnění GitHub App (jen s webovým průvodcem)', right: 'Právo `GITHUB_TOKEN`', fresh: 'Nový projekt ze šablony', extra: 'Jen s volitelnými adaptéry', secrets: 'Secrets, které čtou workflowy nového projektu' },
  en: { app: 'GitHub App permissions (web wizard only)', right: '`GITHUB_TOKEN` permission', fresh: 'New project from the template', extra: 'Only with optional adapters', secrets: 'Secrets read by the workflows of a new project' },
};

/** `scope: level` granted anywhere in a workflow file. A job without an explicit map (or with `write-all`) is an error: it must never be silently missing. */
export function grants(name, text) {
  const doc = parse(text);
  const out = new Set();
  for (const [id, job] of Object.entries(doc.jobs)) {
    const p = job.permissions ?? doc.permissions;
    if (!p || typeof p !== 'object') throw new Error(`${name}: job "${id}" has no explicit permissions map`);
    for (const [scope, level] of Object.entries(p)) if (level !== 'none') out.add(`${scope}: ${level}`);
  }
  return out;
}

/** Workflow sources: `fresh` = what the template repository holds, `extra` = the rest of templates/workflows. Keys are file names without the `teamwain-` prefix of installed files. */
export function sources() {
  const short = (f) => f.replace(/^.*\//, '').replace(/^teamwain-(?!bootstrap)/, '');
  const fresh = new Map();
  for (const [path, f] of templateFiles().files) if (path.startsWith('.github/workflows/')) fresh.set(short(path), f.text);
  const extra = new Map();
  for (const f of readdirSync(join(ROOT, WORKFLOWS_DIR)).sort()) if (f.endsWith('.yml') && !fresh.has(f)) extra.set(f, readFileSync(join(ROOT, WORKFLOWS_DIR, f), 'utf8'));
  return { fresh, extra, app: JSON.parse(readFileSync(join(ROOT, APP_FILE), 'utf8')) };
}

const list = (names) => (names.length ? names.map((n) => `\`${n.replace(/\.yml$/, '')}\``).join(', ') : '-');

export function renderBlock(lang, { fresh, extra, app }) {
  const t = TEXT[lang];
  const byGrant = new Map();
  for (const [column, files] of [fresh, extra].entries()) {
    for (const [name, text] of files) {
      for (const g of grants(name, text)) {
        if (!byGrant.has(g)) byGrant.set(g, [[], []]);
        byGrant.get(g)[column].push(name);
      }
    }
  }
  const secrets = [...new Set([...fresh.values()].flatMap((x) => [...x.matchAll(/secrets\.([A-Z0-9_]+)/g)].map((m) => m[1])))].sort();
  return [
    START,
    `${t.app}: ${Object.entries(app.default_permissions).map(([k, v]) => `\`${k}: ${v}\``).join(', ')}.`,
    '',
    `| ${t.right} | ${t.fresh} | ${t.extra} |`,
    '|---|---|---|',
    ...[...byGrant.keys()].sort().map((g) => `| \`${g}\` | ${list(byGrant.get(g)[0].sort())} | ${list(byGrant.get(g)[1].sort())} |`),
    '',
    `${t.secrets}: ${secrets.map((s) => `\`${s}\``).join(', ')}.`,
    END,
  ].join('\n');
}

// the title is "double" quoted, or 'single' quoted when the cited line holds a double quote (a whole assignment: NAME = "value")
const EVIDENCE_RE = /\]\(\.\.\/([^)#\s]+)#L(\d+) (?:"([^"]+)"|'((?:[^']|'(?!\)))+)')\)/g;

/** Every evidence link of a page: the cited line and the lines of the file that hold the text. */
export function evidence(text, read = (f) => readFileSync(join(ROOT, f), 'utf8')) {
  return [...text.matchAll(EVIDENCE_RE)].map((m) => {
    const anchor = m[3] ?? m[4];
    const hits = read(m[1]).split('\n').flatMap((l, i) => (l.includes(anchor) ? [i + 1] : []));
    return { file: m[1], line: Number(m[2]), anchor, hits, near: hits.slice().sort((a, b) => Math.abs(a - m[2]) - Math.abs(b - m[2]))[0] };
  });
}

/** The page as the code says it now. */
export function renderPage(lang, text, src = sources()) {
  const from = text.indexOf(START);
  const to = text.indexOf(END);
  if (from < 0 || to < from) throw new Error(`${PAGES[lang]}: the GENERATED:permissions markers are missing`);
  const found = evidence(text);
  let i = 0;
  const withLines = text.slice(0, from) + renderBlock(lang, src) + text.slice(to + END.length);
  return withLines.replace(EVIDENCE_RE, (whole) => { const e = found[i++]; return e.near ? whole.replace(/#L\d+ /, `#L${e.near} `) : whole; });
}

export function main(argv = process.argv.slice(2)) {
  const write = argv.includes('--write');
  let stale = 0;
  for (const [lang, file] of Object.entries(PAGES)) {
    const text = readFileSync(join(ROOT, file), 'utf8');
    const next = renderPage(lang, text);
    const gone = evidence(text).filter((e) => !e.near);
    for (const e of gone) console.error(`${file}: "${e.anchor}" is not in ${e.file} - fix the claim`);
    if (gone.length || (!write && next !== text)) stale++;
    if (write && next !== text) writeFileSync(join(ROOT, file), next);
  }
  if (stale) console.error('pages are stale: node scripts/it-page/render.mjs --write');
  return stale ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = main();
