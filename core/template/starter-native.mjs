// core/template/starter-native.mjs — the app starters of the profiles `android-kotlin`, `ios-swift`, `expo`, `flutter` and `python-data` for the bootstrap (T14m, issue #355; T16b, issue #376; T17d, issue #435 adds `python-data`; pattern: T14l #341, core/template/starter-web.mjs).
// The starters live as plain files in templates/starter-app/<android|ios|expo|flutter|python>; this module lists them, fills the app name (escaped for the type of file it lands in) and plans what the bootstrap may write.
// Pure: reads the template directory and the target folder, writes nothing. The bootstrap (core/setup/ci.mjs) writes the result; it never overwrites a file that is there.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { designFiles } from '#core/design/brief.mjs';
import { TOKENS_PATH, defaultTokens, normalizeHex } from '#core/design/tokens.mjs';
import { readText, stateOf } from '#core/init/fs-safe.mjs';
import { STARTER_LIMITS, STARTER_LOCK, STARTER_PACKAGE, planStarterWrites, slugify } from '#core/template/starter-web.mjs';

const TEMPLATES = fileURLToPath(new URL('../../templates', import.meta.url));
/** Technical profile (`app.profile`) -> folder of its starter in templates/starter-app (one source). `web-auth` has its starter in starter-web.mjs (T14g6). */
export const NATIVE_STARTERS = Object.freeze({ 'android-kotlin': 'android', 'ios-swift': 'ios', expo: 'expo', flutter: 'flutter', 'python-data': 'python' });
/** Files that must stay executable (the Gradle wrapper script): the mode is set here, not taken from the checkout. */
export const EXECUTABLE_FILES = Object.freeze(['gradlew']);
/** T14h6 (#385): the checklist of the store release is an issue form of every mobile profile (not of `python-data`: nothing goes to a store) (source: one file in templates, as the error form of T18a). */
export const STORE_FORM_SOURCE = join(TEMPLATES, 'issue-forms', 'store-release.yml');
export const STORE_FORM_TARGET = '.github/ISSUE_TEMPLATE/store-release.yml';
const PLACEHOLDER = '__APP_NAME__';
/** Flutter: the name of the Dart package (`pubspec.yaml` `name:` and the `package:` imports of the tests); derived from the app name, never typed text. */
const PACKAGE_PLACEHOLDER = '__APP_PACKAGE__';
/** The files of the Flutter starter that may carry the package placeholder (anywhere else it stays unresolved and the plan throws). */
const PACKAGE_FILES = /^(?:pubspec\.yaml|test\/[\w/]+\.dart)$/;
/** Words a Dart package must not be called (reserved words of the language; `pub` refuses them). */
const DART_RESERVED = new Set(['abstract', 'as', 'assert', 'async', 'await', 'break', 'case', 'catch', 'class', 'const', 'continue', 'covariant', 'default', 'deferred', 'do', 'dynamic', 'else', 'enum', 'export', 'extends', 'extension', 'external', 'factory', 'false', 'final', 'finally', 'for', 'function', 'get', 'hide', 'if', 'implements', 'import', 'in', 'interface', 'is', 'late', 'library', 'mixin', 'new', 'null', 'of', 'on', 'operator', 'part', 'required', 'rethrow', 'return', 'set', 'show', 'static', 'super', 'switch', 'sync', 'this', 'throw', 'true', 'try', 'typedef', 'var', 'void', 'while', 'with', 'yield']);
/** Python (T17d): the project name of `pyproject.toml` (`__APP_PACKAGE__`), derived from the app name like the Dart package, never typed text. */
const PYTHON_NAME_FILES = /^pyproject\.toml$/;
/** Python dashboard (T17d): the theme file of Streamlit carries one placeholder per colour; the value is always a normalized hex colour of the design tokens (`appColors`). */
export const PYTHON_THEME_FILE = '.streamlit/config.toml';
const PYTHON_THEME_COLORS = Object.freeze({ __COLOR_PRIMARY__: 'primary', __COLOR_SURFACE__: 'surface', __COLOR_ACCENT_SURFACE__: 'accentSurface', __COLOR_TEXT__: 'text' });
/** Colour keys of the design tokens a profile reads (Expo: the splash and the app colour; Python: the Streamlit theme). */
const COLOR_KEYS = Object.freeze({ default: Object.freeze(['primary', 'surface']), 'python-data': Object.freeze(['primary', 'surface', 'accentSurface', 'text']) });
const colorKeysOf = (profile) => COLOR_KEYS[profile] ?? COLOR_KEYS.default;
/** The check script of a starter talks ABOUT the placeholder (it checks the raw template): it is copied byte for byte. */
const VERBATIM = Object.freeze(['scripts/check-starter.mjs']);
const ANY_PLACEHOLDER = /__[A-Z][A-Z_]*__/g;

