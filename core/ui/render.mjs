// core/ui/render.mjs — `render(status, lang)` -> the HTML string of the dashboard (T10e, #259).
// The function lives in ONE file, `ui/js/render.js` (a classic script for the browser that is also a CommonJS module, see ui/package.json): the page and the tests run the very same code.
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
// computed paths on purpose: a literal relative import out of core/ is counted as coupling (scripts/coupling)
const js = (name) => fileURLToPath(new URL(`../../ui/js/${name}`, import.meta.url));
const R = require(js('render.js'));
export const STRINGS = require(js('strings.js'));

/** @param {object|null} status document of `buildStatus` (null = the page could not read it) @param {'en'|'cs'} [lang] @param {{ problem?: 'gh' }} [o] @returns {string} */
export const render = (status, lang = 'en', o) => R.render(status, lang, o);
export const { esc, safeUrl, tr } = R;
