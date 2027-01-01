// Helpers of the wizard tests (T28c, #467): load the classic/UMD scripts of wizard/js in Node, and load a MUTANT (one protection switched off) to prove a test would notice.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

export const ROOT = join(import.meta.dirname, '..', '..', '..');
export const WIZ = join(ROOT, 'wizard');
const require = createRequire(import.meta.url);
export const wiz = (name) => require(join(WIZ, 'js', `${name}.js`));
export const source = (rel) => readFileSync(join(WIZ, rel), 'utf8');
export const json = (rel) => JSON.parse(readFileSync(join(ROOT, rel), 'utf8'));

/** The page "Connections" (T283) for a made-up page that runs app.js: it is there and never open. The real one: connections-browser.test.mjs. */
/** The config with the steps open to everybody: most tests are about one step and not about the sign-in before it (0.14.0, tabs-browser.test.mjs). */
export const stepsCfg = () => ({ ...json('wizard/config.json'), signInFirst: false });
/** The tabs of the wizard for the tests that run app.js without a browser. */
export const CLOSED_SIDE = { create: () => ({ paint() {}, begin() {}, used() {}, keep() {}, show() {}, signedIn() {}, box: { contains: () => false }, actions: {}, fields: {} }) };
export const CLOSED_LINKS = { create: (o) => ({ up: () => o.win.scrollTo(0, 0), on: () => false, hold: () => false, open() {}, close() {}, paint() {} }) };

/** The language is picked in Settings or, before the sign-in, under the page: in both the same list, which the page under it follows. */
export const tongue = (page, lang) => page.evaluate((l) => { const el = document.querySelector('[data-lang-select]'); if (el.disabled) throw new Error('the language is locked'); el.value = l; el.dispatchEvent(new Event('change')); }, lang);
/** One of the three tabs (0.14.0). */
export const toTab = (page, name) => page.click(`#tabs [data-tab="${name}"]`);

/** render.js with some of its modules replaced (`{ finish: mutant(…) }`). */
export const renderWith = (deps) => mutant('render', "'use strict';", "'use strict';", deps);

/** The open part of the page Settings (0.14.0) as text; `deps` as in renderWith. */
export const settingsPage = (state, dict, cfg, deps) => { const R = wiz('render'); return (deps ? mutant('settings', "'use strict';", "'use strict';", deps) : wiz('settings')).render(state, R.makeTr(dict), cfg, { esc: R.esc, link: R.link }); };

/** Loads wizard/js/<name>.js with `from` replaced by `to` (must occur exactly once). `deps` = replacements of modules the file `require`s, by their relative name; the others are the real ones. */
export function mutant(name, from, to, deps = {}) {
  const src = source(`js/${name}.js`);
  if (src.split(from).length !== 2) throw new Error(`mutation anchor must occur once in ${name}.js: ${from}`);
  const mod = { exports: {} };
  new Function('module', 'require', 'exports', src.replace(from, to))(mod, (id) => { const k = id.replace(/^\.\//, '').replace(/\.js$/, ''); return deps[k] ?? wiz(k); }, mod.exports);
  return mod.exports;
}
