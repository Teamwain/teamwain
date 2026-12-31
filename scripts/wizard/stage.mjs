#!/usr/bin/env node
// scripts/wizard/stage.mjs — assembles the static site of the install wizard (T28c, #467): the page (`wizard/`), the look (`brand/`), its catalogs and the EXISTING advisor parser of the factory.
//   node scripts/wizard/stage.mjs <dest>            copies the site into <dest> (created)
//   node scripts/wizard/stage.mjs <dest> --serve [port]   ... and serves it on 127.0.0.1 (a manual walk: open /?demo=1)
// No bundler: files are copied as they are, only the page for a file is put together from its parts (file-page.mjs) and the texts get the spaces that do not break. The backend origin of `wizard/config.json` is written into `connect-src` of the page (an empty `backendUrl` = same origin only).
import { copyFileSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import langs from '../../wizard/js/langs.js';
import { catalogOf, FILE_PAGE, FILE_PAGES, FILE_SCRIPTS, TOPICS, filePage, topicsModule } from './file-page.mjs';

export const ROOT = resolve(fileURLToPath(new URL('../../', import.meta.url)));
export const WIZARD_DIR = join(ROOT, 'wizard');
/** The look of Teamwain (theme, fonts, mark), published next to the page as `brand/` (T85b). */
export const BRAND_DIR = join(ROOT, 'brand');
/** The parser the wizard reuses (a result block of the advisor): the module and the two it imports, copied unchanged next to the page. */
export const PARSER_FILES = Object.freeze(['advisor-result.mjs', 'catalog.mjs', 'select.mjs']);
/** T86b5 (#978): the signed-in overview, published as `prehled/` (DESK_PATH of worker/src/session.mjs). Not in `ui/`: that folder goes to the public Pages of every project. */
export const DESK_DIR = join(ROOT, 'deploy', 'start', 'prehled');
/** What it shares with the public overview (`ui/`), copied unchanged. */
export const DESK_SHARED = Object.freeze(['app.css', 'js/keep.js', 'js/render-desk.js', 'js/strings-desk.js']);
const DESK_PAGE = 'prehled/index.html';
const DESK_MARK = '<!-- policy: scripts/wizard/stage.mjs -->';
/** Files of `wizard/` that are not copied: the CommonJS marker for node, and the sources of the page for a file (`generatedFiles`). */
export const NOT_PUBLISHED = Object.freeze(['package.json', FILE_PAGE, ...FILE_SCRIPTS]);
/** The texts of one language: the published file also has the spaces that do not break (catalogOf). */
const CATALOG = /^locales\/([\w-]+)\/wizard\.json$/;
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.md': 'text/markdown; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8' };

/** Relative POSIX paths of the regular files under a directory (no links), sorted. */
function walk(dir) {
  const out = [];
  const rec = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) { if (e.name !== '__tests__') rec(p); } else if (e.isFile()) out.push(relative(dir, p).split(sep).join('/'));
    }
  };
  rec(dir);
  return out.sort();
}

/** Origin of the backend for `connect-src`: `''` (same origin) or a plain https origin; anything else is refused. */
export function backendOrigin(url) {
  if (!url) return '';
  const u = new URL(url);
  if (u.protocol !== 'https:' || u.username || u.password || u.pathname !== '/' || u.search || u.hash) throw new Error(`backendUrl must be a plain https origin, got ${JSON.stringify(url)}`);
  return u.origin;
}

/** The page with `origin` added to `connect-src` (T61): the ONE place that edits the policy; stage.mjs writes it into index.html, deploy/start/headers.mjs into `_headers`. */
export function withBackendCsp(html, origin) {
  return origin ? html.replace("connect-src 'self' ", `connect-src 'self' ${origin} `) : html;
}

/** The Content-Security-Policy of the published page for a backend origin (read from the `<meta>` of wizard/index.html after `withBackendCsp`). */
export function wizardCsp(origin) {
  const m = withBackendCsp(readFileSync(join(WIZARD_DIR, 'index.html'), 'utf8'), origin).match(/http-equiv="Content-Security-Policy" content="([^"]+)"/);
  if (!m) throw new Error('wizard/index.html has no Content-Security-Policy meta');
  return m[1];
}

/** The policy of the signed-in overview: the one of the wizard without GitHub, which that page never asks itself. The headers of the wizard hold for it too; both apply, so the stricter one wins. */
export function deskCsp(origin) { return wizardCsp(origin).replace(' https://api.github.com', ''); }

/** Its page with the policy written in; without the place for it nothing is published. */
export function deskPage(html, origin) {
  if (html.split(DESK_MARK).length !== 2) throw new Error('prehled/index.html has no place for the Content-Security-Policy');
  return html.replace(DESK_MARK, `<meta http-equiv="Content-Security-Policy" content="${deskCsp(origin)}">`);
}

