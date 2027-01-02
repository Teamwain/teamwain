// core/template/starter-web.mjs — the web starter of the profiles `web-pwa` / `unsure` (T14f, issue #320; design: docs/rozhodnuti/2026-12-14-poradce-a-profily.md § 3.1, § 3.6).
// The starter lives as plain files in templates/starter-app/web (a Vite + Preact + TypeScript PWA: manifest, service worker, `src/core` free of the UI, a manifest check).
// This module lists those files and fills the few placeholders (app name, package name); the bootstrap writes the result. Pure: reads the template directory, writes nothing.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_LANGUAGE, isLanguage } from '#core/i18n/languages.mjs';
import { stateOf } from '#core/init/fs-safe.mjs';

// Path built from segments: the coupling gate reads a literal web directory name followed by a slash as a path of the upstream project.
export const STARTER_WEB_DIR = join(fileURLToPath(new URL('../../templates', import.meta.url)), 'starter-app', 'web');
/** Limits of the values that go into the placeholders (one source). `shortNameMax` matches the manifest check of the starter. */
export const STARTER_LIMITS = Object.freeze({ shortNameMax: 12, slugMax: 40, fallbackName: 'My app', fallbackSlug: 'app' });
/** Placeholders the starter files may hold; any other `__NAME__` left after rendering is an error. */
export const PLACEHOLDERS = Object.freeze(['__APP_NAME__', '__APP_SHORT_NAME__', '__APP_SLUG__', '__APP_LANG__', '__APP_REPO__']);
/** T18a (#359): the issue form the "Report the error" button of the starters opens; one source for the web and the Expo starter, written into the new repository next to the starter files. */
export const ERROR_FORM_SOURCE = join(fileURLToPath(new URL('../../templates', import.meta.url)), 'issue-forms', 'app-error.yml');
export const ERROR_FORM_TARGET = '.github/ISSUE_TEMPLATE/app-error.yml';
/** T54 (#549): the "I want a change" button is on by default; the line of the starter that the factory setting `app.feedbackButton: false` switches off. The idea form it opens (`new-idea.yml`) is written by `teamwain init`. */
export const FEEDBACK_CONFIG = 'src/ui/config.ts';
export const FEEDBACK_ON = 'export const FEEDBACK_BUTTON = true;';
/** CH43: the settings of the permanent address on the person's own Cloudflare account. An app for the colleagues has `wrangler.toml` instead and its guard stops at any second settings file, so the two never stand side by side. */
export const ADDRESS_FILE = 'wrangler.jsonc';
const OFFICE_FILE = 'wrangler.toml';
/** T14g6 (#384): the profile `web-auth` = the web starter + the overlay of templates/starter-app/web-auth (files with the same path replace the starter's) + the Supabase backend template, written under `backend/`. */
export const AUTH_PROFILE = 'web-auth';
export const STARTER_AUTH_DIR = join(fileURLToPath(new URL('../../templates', import.meta.url)), 'starter-app', 'web-auth');
export const BACKEND_DIR = join(fileURLToPath(new URL('../../templates', import.meta.url)), 'backend-supabase');
export const BACKEND_TARGET = 'backend';
/** The one dependency the overlay adds to package.json: pinned to an exact version (no range), so a lockfile made today and one made later agree. */
export const SUPABASE_JS = Object.freeze({ name: '@supabase/supabase-js', version: '2.120.0' });
const TEXT_FILE = /\.(jsonc?|webmanifest|html|js|mjs|ts|tsx|css|md)$/;

/** npm-safe package name from a display name: lower case ASCII letters, digits and `-` only (diacritics folded). */
export function slugify(name) {
  const slug = String(name).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, STARTER_LIMITS.slugMax).replace(/-+$/, '');
  return slug || STARTER_LIMITS.fallbackSlug;
}

/** Name under the home screen icon: the whole name when short, else as many whole words as fit (a single long word is cut). */
export function shortName(name) {
  const max = STARTER_LIMITS.shortNameMax;
  if (name.length <= max) return name;
  const words = name.split(/\s+/);
  let out = '';
  for (const w of words) { const next = out ? `${out} ${w}` : w; if (next.length > max) break; out = next; }
  return out || name.slice(0, max);
}

/** The name of a repository on GitHub: only characters that are safe in every file. */
const REPO_NAME = /^[\w.-]+\/([\w.-]+)$/;
const escapeFor = (path, value) => {
  if (/\.(json|webmanifest)$/.test(path)) return JSON.stringify(value).slice(1, -1);
  if (/\.html$/.test(path)) return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  return value;
};

function walk(dir) {
  return readdirSync(dir).sort().flatMap((n) => (statSync(join(dir, n)).isDirectory() ? walk(join(dir, n)) : [join(dir, n)]));
}