/** Folder of the starter of `profile` (path built from segments), or null when the profile has no native starter. */
export const starterDirOf = (profile) => (Object.hasOwn(NATIVE_STARTERS, profile) ? join(TEMPLATES, 'starter-app', NATIVE_STARTERS[profile]) : null);

const xml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
// Android string resource: backslash, quotes and a leading `@` / `?` are special for aapt2 (the XML escaping comes after).
const androidString = (s) => s.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/"/g, '\\"').replace(/^([@?])/, '\\$1');
// Swift literal: backslash and quote, control characters as \u{..} (an unescaped `\(` would be an interpolation).
const swiftLiteral = (s) => s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\u0000-\u001f\u007f]/g, (c) => `\\u{${c.charCodeAt(0).toString(16)}}`);
// Kotlin literal: backslash, quote and `$` (a template).
const kotlinLiteral = (s) => s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\$/g, '\\$').replace(/[\u0000-\u001f\u007f]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

// Dart literal (single-quoted in the template): backslash, quote and `$` (an interpolation), control characters as \u{..}.
const dartLiteral = (s) => s.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\$/g, '\\$').replace(/[\u0000-\u001f\u007f]/g, (c) => `\\u{${c.charCodeAt(0).toString(16)}}`);

/** Valid Dart package name of an app name: lower case letters, digits and underscores, starts with a letter, not a reserved word, at most 40 characters. Never throws, never empty. */
export function dartPackageName(name) {
  let pkg = slugify(name).replace(/-/g, '_').replace(/_+/g, '_').replace(/^_+|_+$/g, '');
  if (!/^[a-z]/.test(pkg)) pkg = `app_${pkg}`;
  pkg = pkg.slice(0, 40).replace(/_+$/, '');
  return DART_RESERVED.has(pkg) ? `${pkg}_app` : pkg;
}

/**
 * The name as it goes into a file of type `rel`. A type that is not listed here THROWS: a placeholder in a file the escaping does not know would be an injection.
 * @param {string} rel relative POSIX path @param {string} value display text
 */
export function escapeNative(rel, value) {
  if (/(^|\/)strings\.xml$/.test(rel)) return xml(androidString(value));
  if (/\.xml$/.test(rel)) return xml(value);
  if (/\.json$/.test(rel)) return JSON.stringify(value).slice(1, -1);
  if (/\.swift$/.test(rel)) return swiftLiteral(value);
  if (/\.(kt|kts)$/.test(rel)) return kotlinLiteral(value);
  if (/\.dart$/.test(rel)) return dartLiteral(value);
  if (/\.md$/.test(rel)) return value; // README text: shown, not interpreted
  throw new Error(`${rel}: no escaping for a placeholder in this type of file`);
}

/** Python project name (PEP 508): letters, digits and hyphens from the app name; never empty (`slugify` has a fallback). */
export const pythonProjectName = (name) => slugify(name);

/** Text file = no NUL byte (the Gradle wrapper jar, images and so on are binary and stay byte for byte). */
const isText = (buf) => !buf.includes(0);

function walk(dir) {
  return readdirSync(dir).sort().flatMap((n) => (statSync(join(dir, n)).isDirectory() ? walk(join(dir, n)) : [join(dir, n)]));
}

