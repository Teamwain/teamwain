// "Before and after" (T185, #1391): the checked pictures of the current state and of a change side by side, in ONE file without scripts. It is saved with the run like the app of T143, so GitHub opens it
// only for people who may see the project, and nothing goes through our server. `publish` makes it from pictures that went through `cleanPng`; the only text of the change in it are the addresses of the
// screens (`screensOf`: plain paths). It says nothing about screens that were not photographed, and it is evidence of a look, never an approval.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pickLanguage, translator } from '#core/i18n/index.mjs';
import { SHA_RE, appUrl, keptUntil } from './app-link.mjs';
import { SIZES, pictureName } from './pictures.mjs';

/** The file the workflow uploads; its name is the name of the saved file. */
export const COMPARE_FILE = '.teamwain-compare/before-after.html';
/** Everything is refused but the pictures and the styles inside the file. */
export const CSP = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";
/** In front of the link in the comment: which version of the change the pictures show. The wizard shows the link only for the version the person approves (wizard/js/change.js, a test compares them). */
export const compareMark = (sha) => `<!-- teamwain-before-after v1 sha=${sha} -->`;
const STYLE = `*{box-sizing:border-box}body{margin:0 auto;max-width:1400px;padding:16px;font:16px/1.5 system-ui,sans-serif;color:#1c1f23;background:#fff}h1{font-size:1.6rem}h2{margin:2.5rem 0 .25rem;font-size:1.25rem;overflow-wrap:anywhere}
h3{margin:1.25rem 0 .5rem;font-size:1rem}.pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}.phone{max-width:796px}figure{margin:0}figcaption{font-weight:600;margin-bottom:.25rem}img{display:block;max-width:100%;height:auto;border:1px solid #8a9099}
.same{font-weight:600}@media(max-width:700px){.pair{grid-template-columns:minmax(0,1fr)}}`;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * The page, or '' when there is no picture of the change. A picture of a screen that is not in `screens` is left out: its name was chosen by the code of the change.
 * "Now" is only the last SAVED state (its cleanup may fail or come late), so the page says from which day it is, and the same picture is never called "nothing has changed".
 * @param {{ before: { name: string, data: Buffer }[], beforeAt?: string, after: { name: string, data: Buffer }[], screens: string[], lang: string }} o the pictures as `readPictures` / `takePictures` give them
 */
export function comparePage({ before, beforeAt = '', after, screens, lang }) {
  const tr = translator(lang); const say = (key, vars) => esc(tr(`cli.before.${key}`, vars));
  const [was, is] = [before, after].map((list) => new Map(list.map((p) => [p.name, p.data])));
  if (!screens.some((s) => SIZES.some((size) => is.has(pictureName(s, size.width))))) return '';
  const day = Date.parse(beforeAt);
  const since = !screens.some((s) => SIZES.some((size) => was.has(pictureName(s, size.width)))) ? ''
    : `<p>${Number.isNaN(day) ? say('sinceUnknown') : say('since', { date: new Intl.DateTimeFormat(lang, { dateStyle: 'long', timeZone: 'UTC' }).format(day) })}</p>`;
  const figure = (key, screen, size, data) => `<figure><figcaption>${say(key)}</figcaption><img src="data:image/png;base64,${data.toString('base64')}" width="${size.width}" height="${size.height}" alt="${say(`${key}.alt`, { screen })}"></figure>`;
  const part = (screen) => {
    const pairs = SIZES.map((size) => { const name = pictureName(screen, size.width); return { size, old: was.get(name), now: is.get(name) }; });
    const same = pairs.every((p) => p.old && p.now?.equals(p.old));
    const known = pairs.some((p) => p.old);
    return `<section><h2>${esc(screen)}</h2>${same ? `<p class="same">${say('same')}</p>` : ''}${known ? '' : `<p>${say('unknown')}</p>`}${pairs.map(({ size, old, now }) => `<h3>${say(size.width < 600 ? 'phone' : 'computer')}</h3>${now ? '' : `<p>${say('failed')}</p>`}${known && now && !old ? `<p>${say('unknown')}</p>` : ''}<div class="pair${size.width < 600 ? ' phone' : ''}">${old ? figure('now', screen, size, old) : ''}${now ? figure('after', screen, size, now) : ''}</div>`).join('')}</section>`;
  };
  return `<!doctype html>\n<html lang="${esc(lang)}"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${CSP}"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${say('title')}</title><style>${STYLE}</style></head><body><main><h1>${say('title')}</h1><p>${say('only')}</p>${since}${screens.map(part).join('')}</main></body></html>\n`;
}

/** Writes COMPARE_FILE and gives its path, or '' when there is nothing to show; a file of an older run never stays. */
export function writeCompare({ root, ...o }) {
  const file = resolve(root, COMPARE_FILE);
  rmSync(dirname(file), { recursive: true, force: true });
  const html = comparePage(o);
  if (!html) return '';
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, html, 'utf8');
  return COMPARE_FILE;
}

/** The second link of the one comment under a change, '' = there is none: no saved file of THIS run, or it is not known which version it shows. */
export function compareNote({ config, env, sha, now }) {
  const url = appUrl(env.COMPARE_URL, env);
  if (!url || !SHA_RE.test(String(sha))) return '';
  const lang = pickLanguage({ config });
  return `\n\n${compareMark(sha)}\n${translator(lang)('cli.before.link', { url, until: keptUntil({ lang, env, now }) })}`;
}