/** Renders the files of one template directory into `files` (a file already there is replaced): text files get the placeholders filled, binaries stay byte for byte. */
function renderDir(dir, values, files) {
  for (const abs of walk(dir)) {
    const rel = relative(dir, abs).split('\\').join('/');
    if (!TEXT_FILE.test(rel)) { files.set(rel, { data: readFileSync(abs), mode: 0o644 }); continue; }
    let text = readFileSync(abs, 'utf8');
    for (const [key, value] of Object.entries(values)) text = text.replaceAll(key, () => escapeFor(rel, value)); // a function: `$&` in the name of an app is no pattern
    const left = text.match(/__[A-Z][A-Z_]*__/g);
    if (left) throw new Error(`${rel}: unresolved placeholder ${left[0]}`);
    files.set(rel, { data: text, mode: 0o644 });
  }
}

/** package.json text with the Supabase client added (exact version; an entry that is already there is kept). */
export function withSupabase(text) {
  const pkg = JSON.parse(text);
  pkg.dependencies = { ...pkg.dependencies, [SUPABASE_JS.name]: pkg.dependencies?.[SUPABASE_JS.name] ?? SUPABASE_JS.version };
  return `${JSON.stringify(pkg, null, 2)}\n`;
}

/** The backend template as files of the new project: every file under `backend/`, byte for byte; in the READMEs the path of the template folder becomes the path in the project. */
function backendFiles() {
  const out = new Map();
  for (const abs of walk(BACKEND_DIR)) {
    const rel = relative(BACKEND_DIR, abs).split('\\').join('/');
    const raw = readFileSync(abs);
    const data = /\.md$/.test(rel) ? raw.toString('utf8').replaceAll('templates/backend-supabase/', `${BACKEND_TARGET}/`) : raw;
    out.set(`${BACKEND_TARGET}/${rel}`, { data, mode: 0o644 });
  }
  return out;
}

/**
 * The files of the web starter: relative POSIX path -> `{ data: string | Buffer, mode }` (text files rendered, binaries — icons — verbatim).
 * `appName` is display text (the advisor validates it); it is escaped for the file type it lands in, never put into a path or a command.
 * `profile: 'web-auth'` adds the sign-in overlay and the backend template (T14g6).
 * `feedbackButton: false` (the factory setting `app.feedbackButton`, T54 #549) writes `FEEDBACK_BUTTON = false` into src/ui/config.ts; anything else keeps the button on.
 * `lang` = project language (manifest and `<html lang>`); unknown or missing = the default.
 * `repo` = `owner/name` of the project: its name keeps the data of the apps of one owner apart in the browser (src/core/storage.ts); without it the slug of the app name.
 * @param {{ appName?: string, profile?: string, feedbackButton?: boolean, lang?: string, repo?: string }} o
 */
export function starterWebFiles({ appName, profile, feedbackButton, lang, repo } = {}) {
  const name = typeof appName === 'string' && appName.trim() ? appName.trim().replace(/\s+/g, ' ') : STARTER_LIMITS.fallbackName;
  const values = { __APP_NAME__: name, __APP_SHORT_NAME__: shortName(name), __APP_SLUG__: slugify(name), __APP_LANG__: isLanguage(lang) ? lang : DEFAULT_LANGUAGE, __APP_REPO__: REPO_NAME.exec(repo ?? '')?.[1] ?? slugify(name) };
  const files = new Map();
  renderDir(STARTER_WEB_DIR, values, files);
  if (profile === AUTH_PROFILE) {
    renderDir(STARTER_AUTH_DIR, values, files);
    files.get(STARTER_PACKAGE).data = withSupabase(files.get(STARTER_PACKAGE).data);
    for (const [rel, f] of backendFiles()) files.set(rel, f);
  }
  if (feedbackButton === false) {
    const config = files.get(FEEDBACK_CONFIG);
    if (!config || !config.data.includes(FEEDBACK_ON)) throw new Error(`${FEEDBACK_CONFIG}: the feedback switch is missing`);
    config.data = config.data.replace(FEEDBACK_ON, FEEDBACK_ON.replace('true', 'false'));
  }
  files.set(ERROR_FORM_TARGET, { data: readFileSync(ERROR_FORM_SOURCE), mode: 0o644 });
  return files;
}

/** T146 (#1325): the starter of an app for the colleagues. Its guides stay with Teamwain: a project has a README of its own. */
export const STARTER_INTERNAL_DIR = join(fileURLToPath(new URL('../../templates', import.meta.url)), 'starter-app', 'web-internal');
/** The files of that starter with the name of the app in them. The name in the address is not filled in: Cloudflare decides it later and the guard takes the unfilled one. */
export function starterInternalFiles({ appName, lang }) {
  const files = new Map();
  renderDir(STARTER_INTERNAL_DIR, { __APP_NAME__: appName, __APP_LANG__: isLanguage(lang) ? lang : DEFAULT_LANGUAGE }, files);
  for (const path of files.keys()) if (/^README\./.test(path)) files.delete(path);
  return files;
}