/**
 * T19c1 (#412): the colours of `app.json` (the splash background and the colour of the app in Expo Go) come from the design tokens, as the screens do: the design/tokens.json of the project if it is there (never overwritten),
 * else the tokens the design answer makes (`design` = `{ choice, detail, lang }` of the installation: the starter is planned BEFORE the design files are written), else the factory defaults. A value that is not a hex colour is never used (the default is).
 * @returns {Record<string, string>} `keys` (default `primary` and `surface`) -> hex colour; the Python dashboard also reads `accentSurface` and `text`
 */
export function appColors({ root, design, keys = COLOR_KEYS.default } = {}) {
  const fallback = defaultTokens().color;
  let color = {};
  try {
    if (root && stateOf(root, TOKENS_PATH) === 'file') color = JSON.parse(readText(root, TOKENS_PATH))?.color ?? {};
    else if (design) color = JSON.parse(designFiles(design).files.get(TOKENS_PATH).data).color ?? {};
  } catch { color = {}; } // an unreadable file or a design answer the installation will refuse anyway: the defaults, the real error comes from the design step
  const pick = (key) => normalizeHex(color?.[key]) ?? fallback[key];
  return Object.fromEntries(keys.map((key) => [key, pick(key)]));
}

/** Expo has no placeholder in `app.json`: the display name, the slug and the two colours (T19c1) are values of it; each is replaced exactly once or it throws (the template changed). */
function expoAppJson(text, name, colors) {
  const swap = (key, value) => {
    const re = new RegExp(`("${key}"\\s*:\\s*)"[^"\\\\]*"`, 'g');
    if ((text.match(re) ?? []).length !== 1) throw new Error(`app.json: "${key}" not found exactly once`);
    text = text.replace(re, (_, head) => `${head}${JSON.stringify(value)}`);
  };
  swap('name', name);
  swap('slug', slugify(name));
  swap('primaryColor', colors.primary); // the colour of the app in Expo Go
  swap('backgroundColor', colors.surface); // splash.backgroundColor (the only key of that name)
  return text;
}

/**
 * The files of the starter of `profile`: relative POSIX path -> `{ data: string | Buffer, mode }`. `appName` is display text; it is never put into a path or a command.
 * @param {string} profile `android-kotlin` | `ios-swift` | `expo` | `flutter`
 * @param {{ appName?: string, colors?: Record<string, string> }} o `colors` = `appColors(...)` (Expo `app.json`, the Python Streamlit theme); without it the defaults of the profile
 */
export function starterFilesFor(profile, { appName, colors = appColors({ keys: colorKeysOf(profile) }) } = {}) {
  const dir = starterDirOf(profile);
  if (!dir) throw new Error(`no native starter for the profile "${profile}"`);
  const name = typeof appName === 'string' && appName.trim() ? appName.trim().replace(/\s+/g, ' ') : STARTER_LIMITS.fallbackName;
  const files = new Map();
  for (const abs of walk(dir)) {
    const rel = relative(dir, abs).split('\\').join('/');
    if (rel.startsWith('.github/')) throw new Error(`${rel}: a starter never carries a workflow`); // the hard rule of the bootstrap, again at the source
    const raw = readFileSync(abs);
    const mode = EXECUTABLE_FILES.includes(rel) ? 0o755 : 0o644;
    if (VERBATIM.includes(rel) || !isText(raw)) { files.set(rel, { data: raw, mode }); continue; }
    let text = raw.toString('utf8');
    if (profile === 'expo' && rel === 'app.json') text = expoAppJson(text, name, colors);
    if (profile === 'flutter' && PACKAGE_FILES.test(rel)) text = text.replaceAll(PACKAGE_PLACEHOLDER, dartPackageName(name));
    if (profile === 'python-data' && PYTHON_NAME_FILES.test(rel)) text = text.replaceAll(PACKAGE_PLACEHOLDER, pythonProjectName(name));
    if (profile === 'python-data' && rel === PYTHON_THEME_FILE) for (const [placeholder, key] of Object.entries(PYTHON_THEME_COLORS)) text = text.replaceAll(placeholder, normalizeHex(colors?.[key]) ?? appColors({ keys: [key] })[key]);
    if (text.includes(PLACEHOLDER)) text = text.replaceAll(PLACEHOLDER, escapeNative(rel, name));
    const left = text.match(ANY_PLACEHOLDER);
    if (left) throw new Error(`${rel}: unresolved placeholder ${left[0]}`);
    files.set(rel, { data: text === raw.toString('utf8') ? raw : text, mode });
  }
  if (profile !== 'python-data') files.set(STORE_FORM_TARGET, { data: readFileSync(STORE_FORM_SOURCE), mode: 0o644 }); // an issue form, not a workflow: the "no .github/" guard above is about the starter folder only
  return files;
}

