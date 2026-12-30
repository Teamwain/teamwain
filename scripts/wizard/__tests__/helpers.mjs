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
export const CLOSED_LINKS = { create: (o) => ({ up: () => o.win.scrollTo(0, 0), on: () => false, hold: () => false, open() {}, close() {}, paint() {} }) };

/** render.js with some of its modules replaced (`{ finish: mutant(…) }`). */
export const renderWith = (deps) => mutant('render', "'use strict';", "'use strict';", deps);

/** Loads wizard/js/<name>.js with `from` replaced by `to` (must occur exactly once). `deps` = replacements of modules the file `require`s, by their relative name; the others are the real ones. */
export function mutant(name, from, to, deps = {}) {
  const src = source(`js/${name}.js`);
  if (src.split(from).length !== 2) throw new Error(`mutation anchor must occur once in ${name}.js: ${from}`);
  const mod = { exports: {} };
  new Function('module', 'require', 'exports', src.replace(from, to))(mod, (id) => { const k = id.replace(/^\.\//, '').replace(/\.js$/, ''); return deps[k] ?? wiz(k); }, mod.exports);
  return mod.exports;
}