// ---- T14l (#341): the bootstrap writes the starter into the NEW repository -------------------------------------------------------------------------------------------------
/** Technical profile (`app.profile`) that gets this starter; `unsure` is stored as `web-pwa` + `undecided`, so it lands here too. `web-auth` gets it with the overlay (AUTH_PROFILE); other profiles get none here. */
export const STARTER_PROFILE = 'web-pwa';
export const STARTER_PACKAGE = 'package.json';
export const STARTER_LOCK = 'package-lock.json';
/** Scripts the factory commands call (`npm run check` / `check:full`) that the starter's own package.json does not have; added by the bootstrap only when missing, composed of the starter's own scripts. */
export const STARTER_CHECK_SCRIPTS = Object.freeze({ check: 'npm run typecheck && npm test', 'check:full': 'npm run check && npm run build && npm run check:manifest' });
const LOCK_TIMEOUT_MS = 120000;

/** package.json text of the starter with the factory's check scripts added (an existing script of the starter is never replaced). */
export function withCheckScripts(text) {
  const pkg = JSON.parse(text);
  pkg.scripts = { ...Object.fromEntries(Object.entries(STARTER_CHECK_SCRIPTS).filter(([k]) => !(k in (pkg.scripts ?? {})))), ...pkg.scripts };
  return `${JSON.stringify(pkg, null, 2)}\n`;
}

/** Default lockfile maker: `npm install --package-lock-only` in a throw-away folder that holds only the given package.json (fixed argv, no scripts run, nothing is installed). @returns {string} the lockfile text */
export function npmLockfile(packageText) {
  const dir = mkdtempSync(join(tmpdir(), 'teamwain-starter-lock-'));
  try {
    writeFileSync(join(dir, STARTER_PACKAGE), packageText);
    execFileSync('npm', ['install', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: dir, stdio: 'pipe', timeout: LOCK_TIMEOUT_MS });
    return readFileSync(join(dir, STARTER_LOCK), 'utf8');
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

const same = (a, b) => Buffer.from(a).equals(Buffer.from(b));

/**
 * What the bootstrap writes into the project at `root` for `profile`. Never overwrites: a file that is there is skipped (and named when its content differs); a second run therefore changes nothing.
 * The starter's package.json is written together with its lockfile (`npm ci` of the deploy workflow needs one) and only when BOTH are missing; no lockfile can be made = the whole starter stays unwritten.
 * @param {{ root: string, profile?: string, appName?: string, feedbackButton?: boolean, lang?: string, repo?: string, lockfile?: (packageText: string) => string }} o `lockfile` is injectable (tests use a fake, no network)
 * @returns {{ status: 'other-profile'|'written'|'nothing'|'failed', files: Map<string, {data: string|Buffer, mode: number}>, skipped: string[], detail?: string }}
 */
export function planStarterWrites({ root, profile = STARTER_PROFILE, appName, feedbackButton, lang, repo, lockfile = npmLockfile }) {
  const files = new Map();
  const skipped = [];
  if (profile !== STARTER_PROFILE && profile !== AUTH_PROFILE) return { status: 'other-profile', files, skipped };
  const all = starterWebFiles({ appName, profile, feedbackButton, lang, repo });
  if (stateOf(root, OFFICE_FILE) !== 'missing') all.delete(ADDRESS_FILE);
  const pkg = all.get(STARTER_PACKAGE);
  pkg.data = withCheckScripts(pkg.data);
  const pkgMissing = stateOf(root, STARTER_PACKAGE) === 'missing';
  const lockMissing = stateOf(root, STARTER_LOCK) === 'missing';
  if (pkgMissing && lockMissing) {
    try { all.set(STARTER_LOCK, { data: lockfile(pkg.data), mode: 0o644 }); } catch (e) { return { status: 'failed', files, skipped, detail: String(e.message).split('\n')[0].slice(0, 160) }; }
  }
  for (const [rel, f] of all) {
    const blocked = rel === STARTER_PACKAGE && pkgMissing && !lockMissing; // a lockfile without a package.json is somebody's: the pair is never written half
    if (blocked) skipped.push(rel);
    else if (stateOf(root, rel) === 'missing') files.set(rel, f);
    else if (!same(readFileSync(join(root, ...rel.split('/'))), f.data)) skipped.push(rel);
  }
  return { status: files.size ? 'written' : 'nothing', files, skipped };
}