const same = (a, b) => Buffer.from(a).equals(Buffer.from(b));
/** The manifests and lock files that are written together or not at all: package.json + its lock (expo, python-data), pubspec.yaml + pubspec.lock (flutter), requirements.in + requirements.txt (python-data: the hashes belong to exactly these versions). The manifest comes first. */
const NPM_PAIR = Object.freeze([STARTER_PACKAGE, STARTER_LOCK]);
const PAIRS = Object.freeze({ expo: [NPM_PAIR], flutter: [['pubspec.yaml', 'pubspec.lock']], 'python-data': [['requirements.in', 'requirements.txt'], NPM_PAIR] });
/** T25-0 (#798): profiles whose starter has no check a pull request runs (their tests need a heavy SDK or macOS): the person is told that tests are not there yet. */
export const PROFILES_WITHOUT_CHECKS = Object.freeze(['android-kotlin', 'ios-swift', 'flutter']);

/**
 * What the bootstrap writes into the project at `root` for a native `profile`. Never overwrites: a file that is there is skipped (and named when its content differs); a second run changes nothing.
 * Expo, Flutter and Python: the manifest and its lockfile (both from the template: no network) are written together and only when BOTH are missing, never a half pair (as T14l).
 * @returns {{ status: 'other-profile'|'written'|'nothing', files: Map<string, {data: string|Buffer, mode: number}>, skipped: string[] }}
 */
export function planNativeStarterWrites({ root, profile, appName, design }) {
  const files = new Map();
  const skipped = [];
  if (!starterDirOf(profile)) return { status: 'other-profile', files, skipped };
  const all = starterFilesFor(profile, { appName, colors: appColors({ root, design, keys: colorKeysOf(profile) }) });
  const pairs = PAIRS[profile] ?? [];
  for (const [rel, f] of all) {
    const missing = stateOf(root, rel) === 'missing';
    const pair = pairs.find((p) => p.includes(rel));
    if (pair && all.has(pair[0]) && !pair.every((p) => stateOf(root, p) === 'missing')) {
      if (!missing && !same(readFileSync(join(root, ...rel.split('/'))), f.data)) skipped.push(rel);
      else if (missing && rel === pair[0]) skipped.push(rel); // a lockfile without its manifest is somebody's: the pair is never written half
      continue;
    }
    if (missing) files.set(rel, f);
    else if (!same(readFileSync(join(root, ...rel.split('/'))), f.data)) skipped.push(rel);
  }
  return { status: files.size ? 'written' : 'nothing', files, skipped };
}

/**
 * One entry for the bootstrap: the native starters of this module, the web starter of `starter-web.mjs` for the rest (it answers `other-profile` for a profile without a starter).
 * @param {{ root: string, profile?: string, appName?: string, lockfile?: (packageText: string) => string, design?: { choice?: string, detail?: string, lang?: string }, feedbackButton?: boolean, lang?: string, repo?: string }} o `lang` = project language and `repo` = `owner/name` (web starter only); `feedbackButton` = `app.feedbackButton` (T54: only the web starter has the button); `design` = the design answer (T19c1: only the Expo `app.json` colours read it)
 */
export function planStarter({ root, profile, appName, lockfile, design, feedbackButton, lang, repo }) {
  if (starterDirOf(profile)) return planNativeStarterWrites({ root, profile, appName, design });
  return planStarterWrites({ root, profile, appName, feedbackButton, lang, repo, ...(lockfile ? { lockfile } : {}) });
}
