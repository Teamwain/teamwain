// One HTML file out of a built app (T143, #1306): scripts, styles, pictures and fonts go inside, the manifest and the service worker go out. Pure: a map of files in, a text or a reason out.
// Everything local becomes a `data:` address, never text inside a `<script>` or `<style>`: a `</script` in the code cannot end the element, and `defer` / `type="module"` keep their order.
// When a file of the build would be left behind, the answer is a reason: a link that opens a half of the app is worse than no link.
import { extname, posix } from 'node:path';
import { UI_TARGET } from './options.mjs';
import { SW_FILES } from './preview.mjs';

/** Cap of the finished file. */
export const MAX_APP_BYTES = 20 * 1024 * 1024;
/** Why there is no link; each has a sentence for people in locales/<lang>/cli.json (`app.why.<reason>`). */
export const REASONS = Object.freeze(['signin', 'pages', 'parts', 'size', 'other', 'save']);
const MIME = Object.freeze({
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.avif': 'image/avif', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.otf': 'font/otf', '.eot': 'application/vnd.ms-fontobject',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4', '.mp4': 'video/mp4', '.webm': 'video/webm', '.vtt': 'text/vtt',
});
/** Files the app itself never loads (or loads only as an installed / offline app). */
const NOT_LOADED = /^(?:robots\.txt|humans\.txt|sitemap[^/]*\.xml|CNAME|\.nojekyll|_headers|_redirects|404\.html|favicon\.ico|workbox-[\w-]+\.js|(?:.*\/)?LICENSE[^/]*|.+\.(?:map|LICENSE\.txt))$/;
const ATTRS = `(?:"[^"]*"|'[^']*'|[^'">])*`;
const TOKEN = new RegExp(`<!--[\\s\\S]*?-->|<(script|style|title|textarea)\\b(${ATTRS})>([\\s\\S]*?)</\\1\\s*>|<([a-z][a-z0-9-]*)\\b(${ATTRS})>`, 'gi');
const EXTERNAL = /^(?:[a-z][a-z0-9+.-]*:|\/\/|#|\?|$)/i;
const NEW_URL = /new URL\(\s*(["'`])([^"'`$\\]+)\1\s*,\s*import\.meta\.url\s*\)/g;

// A picture that code draws for certain (`<img src="…">` in a text, `jsx("img", { src: "…" })`); any other mention of a file is refused, because the code may join, compare or import it.
const DRAWN = [/(<img\b[^<>]{0,300}?\ssrc=\\?(["']))([^"'`$\\<>{}\s]+)(?=\\?\2)/g, /((["'`])img\2,\s*\{(?:[^{}]{0,300}?[,\s])?src:\s*(["'`]))([^"'`$\\<>{}\s]+)(?=\3\s*[,}])/g];
// Code that chooses by its address (compared, kept, cut up). Only handing it over (`key(location.pathname)`, as the starter does for its store) is fine.
const READS_PATH = /(?:[=[]|\breturn|\bswitch\s*\()\s*(?:(?:window|self|document|globalThis)\.)?location\.pathname\b|\blocation\.pathname\s*(?:[!=]==?|\[|\.\w)|\{[^{}]*\bpathname\b[^{}]*\}\s*=\s*(?:\w+\.)*location\b/;
const NOT_ASKED = /\.(?:map|LICENSE\.txt)$/; // named only in comments of the build tools
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The first file of `names` that a finished text still asks for by its name (also `%20` / `\u0020` spellings, or a name put together: `${x}.png`), else `null`. */
function stillNamed(texts, names) {
  const list = names.map((f) => { const n = posix.basename(f); return [f, new RegExp(`${n.includes('.') ? '(?<![\\w.-])' : '(?<=["\'`/])'}${escapeRe(n)}(?![\\w-]|\\.\\w)`)]; });
  const kinds = [...new Set(names.map((f) => extname(f)).filter((e) => MIME[e.toLowerCase()]))];
  const joined = kinds.length ? new RegExp(`(?:\\}|\\+\\s*["'\`])(?:${kinds.map(escapeRe).join('|')})\\b`) : null;
  for (const { raw, code } of texts) {
    const text = raw.replace(/data:[\w/+.-]+(?:;[\w=-]+)*;base64,[A-Za-z0-9+/=]*/g, 'data:').replace(/\bhttps?:\/\/[^\s"'`<>\\]+/gi, ''); // what is inside already, and other websites
    const spelled = text.replace(/\\u\{?([0-9a-f]{4})\}?|\\x([0-9a-f]{2})/gi, (m, u, x) => String.fromCharCode(parseInt(u ?? x, 16))).replace(/(?:%[0-9a-f]{2})+/gi, (m) => { try { return decodeURIComponent(m); } catch { return m; } });
    for (const [f, re] of list) if (re.test(text) || re.test(spelled)) return f;
    const part = code && joined?.exec(text);
    if (part) return `a name put together (${part[0]})`;
  }
  return null;
}

// Runs before the app: a service worker that does nothing (its file is not there; code that asks for it without a check must not fall) and a store in memory where the browser refuses the real one (the file opens outside the address of the project).
const GUARD = `<meta charset="utf-8"><script>(function(){try{var n=function(){},t=function(o){return Object.assign(new EventTarget(),o)},g=t({scope:"",installing:null,waiting:null,active:null,update:function(){return Promise.resolve(g)},unregister:function(){return Promise.resolve(true)}});
Object.defineProperty(Navigator.prototype,"serviceWorker",{configurable:true,value:t({controller:null,ready:new Promise(n),startMessages:n,register:function(){return Promise.resolve(g)},getRegistration:function(){return Promise.resolve()},getRegistrations:function(){return Promise.resolve([])}})})}catch(e){}
["localStorage","sessionStorage"].forEach(function(k){try{window[k].getItem("")}catch(e){var m=new Map();Object.defineProperty(window,k,{configurable:true,value:{getItem:function(i){i=String(i);return m.has(i)?m.get(i):null},setItem:function(i,v){m.set(String(i),String(v))},removeItem:function(i){m.delete(String(i))},clear:function(){m.clear()},key:function(n){return Array.from(m.keys())[n]||null},get length(){return m.size}}})}})})()</script>`;

class Refused extends Error { constructor(reason, detail) { super(detail); this.reason = reason; } }
const refuse = (reason, detail) => { throw new Refused(reason, detail); };
const plain = (v) => v.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
const dataUri = (mime, body) => `data:${mime};base64,${Buffer.from(body).toString('base64')}`;
const parseAttrs = (text) => [...text.matchAll(/([^\s=/"'>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)].map((m) => [m[1].toLowerCase(), m[2] ?? m[3] ?? m[4] ?? null]);
const tag = (name, attrs, closed = false) => `<${name}${attrs.map(([k, v]) => (v === null ? ` ${k}` : ` ${k}="${v.replace(/"/g, '&quot;')}"`)).join('')}${closed ? ' /' : ''}>`;

function build(all) {
  const files = new Map([...all].filter(([rel]) => !rel.startsWith(`${UI_TARGET}/`))); // the dashboard is not a part of the app
  if (!files.has('index.html')) refuse('other', 'no index.html');
  const done = new Set(['index.html', ...SW_FILES]);
  const workers = new Set(SW_FILES); // asked for, and answered by GUARD
  const texts = []; // the finished code and styles, for the last check
  const read = (rel) => { done.add(rel); return Buffer.from(files.get(rel)).toString('utf8').replace(/^\uFEFF/, ''); };

  /** The file a local address means (`from` = the file that names it); `null` = not a file of the app (another website, a place on the page). */
  const local = (ref, from = 'index.html') => {
    const v = plain(ref).trim();
    if (EXTERNAL.test(v)) return null;
    let path = v.replace(/[?#].*$/s, '');
    try { path = decodeURIComponent(path); } catch { /* taken as written */ }
    if (path.startsWith('/')) { // an absolute base (`/repo/assets/x.js`): the file is known by its end
      const parts = path.split('/').filter(Boolean);
      while (parts.length > 1 && !files.has(parts.join('/'))) parts.shift();
      return parts.join('/');
    }
    return posix.normalize(posix.join(posix.dirname(from), path));
  };
  const asset = (ref, from) => {
    const rel = local(ref, from);
    if (rel === null) return ref;
    if (!files.has(rel)) refuse('other', `a missing file: ${rel}`);
    const mime = MIME[extname(rel).toLowerCase()] ?? refuse('parts', rel);
    done.add(rel);
    return dataUri(mime, files.get(rel)) + (/#[^#]*$/.exec(ref)?.[0] ?? '');
  };
  const css = (text, from) => {
    const to = cssText(text, from);
    texts.push({ raw: to });
    return to;
  };
  const cssText = (text, from) => text
    .replace(/\/\*[#@] sourceMappingURL=[^*]*\*\/\s*$/, '')
    .replace(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)"'\s]+))\s*\)/gi, (m, a, b, c) => { const ref = a ?? b ?? c; const to = asset(ref, from); return to === ref ? m : `url("${to}")`; });
  const checkJs = (text, name) => {
    if (/\bimport\.meta\.url\b/.test(text)) refuse('parts', `${name} loads other files`);
    if (/\.pushState\s*\(/.test(text)) refuse('pages', `${name} has addresses of its own`); // such an app reads its address, and here the address is not its own
    if (READS_PATH.test(text)) refuse('pages', `${name} reads its address`);
    for (const m of text.matchAll(/serviceWorker[^;]{0,80}?\.register\(\s*["'`]([^"'`]+)/g)) { const f = local(m[1]); done.add(f); workers.add(f); }
  };
  const drawn = (text) => DRAWN.reduce((all, re) => all.replace(re, (m, ...g) => {
    const ref = g[re === DRAWN[0] ? 2 : 3], file = local(ref);
    return file !== null && files.has(file) && MIME[extname(file).toLowerCase()] ? g[0] + asset(ref) : m;
  }), text);
  const js = (rel) => {
    let text = read(rel).replace(/\n?\/\/[#@] sourceMappingURL=\S*\s*$/, '').replace(NEW_URL, (m, q, ref) => `new URL("${asset(ref, rel)}")`);
    checkJs(text, rel);
    text = drawn(text);
    texts.push({ raw: text, code: true });
    return text;
  };
  const without = (attrs, ...names) => attrs.filter(([k]) => !names.includes(k));

  const scriptTag = (attrs, body) => {
    const get = (k) => attrs.find(([n]) => n === k)?.[1];
    if (/importmap|speculationrules/i.test(get('type') ?? '')) refuse('parts', 'an import map');
    if (get('src') == null) { checkJs(body, 'a script of the page'); return null; }
    const rel = local(get('src'));
    if (rel === null) return null;
    if (!files.has(rel)) refuse('other', `a missing file: ${rel}`);
    if (attrs.some(([k]) => k === 'nomodule')) { done.add(rel); return ''; } // only for browsers without modules
    return `${tag('script', [...without(attrs, 'src', 'crossorigin', 'integrity'), ['src', dataUri('text/javascript;charset=utf-8', js(rel))]])}</script>`;
  };
  const linkTag = (attrs) => {
    const get = (k) => attrs.find(([n]) => n === k)?.[1] ?? '';
    const rel = get('rel').toLowerCase().split(/\s+/);
    const file = local(get('href'));
    if (file === null) return null;
    if (rel.includes('manifest')) {
      done.add(file);
      try { for (const i of [JSON.parse(read(file))].flatMap((m) => [...(m.icons ?? []), ...(m.screenshots ?? [])])) done.add(local(i.src, file)); } catch { /* its pictures are then left over and refused */ }
      return '';
    }
    if (rel.some((r) => ['modulepreload', 'preload', 'prefetch'].includes(r))) return '';
    if (rel.includes('stylesheet')) {
      if (!files.has(file)) refuse('other', `a missing file: ${file}`);
      return tag('link', [...without(attrs, 'href', 'crossorigin', 'integrity'), ['href', dataUri('text/css;charset=utf-8', css(read(file), file))]]);
    }
    return rel.some((r) => /icon$/.test(r)) ? tag('link', attrs.map(([k, v]) => [k, k === 'href' ? asset(v) : v])) : null;
  };
  const otherTag = (name, attrs, closed) => {
    const get = (k) => attrs.find(([n]) => n === k)?.[1] ?? '';
    if (name === 'base') refuse('other', 'a base address');
    if (name === 'meta') {
      if (/^content-security-policy$/i.test(get('http-equiv'))) refuse('other', 'the page forbids code inside it');
      if (/^refresh$/i.test(get('http-equiv'))) refuse('pages', 'a redirect');
      for (const f of files.keys()) if (get('content').endsWith(`/${f}`)) done.add(f); // the picture for social networks
      return null;
    }
    const target = { a: 'href', area: 'href', form: 'action', iframe: 'src', frame: 'src', object: 'data' }[name];
    const to = target && get(target) ? local(get(target)) : null;
    if (to !== null && !(['.', './', 'index.html', ''].includes(to) && name === 'a')) refuse('pages', `${name}: ${to}`);
    let changed = to !== null;
    const next = attrs.map(([k, v]) => {
      if (v === null) return [k, v];
      let n = v;
      if (changed && k === target) n = '#';
      else if (['src', 'poster'].includes(k) || (name === 'image' && /^(?:xlink:)?href$/.test(k))) n = asset(v); // not `use`: browsers refuse `data:` there, so its file stays named and the last check refuses it
      else if (k === 'srcset') n = v.split(/,\s+/).map((part) => part.trim().replace(/^\S+/, (ref) => asset(ref))).join(', ');
      else if (k === 'style' && /url\(/i.test(v)) n = css(plain(v), 'index.html');
      changed ||= n !== v;
      return [k, n];
    });
    return changed ? tag(name, next, closed) : null;
  };

  let html = read('index.html').replace(TOKEN, (whole, raw, rawAttrs, body, name, attrs) => {
    if (whole.startsWith('<!--')) return '';
    const n = (raw ?? name).toLowerCase();
    if (n === 'script') return scriptTag(parseAttrs(rawAttrs), body) ?? whole;
    if (n === 'style') return `<style${rawAttrs}>${css(body, 'index.html')}</style>`;
    if (raw) return whole;
    const list = parseAttrs(attrs);
    return (n === 'link' ? linkTag(list) : otherTag(n, list, /(?:^|[\s"'])\/$/.test(attrs))) ?? whole;
  });
  const at = [/<head\b[^>]*>/i, /<html\b[^>]*>/i, /<!doctype[^>]*>/i].map((re) => re.exec(html)).find(Boolean);
  const cut = at ? at.index + at[0].length : 0;
  html = html.slice(0, cut) + GUARD + html.slice(cut);

  const left = [...files.keys()].filter((f) => !done.has(f) && !NOT_LOADED.test(f));
  if (left.length) refuse(left.some((f) => /\.html?$/i.test(f)) ? 'pages' : 'parts', left.slice(0, 5).join(', '));
  // a file that went in under one mention (an icon, a script of the page) may still be asked for by another one
  const asked = stillNamed([{ raw: html.replace(/<meta\b(?:"[^"]*"|'[^']*'|[^'">])*>/gi, ''), code: true }, ...texts], [...files.keys()].filter((f) => !workers.has(f) && !NOT_ASKED.test(f)));
  if (asked) refuse('parts', `still asked for: ${asked}`);
  if (Buffer.byteLength(html) > MAX_APP_BYTES) refuse('size', `${Buffer.byteLength(html)} bytes`);
  return html;
}

/**
 * @param {Map<string, Buffer|string>} files the build folder: path relative to it -> content
 * @returns {{ ok: true, html: string } | { ok: false, reason: string, detail: string }} `reason` is one of REASONS; `detail` is for the log of the run, not for people
 */
export function oneFile(files) {
  try { return { ok: true, html: build(files) }; } catch (e) {
    if (e instanceof Refused) return { ok: false, reason: e.reason, detail: e.message };
    throw e;
  }
}
