// "Keep the app on this computer" (CH43): the finished app of a private project, wrapped in ONE page with one button that saves it. "Save as" of a browser may write the page as it looks at that moment,
// with the entries of the person in it; the button writes the app the build made, inside a small loader (`keptApp`). The page loads nothing and sends nothing: the app lies inside it as base64.
// The saved file keeps its entries in the browser it is opened in (Chrome and Edge: one store for all files of the computer), so the page says where they are and what does not belong there.
import { translator } from '#core/i18n/index.mjs';

/** Under the marker of the comment: the link leads to a page that saves the app. The wizard offers "on this computer" only then (wizard/js/change.js, a test compares them). */
export const SAVES_MARK = '<!-- teamwain-app-saves v1 -->';
/** The line after it: the project has what Cloudflare needs for a permanent address (core/template/starter-web.mjs, ADDRESS_FILE), so the wizard may show the way to the phone. */
export const PHONE_MARK = '<!-- teamwain-app-phone v1 -->';
const NAME_MAX = 60;
/** Only what the page itself needs; the app inside is opened as a page of its own. */
const STYLE = `*{box-sizing:border-box}body{margin:0 auto;max-width:640px;padding:24px 16px;font:18px/1.55 system-ui,sans-serif;color:#1c1f23;background:#fff}h1{margin:0 0 .5rem;font-size:1.7rem;line-height:1.25;overflow-wrap:anywhere}h2{margin:2rem 0 .5rem;font-size:1.15rem}
ol,ul{padding-left:1.4rem}li{margin:.4rem 0}.row{display:flex;flex-wrap:wrap;gap:12px;margin:1.5rem 0}.b{display:inline-flex;align-items:center;justify-content:center;min-height:48px;padding:0 20px;border:1px solid #6b7280;border-radius:10px;color:#1c1f23;font:inherit;font-weight:600;text-decoration:none;background:#fff}
.b.main{border-color:#14213d;background:#14213d;color:#fff}.b:focus-visible{outline:3px solid #2563eb;outline-offset:3px}@media(max-width:560px){.b{width:100%}}`;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const NAMED = { nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', middot: '·', apos: "'" };
const plain = (s) => s.replace(/&#(?:x([0-9a-f]{1,6})|(\d{1,7}));/gi, (m, hex, dec) => { const n = hex ? parseInt(hex, 16) : Number(dec); return n > 0 && n <= 0x10ffff && (n < 0xd800 || n > 0xdfff) ? String.fromCodePoint(n) : m; }).replace(/&(nbsp|ndash|mdash|hellip|middot|apos);/g, (m, k) => NAMED[k]).replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** The name of the app: the title of its page, else the name of the project. */
export function appName(html, fallback) {
  const title = /<title\b[^>]*>([^<]*)<\/title\s*>/i.exec(html)?.[1] ?? '';
  return [...plain(title).replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim()].slice(0, NAME_MAX).join('').trim() || fallback;
}
/** A file name every system takes. */
export const fileName = (name, fallback) => `${name.replace(/[\\/:*?"<>|#%]+/g, ' ').replace(/\s+/g, ' ').replace(/^[. ]+|[. ]+$/g, '') || fallback}.html`;

/** How long after its loading a saved file first asks for the entries. */
export const SETTLE_MS = 100;
// Chrome (measured in 159) sometimes gives a page opened from a FILE an empty store when it asks for it while the page is still opening: 27 of 360 openings showed an app without its entries, and what was
// written then was lost; from a web address it never happened. So the saved file first waits, then looks, and when the store is empty it opens itself once more before the app may run (a truly new app: one more blink).
// `window.name` says "already done once": it stays over a reload and asks no store; a browser that forgets it still says it was a reload, so the page never goes round and round. Anywhere else than in a file the app starts at once.
const LOADER = `(function(){var b=atob(document.getElementById("app").textContent.trim()),n=b.length,a=new Uint8Array(n);while(n--)a[n]=b.charCodeAt(n);var h=new TextDecoder().decode(a);
function run(){document.open();document.write(h);document.close()}
addEventListener("load",function(){if(location.protocol!=="file:"){run();return}
setTimeout(function(){var nav=performance.getEntriesByType("navigation")[0],again=window.name==="teamwain-again"||!!nav&&nav.type==="reload",empty=false;try{empty=localStorage.length===0}catch(e){}if(empty&&!again){window.name="teamwain-again";location.reload();return}window.name="";run()},${SETTLE_MS})})})()`;
const base64 = (html) => Buffer.from(html, 'utf8').toString('base64');

/** The file the person keeps: the app inside a loader that waits until the browser really has the entries at hand. */
export const keptApp = ({ html, name, lang }) => `<!doctype html>\n<html lang="${esc(lang)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(name)}</title></head><body><script type="text/plain" id="app">${base64(html)}</script><script>${LOADER}</script></body></html>\n`;

// The two links get their address from the text inside the page; the address lives only as long as the page.
const SCRIPT = `(function(){var b=atob(document.getElementById("app").textContent.trim()),n=b.length,a=new Uint8Array(n);while(n--)a[n]=b.charCodeAt(n);var u=URL.createObjectURL(new Blob([a],{type:"text/html;charset=utf-8"}));["save","try"].forEach(function(i){document.getElementById(i).href=u});
document.getElementById("save").addEventListener("click",function(){document.getElementById("saved").hidden=false})})()`;

/** @param {{ html: string, repo: string, lang: string }} o `html` = the app as one file (one-file.mjs), `repo` = the name of the project without its owner */
export function savePage({ html, repo, lang }) {
  const tr = translator(lang), say = (key, vars) => esc(tr(`cli.save.${key}`, vars)), name = appName(html, repo), file = fileName(name, repo);
  return `<!doctype html>\n<html lang="${esc(lang)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(name)}</title><style>${STYLE}</style></head><body><main><h1>${esc(name)}</h1><p>${say('lead')}</p>
<div class="row"><a class="b main" id="save" download="${esc(file)}">${say('button')}</a><a class="b" id="try" target="_blank">${say('try')}</a></div>
<p id="saved" role="status" hidden>${say('saved', { file })}</p>
<h2>${say('how')}</h2><ol><li>${say('step1')}</li><li>${say('step2', { file })}</li><li>${say('step3')}</li></ol>
<h2>${say('know')}</h2><ul><li>${say('data')}</li><li>${say('trying')}</li><li>${say('update')}</li><li>${say('backup')}</li><li>${say('secret')}</li></ul></main>
<script type="text/plain" id="app">${base64(keptApp({ html, name, lang }))}</script><script>${SCRIPT}</script></body></html>\n`;
}
