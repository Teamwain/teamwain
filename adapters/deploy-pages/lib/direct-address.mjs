// A screen inside the app opens by its own address too (T235, #1512). GitHub Pages answers an address without a file with `404.html` of the site; for an app with ONE page that is the app itself.
// Only adds a file, and only when it helps: an own `404.html` and a web with more pages stay as they are. An app with relative addresses of its files (the starter: `./assets/x.js`) also gets a `<base>` there (T239, #1537).
// Pure file work on the staged site.
import { lstatSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { UI_TARGET } from './options.mjs';
import { BUNDLE_TARGET } from './preview-bundle.mjs';

export const PAGE = 'index.html';
export const NOT_FOUND = '404.html';

const ATTRS = `(?:"[^"]*"|'[^']*'|[^'">])*`;
const TOKEN = new RegExp(`<!--[\\s\\S]*?-->|<(script|style|title|textarea)\\b(${ATTRS})>([\\s\\S]*?)</\\1\\s*>|<([a-z][a-z0-9-]*)\\b(${ATTRS})>`, 'gi');
const ATTR = /([^\s=/"'>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
const ADDRESSES = new Set(['src', 'href', 'xlink:href', 'poster', 'data']);
/** A `<link>` that only names another page; the browser loads nothing from it. */
const NAMING_LINK = /^\s*(?:canonical|alternate|author|help|license|next|prev|search|me)\s*$/i;
const SETS = new Set(['srcset', 'imagesrcset']);
/** The same place from every address: another website, `data:`, from the root (`/x`), a place on the page. */
const FIXED = /^(?:[a-z][a-z0-9+.-]*:|[/\\#?]|$)/i;
const CSS_URL = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)"'\s]+))\s*\)|@import\s+(?:"([^"]*)"|'([^']*)')/gi;
const JS_PATH = /["'`](\.{1,2}\/[^"'`\s]*)["'`]/g; // `import "./x.js"`, `fetch("./x.json")`, an import map

const relative = (v) => !FIXED.test(v.trim());
const inCss = (text) => [...text.matchAll(CSS_URL)].map((m) => m.slice(1).find((v) => v !== undefined));

/** The first address the page LOADS (a link or a form does not count: it is opened only by a person) that means another file when the page is opened from a deeper address, else `null`. */
export function relativeAddress(html) {
  const found = [];
  for (const [whole, raw, rawAttrs, body, name, attrs] of html.matchAll(TOKEN)) {
    if (whole.startsWith('<!--')) continue;
    const tag = (raw ?? name).toLowerCase();
    const list = [...(rawAttrs ?? attrs).matchAll(ATTR)].map((m) => [m[1].toLowerCase(), m[2] ?? m[3] ?? m[4] ?? '']);
    const opensOnly = tag === 'a' || tag === 'area' || (tag === 'link' && list.some(([key, value]) => key === 'rel' && NAMING_LINK.test(value)));
    for (const [key, value] of list) {
      if (tag === 'base' && key === 'href' && value.trim() && !relative(value) && !/^[#?]/.test(value.trim())) return null; // a fixed base: every other address counts from it
      if (ADDRESSES.has(key) && !(opensOnly && key.endsWith('href'))) found.push(value);
      else if (SETS.has(key)) found.push(...value.trim().split(/,\s+/).map((part) => part.trim().split(/\s+/)[0]));
      else if (key === 'style') found.push(...inCss(value.replace(/&quot;/g, '"').replace(/&#39;/g, "'")));
    }
    if (tag === 'style') found.push(...inCss(body));
    if (tag === 'script') found.push(...[...body.matchAll(JS_PATH)].map((m) => m[1]));
  }
  return found.find(relative)?.trim() ?? null;
}

/** Does the page say itself from where its relative addresses count? A second `<base>` would silently win over it. */
export const hasBase = (html) => [...html.matchAll(TOKEN)].some((m) => m[4]?.toLowerCase() === 'base');

/** Another page of the web, in any folder (`about/index.html` is a page too), else `null`; the dashboard is not a part of the app. */
function otherPage(site) {
  const walk = (rel) => {
    for (const e of readdirSync(join(site, rel), { withFileTypes: true })) {
      const at = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) { const inside = at === UI_TARGET ? null : walk(at); if (inside) return inside; } else if (/\.html?$/i.test(e.name) && at !== PAGE) return at;
    }
    return null;
  };
  return walk('');
}

/** Everything that may stand before the content of `<head>`; always matches (a page without `<head>` gets the guard where its head would begin). In latin1, so the BOM is three characters. */
const HEAD_START = new RegExp(`^(?:\\xEF\\xBB\\xBF)?(?:\\s+|<!--(?!-?>)[\\s\\S]*?-->|<!doctype[^>]*>)*(?:<html(?:\\s${ATTRS})?>(?:\\s+|<!--(?!-?>)[\\s\\S]*?-->)*)?(?:<head(?:\\s${ATTRS})?>)?`, 'i');

/** JS regex of the folder of the site at the start of an address: `/<repo>`, or nothing on an own domain. The one place that knows it, for the guard and for the base. */
const siteFolder = (repo) => `/^\\/+${String(repo).split('/').at(-1).replace(/[^\w-]/g, '\\$&')}(?=\\/|$)/i`;

/**
 * GitHub Pages answers with `404.html` for the WHOLE site, so a preview that is not published (yet, or any more) would show the live app to a person who approves a change. This script stands first
 * in the page: below `preview/pr-<N>` and the dashboard it writes one sentence and turns the rest of the page into hidden text, so nothing of the app runs. The site is at `/` or at `/<repo>/`.
 * The name of the repository is taken off first, once: in a repository named `teamwain` the address `/teamwain/stock` is a screen of the app.
 */
export function guard(repo) {
  return `<script>if(/^\\/+(?:${BUNDLE_TARGET}\\/+pr-\\d+|${UI_TARGET})(?:\\/|$)/i.test(location.pathname.replace(${siteFolder(repo)},"")))`
    + 'document.write("<title>404</title><p>This page is not here. If it is a preview of a change, it is not published yet or it was already removed.</p><plaintext hidden>")</script>';
}

/**
 * For an app with relative addresses: writes `<base href="/<repo>/">` (`/` on an own domain) before anything the page loads, so every file is found as from the first page. Stands behind the guard, which turns it into text on a missing preview.
 * A base also moves the links `#part`, `?tab=2` and the empty one to the first page; just before the browser follows such a link it gets the address of the open screen, then its own text back.
 * The listener goes to the end of the line with every click: a router of the app sees the link as it was written, and a link it handled itself (`preventDefault`) is left alone.
 */
export function rebase(repo) {
  return `<script>(()=>{const p=location.pathname,rest=p.replace(${siteFolder(repo)},"");`
    + 'document.write(\'<base href="\'+p.slice(0,p.length-rest.length).replace(/^\\/+/,"/")+\'/">\');'
    + 'const keep=(e)=>{const a=e.composedPath().find((n)=>/^(a|area)$/i.test(n.localName)),h=a&&a.getAttribute("href");'
    + 'if(h==null||e.defaultPrevented||!/^\\s*([#?]|$)/.test(h))return;a.setAttribute("href",new URL(h,location.href).href);setTimeout(()=>a.setAttribute("href",h))};'
    + 'for(const t of["click","auxclick"])addEventListener(t,()=>{removeEventListener(t,keep);addEventListener(t,keep)},true)})()</script>';
}

const present = (path) => { try { return lstatSync(path); } catch (e) { if (e?.code === 'ENOENT') return null; throw e; } };

/**
 * @param {string} site the staged site folder
 * @param {string} repo `owner/name`; the site may be published below `/<name>/`
 * @returns {{ status: 'added'|'no-app'|'own'|'more-pages'|'own-base', based?: true, address?: string, page?: string }} `added` = `404.html` is `index.html` with the guard (`based` = and with the base); anything else = nothing was written
 */
export function addDirectAddress(site, repo) {
  const page = join(site, PAGE);
  if (!present(page)?.isFile()) return { status: 'no-app' };
  if (present(join(site, NOT_FOUND))) return { status: 'own' };
  const other = otherPage(site);
  if (other) return { status: 'more-pages', page: other };
  const text = readFileSync(page, 'utf8');
  const address = relativeAddress(text);
  if (address !== null && hasBase(text)) return { status: 'own-base', address };
  const html = readFileSync(page, 'latin1'); // byte for byte, whatever the encoding
  const at = HEAD_START.exec(html)[0].length;
  writeFileSync(join(site, NOT_FOUND), html.slice(0, at) + guard(repo) + (address === null ? '' : rebase(repo)) + html.slice(at), { encoding: 'latin1', flag: 'wx' });
  return address === null ? { status: 'added' } : { status: 'added', based: true };
}

const plain = (v) => v.replace(/[\s\p{C}`]+/gu, ' ').slice(0, 100);

/** One line for the run (`::notice::` = shown in its summary), or `null` = nothing to say. The names come from the build: one short line, so they cannot write a command of the workflow. */
export function directAddressLine({ status, based, address = '', page = '' }) {
  if (status === 'added') return `deploy-pages: a screen inside the app opens by its own address too (\`${NOT_FOUND}\` = \`${PAGE}\`; a missing preview never shows the app${based ? '; a `<base>` there finds the files the app loads by relative addresses' : ''}).`;
  const why = { 'own-base': `\`${PAGE}\` has its own \`<base>\` and still loads files by relative addresses (\`${plain(address)}\`)`, 'more-pages': `the web has another page (\`${plain(page)}\`), so an unknown address stays a real 404` }[status];
  return why ? `::notice::deploy-pages: only the first page of the app opens by its address; a screen inside it does not, because ${why}.` : null;
}
