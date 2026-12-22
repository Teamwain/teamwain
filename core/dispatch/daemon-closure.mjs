// The closure of the signing daemon (T2l5, new in the port): the files of the pinned copy (`install.sh --sign`) = the static import graph of the daemon entry plus the notify adapters
// (loaded dynamically by name from the config) and the two data files every copy needs. Upstream listed the closure by hand (DAEMON_CLOSURE) and a test checked the equality with the real graph;
// here the list IS the graph, so it cannot drift - the test instead pins the SHAPE (nothing outside core/ adapters/notify-* package.json schemas/, no Dispatcher loop file) so the graph cannot silently grow.
// POUCENI(#1326): a pinned copy that pulls in the Dispatcher graph would inflate the trust core and every change of the Dispatcher would break the daemon.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, posix, relative, resolve } from 'node:path';

const IMPORT_RE = /(?:^|[\s;{}])(?:import|export)\s*(?:[^'"()]*?\sfrom\s*)?['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g;
const ALIASES = { '#core/': 'core/', '#adapters/': 'adapters/' };
export const CLOSURE_EXTRA = Object.freeze(['package.json', 'schemas/teamwain.config.schema.json']);

/** Package root (the directory holding core/ and adapters/) of this file. */
export const packageRoot = () => resolve(import.meta.dirname, '..', '..');

function resolveSpec(spec, fromFile, root) {
  for (const [alias, dir] of Object.entries(ALIASES)) if (spec.startsWith(alias)) return resolve(root, dir, spec.slice(alias.length));
  if (spec.startsWith('./') || spec.startsWith('../')) return resolve(dirname(fromFile), spec);
  return null; // node: builtins and packages
}

/** Transitive static imports of `entries` (absolute files) -> sorted repo-relative posix paths. A missing file is an error (fail closed: a pinned copy must be complete). */
export function importGraph(entries, root = packageRoot()) {
  const seen = new Set();
  const stack = [...entries];
  while (stack.length) {
    const file = stack.pop();
    if (seen.has(file)) continue;
    if (!existsSync(file)) throw new Error(`closure: missing file ${relative(root, file)}`);
    seen.add(file);
    const text = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, ''); // comments never name an import
    for (const m of text.matchAll(IMPORT_RE)) { const target = resolveSpec(m[1] ?? m[2], file, root); if (target) stack.push(target); }
  }
  return [...seen].map((f) => relative(root, f).split('\\').join('/')).sort();
}

/** Every file of the notify adapters (they are loaded by name from the config, so the static graph cannot see them). */
function notifyAdapterEntries(root) {
  const dir = join(root, 'adapters');
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((n) => n.startsWith('notify-') && statSync(join(dir, n)).isDirectory()).map((n) => join(dir, n, 'index.mjs')).filter((f) => existsSync(f));
}

/** Files of the pinned copy of the daemon `entry` (repo-relative). */
export function daemonClosure(entry, root = packageRoot()) {
  const files = new Set(importGraph([entry, ...notifyAdapterEntries(root)], root));
  for (const f of CLOSURE_EXTRA) files.add(f);
  return [...files].sort().map((f) => posix.normalize(f));
}
