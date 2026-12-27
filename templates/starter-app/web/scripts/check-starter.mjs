// Checks that the web starter is an installable, offline-capable PWA and that src/core stays free of the UI: `node scripts/check-starter.mjs [dir]` (exit 1 = problems).
// Self-contained (no dependency) so it runs in the generated project's CI as well as in the teamwain tests. Pure functions return problem lists; only `checkDir` reads files.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

export const LIMITS = Object.freeze({ shortNameMax: 12, pngSignature: '89504e470d0a1a0a', displayModes: ['standalone', 'fullscreen', 'minimal-ui'], requiredSizes: [192, 512] });
const COLOR = /^#[0-9a-fA-F]{3,8}$/;
const problem = (code, message) => ({ code, message });

/** Width and height of a PNG from its IHDR chunk; null when the buffer is not a PNG. */
export function pngSize(buf) {
  if (buf.length < 24 || buf.subarray(0, 8).toString('hex') !== LIMITS.pngSignature) return null;
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

/** A relative reference that stays inside the app (no scheme, no leading slash, no `..`). */
export const isLocalRef = (v) => typeof v === 'string' && v !== '' && !/^[a-z][a-z0-9+.-]*:/i.test(v) && !v.startsWith('/') && !v.startsWith('//') && !v.split('/').includes('..');

/**
 * Checks a parsed manifest. `files` = `{ exists(path) -> bool, png(path) -> {width,height}|null }` below `public/` (injected, so the function is pure).
 * @returns {{code: string, message: string}[]} empty = fine
 */
export function manifestProblems(m, files) {
  if (m === null || typeof m !== 'object' || Array.isArray(m)) return [problem('manifest-shape', 'manifest must be a JSON object')];
  const out = [];
  for (const k of ['name', 'short_name']) if (typeof m[k] !== 'string' || m[k].trim() === '') out.push(problem(`manifest-${k}`, `${k} is missing or empty`));
  if (typeof m.short_name === 'string' && !/^__[A-Z_]+__$/.test(m.short_name) && m.short_name.length > LIMITS.shortNameMax) out.push(problem('manifest-short_name-long', `short_name is longer than ${LIMITS.shortNameMax} characters: it is cut under the home screen icon`));
  for (const k of ['start_url', 'scope']) if (!isLocalRef(m[k])) out.push(problem(`manifest-${k}`, `${k} must be a relative path inside the app (for example "./"), got ${JSON.stringify(m[k])}`));
  if (!LIMITS.displayModes.includes(m.display)) out.push(problem('manifest-display', `display must be one of ${LIMITS.displayModes.join(', ')}, got ${JSON.stringify(m.display)}`));
  for (const k of ['theme_color', 'background_color']) if (typeof m[k] !== 'string' || !COLOR.test(m[k])) out.push(problem(`manifest-${k}`, `${k} must be a hex colour like #2b6cb0`));
  const icons = Array.isArray(m.icons) ? m.icons : [];
  if (icons.length === 0) out.push(problem('manifest-icons', 'icons is missing or empty'));
  const anyPurpose = new Set();
  let maskable = false;
  icons.forEach((ic, i) => {
    const at = `icons[${i}]`;
    if (!ic || !isLocalRef(ic.src)) { out.push(problem('icon-src', `${at}.src must be a relative path inside the app`)); return; }
    if (!files.exists(ic.src)) { out.push(problem('icon-missing', `${at}.src ${ic.src} does not exist in public/`)); return; }
    const real = files.png(ic.src);
    if (!real) { out.push(problem('icon-not-png', `${at}.src ${ic.src} is not a PNG`)); return; }
    const declared = String(ic.sizes ?? '').match(/^(\d+)x(\d+)$/);
    if (!declared || Number(declared[1]) !== real.width || Number(declared[2]) !== real.height) out.push(problem('icon-size', `${at} declares ${JSON.stringify(ic.sizes)} but ${ic.src} is ${real.width}x${real.height}`));
    const purposes = String(ic.purpose ?? 'any').split(/\s+/);
    if (purposes.includes('maskable')) maskable = true;
    if (purposes.includes('any') && real.width === real.height) anyPurpose.add(real.width);
  });
  for (const s of LIMITS.requiredSizes) if (!anyPurpose.has(s)) out.push(problem('icon-required', `an icon of ${s}x${s} with purpose "any" is required for installation`));
  if (!maskable) out.push(problem('icon-maskable', 'a maskable icon is recommended (Android crops icons into shapes)'));
  return out;
}

/** index.html must link the manifest and carry the tags a phone needs. */
export function htmlProblems(html, exists) {
  const out = [];
  const link = html.match(/<link[^>]*\brel=["']manifest["'][^>]*>/i)?.[0];
  const href = link?.match(/\bhref=["']([^"']+)["']/i)?.[1];
  if (!href) out.push(problem('html-manifest-link', 'index.html has no <link rel="manifest" href="...">'));
  else if (!isLocalRef(href.replace(/^\.\//, '')) || !exists(href.replace(/^\.\//, ''))) out.push(problem('html-manifest-target', `the manifest link ${href} does not point to a file in public/`));
  if (!/<meta[^>]*name=["']viewport["']/i.test(html)) out.push(problem('html-viewport', 'index.html has no viewport meta'));
  if (!/<meta[^>]*name=["']theme-color["']/i.test(html)) out.push(problem('html-theme-color', 'index.html has no theme-color meta'));
  if (!/<link[^>]*rel=["']apple-touch-icon["']/i.test(html)) out.push(problem('html-apple-icon', 'index.html has no apple-touch-icon (iPhone and iPad home screen)'));
  return out;
}

/** The service worker must handle install, activate and fetch, and its precache list must name only files that exist. */
export function swProblems(sw, exists) {
  const out = [];
  for (const ev of ['install', 'activate', 'fetch']) if (!new RegExp(`addEventListener\\(\\s*['"]${ev}['"]`).test(sw)) out.push(problem(`sw-${ev}`, `sw.js has no "${ev}" handler`));
  const shell = sw.match(/const\s+SHELL\s*=\s*\[([^\]]*)\]/)?.[1];
  if (shell === undefined) out.push(problem('sw-shell', 'sw.js has no `const SHELL = [...]` precache list'));
  else for (const [, p] of shell.matchAll(/['"]([^'"]+)['"]/g)) {
    const rel = p.replace(/^\.\//, '');
    if (rel !== '' && rel !== 'index.html' && !exists(rel)) out.push(problem('sw-shell-missing', `sw.js precaches ${p}, which is not in public/`));
  }
  if (!/caches\.match\(\s*['"]\.\/index\.html['"]/.test(sw)) out.push(problem('sw-offline-fallback', 'sw.js does not fall back to ./index.html when a page is opened offline'));
  return out;
}

/** src/core is the logic layer: no DOM, no framework, no browser storage, no import from the UI. `files` = `[{ path, text }]`. */
const GLOBAL = 'browser global';
const BANNED = [
  [/\b(document|window|localStorage|sessionStorage|indexedDB|navigator|location|history)\s*(?:[.[]|\?\.(?!\d))/, GLOBAL],
  [/\bfrom\s+['"][^'"]*(preact|react|react-native|\.\.\/ui\/|\.\/ui\/)/, 'framework or UI import'],
  [/\b(?:from|import)\s*['"][^'"]*\.(tsx|jsx|css)['"]/, 'UI file import'],
];
/** A file name is not code: the path in `from './document.ts'`, `import(…)`, `require(…)` and `vi.mock(…)`. Only characters of a path, so a string that merely ends in "from " hides nothing. */
const IMPORT_PATH = /\b(from|import|require|(?:vi|jest)\.\w+)(\s*\(?\s*)(['"])(?! )[\p{L}\p{M}\p{N}_@.\/~# -]+\3/gu;
export function coreProblems(files) {
  const out = [];
  for (const f of files) {
    const code = f.text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    const noPaths = code.replace(IMPORT_PATH, '$1$2$3$3');
    for (const [re, what] of BANNED) if (re.test(what === GLOBAL ? noPaths : code)) out.push(problem('core-purity', `${f.path}: ${what} in src/core (logic must stay independent of the UI)`));
  }
  return out;
}

const listFiles = (dir) => (existsSync(dir) ? readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? listFiles(join(dir, n)) : [join(dir, n)])) : []);

/** Runs every check on a starter directory (rendered or raw). */
export function checkDir(root) {
  const pub = (p) => join(root, 'public', p);
  const files = { exists: (p) => existsSync(pub(p)), png: (p) => pngSize(readFileSync(pub(p))) };
  const out = [];
  let manifest = null;
  try { manifest = JSON.parse(readFileSync(pub('manifest.webmanifest'), 'utf8')); } catch (e) { out.push(problem('manifest-read', `public/manifest.webmanifest: ${String(e.message).split('\n')[0]}`)); }
  if (manifest !== null) out.push(...manifestProblems(manifest, files));
  try { out.push(...htmlProblems(readFileSync(join(root, 'index.html'), 'utf8'), files.exists)); } catch { out.push(problem('html-read', 'index.html is missing')); }
  try { out.push(...swProblems(readFileSync(pub('sw.js'), 'utf8'), files.exists)); } catch { out.push(problem('sw-read', 'public/sw.js is missing')); }
  const core = listFiles(join(root, 'src', 'core')).filter((p) => /\.(ts|tsx|js|mjs)$/.test(p)).map((p) => ({ path: relative(root, p).split('\\').join('/'), text: readFileSync(p, 'utf8') }));
  if (core.length === 0) out.push(problem('core-missing', 'src/core is missing or empty'));
  out.push(...coreProblems(core));
  return out;
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const problems = checkDir(process.argv[2] ?? '.');
  for (const p of problems) console.error(`${p.code}: ${p.message}`);
  console.log(problems.length ? `check-starter: ${problems.length} problem(s)` : 'check-starter: ok');
  process.exit(problems.length ? 1 : 0);
}