/** The list `[sourceAbsolute, destRelative]` of everything the site consists of (files read from the repository; the generated ones, if any, are in `generatedFiles`). */
export function siteFiles() {
  const files = walk(WIZARD_DIR).filter((f) => !NOT_PUBLISHED.includes(f)).map((f) => [join(WIZARD_DIR, f), f]);
  files.push(...walk(BRAND_DIR).map((f) => [join(BRAND_DIR, f), `brand/${f}`]));
  for (const l of langs.LANGS) {
    files.push([join(ROOT, 'locales', l, 'wizard.json'), `locales/${l}/wizard.json`]);
  }
  files.push(...walk(DESK_DIR).filter((f) => f !== 'package.json').map((f) => [join(DESK_DIR, f), `prehled/${f}`]), ...DESK_SHARED.map((f) => [join(ROOT, 'ui', f), `prehled/${f}`]));
  files.push([join(ROOT, 'core', 'support', 'answers.json'), 'support/answers.json']); // T136 (#1292): wizard/js/help.js reads them
  for (const f of PARSER_FILES) files.push([join(ROOT, 'core', 'profiles', f), `vendor/profiles/${f}`]);
  return files;
}

/** Files made at stage time: relative name -> text. The page for a file (T73e) is one file with everything in it, it could not load the rest; one for each language (T89g). And the words of sensitive topics (T100e). */
export function generatedFiles() {
  return { ...Object.fromEntries(Object.entries(FILE_PAGES).map(([name, lang]) => [name, filePage(lang)])), [TOPICS]: topicsModule() };
}

/** Copies the site into `dest`; returns the relative names. `opts.backendUrl` (T61, env WIZARD_BACKEND_URL) overrides `backendUrl` of config.json in the copy and in the policy only; `opts.companies` (T288, env ORG_PROJECTS = on) switches the way of a company on there, like the server of the same deploy. */
export function stageWizard(dest, opts = {}) {
  const config = JSON.parse(readFileSync(join(WIZARD_DIR, 'config.json'), 'utf8'));
  const override = opts.backendUrl ? opts.backendUrl : '';
  const origin = backendOrigin(override || config.backendUrl);
  const changed = { ...(override ? { backendUrl: origin } : {}), ...(opts.companies === true ? { companies: true, officeSetup: true } : {}) };
  const names = [];
  for (const [from, rel] of siteFiles()) {
    if (lstatSync(from).isSymbolicLink()) throw new Error(`${from} is a link`);
    mkdirSync(dirname(join(dest, rel)), { recursive: true });
    if (rel === 'index.html' && origin) writeFileSync(join(dest, rel), withBackendCsp(readFileSync(from, 'utf8'), origin));
    else if (rel === DESK_PAGE) writeFileSync(join(dest, rel), deskPage(readFileSync(from, 'utf8'), origin));
    else if (rel === 'config.json' && Object.keys(changed).length) writeFileSync(join(dest, rel), `${JSON.stringify({ ...config, ...changed }, null, 2)}\n`);
    else if (CATALOG.test(rel)) writeFileSync(join(dest, rel), `${JSON.stringify(catalogOf(CATALOG.exec(rel)[1]), null, 2)}\n`);
    else copyFileSync(from, join(dest, rel));
    names.push(rel);
  }
  for (const [rel, text] of Object.entries(generatedFiles())) {
    mkdirSync(dirname(join(dest, rel)), { recursive: true });
    writeFileSync(join(dest, rel), text);
    names.push(rel);
  }
  return names.sort();
}

function serve(dir, port) {
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const file = resolve(dir, `.${path.endsWith('/') ? `${path}index.html` : path}`);
    if (file !== dir && !file.startsWith(dir + sep)) { res.writeHead(403).end(); return; }
    try { res.writeHead(200, { 'Content-Type': MIME[extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' }).end(readFileSync(file)); } catch { res.writeHead(404).end('not found'); }
  });
  return new Promise((ok) => server.listen(port, '127.0.0.1', () => ok(server)));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [dest, flag, port] = process.argv.slice(2);
  if (!dest) { console.error('usage: node scripts/wizard/stage.mjs <dest> [--serve [port]]'); process.exit(2); }
  const abs = resolve(dest);
  const names = stageWizard(abs, { backendUrl: process.env.WIZARD_BACKEND_URL, companies: process.env.ORG_PROJECTS === 'on' });
  console.log(`wizard: ${names.length} files -> ${abs}`);
  if (flag === '--serve') { const s = await serve(abs, Number(port) || 8787); console.log(`serving http://127.0.0.1:${s.address().port}/?demo=1`); }
}
