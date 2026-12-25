// core/template/adopt.mjs — "I already have an app, I want a factory for it" without a terminal (T18d, issue #370).
// The template repository of a beginner is normally EMPTY (only the template's own files). When the person uploaded their existing code into it first
// (docs/zacatecnik.md), the bootstrap must not write the starter app over it. This module is the pure part:
//  - `planAdoption(root)`: is this an existing project (files outside the template, no config yet)? which stack, which profile, which commands?
//  - `detectStack({ files, read })`: a PURE function over a list of paths and a reader (no disk, no network).
//  - `adoptLines(adoption, lang)`: the checklist of differences for the comment ("your app has no tests -> the first task can add them").
// Everything detected is a CHOICE from the catalog (profile id) or a command built from a fixed table + the NAMES of npm scripts that exist: no text of the project is ever run
// except as `npm run <script name>` (the name is checked against a strict pattern). Nothing here writes a file.
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { CONFIG_FILE } from '#core/config/index.mjs';
import { t } from '#core/i18n/index.mjs';
import { readText } from '#core/init/fs-safe.mjs';
import { CONFIG_PROFILE_IDS, UNSURE_PROFILE, appSection } from '#core/profiles/catalog.mjs';
import { MAP_PATH } from '#core/repomap/build.mjs';
import { describeProfile } from '#core/profiles/text.mjs';

/** Paths that belong to the template repository itself (or to GitHub): they do not make a repository "an existing project". First segment or file name, case-insensitive. */
export const TEMPLATE_OWNED = Object.freeze({ dirs: ['.github', '.git'], files: [/^readme(\.[a-z]{2})?(\.md)?$/i, /^license(\.\w+)?$/i, /^\.gitignore$/, /^\.gitattributes$/] });
/** Directories never listed (huge, not the person's code). */
const NEVER_LISTED = Object.freeze(['.git', 'node_modules']);
/** Limits of the file listing: a guard, not a feature. */
export const LIST_LIMITS = Object.freeze({ maxFiles: 5000, maxDepth: 6, maxReadBytes: 262144 });
/** A script name we may put into `npm run <name>`: the same shape `npmScriptOf` accepts. Anything else is not used. */
const SCRIPT_NAME = /^[A-Za-z0-9:_-]+$/;
/** Dependencies (in package.json) that make a Node project a web app; `@supabase/*` makes it `web-auth`. */
const WEB_DEPS = Object.freeze(['react', 'react-dom', 'preact', 'vue', 'svelte', 'solid-js', 'vite', 'next', 'astro', '@angular/core', 'nuxt', '@remix-run/react']);
/** Order in which a script is taken as "the fast check". */
const CHECK_SCRIPTS = Object.freeze(['check', 'typecheck', 'lint', 'test']);
/** Lock files of package managers the factory CI does not install (the workflows use npm). */
export const OTHER_LOCKS = Object.freeze({ 'pnpm-lock.yaml': 'pnpm', 'yarn.lock': 'yarn', 'bun.lockb': 'bun', 'bun.lock': 'bun' });
/** The fixed commands of the stacks that have no npm scripts (the same commands the app-build workflow runs). `null` = the stack has none we can name safely. */
const NATIVE_COMMANDS = Object.freeze({
  'android-kotlin': Object.freeze({ install: './gradlew --no-daemon --version', build: './gradlew --no-daemon assembleDebug', check: './gradlew --no-daemon lint', checkFull: './gradlew --no-daemon test' }),
  'ios-swift': Object.freeze({ install: 'swift package resolve', build: 'swift build', check: 'swift build', checkFull: 'swift test' }),
  flutter: Object.freeze({ install: 'flutter pub get', build: 'flutter build apk --debug', check: 'flutter analyze', checkFull: 'flutter test' }),
});

/** Does the path belong to the template or to GitHub (not the person's own project)? The generated repo map counts too: the workflow of older templates commits it before the installation. */
export const isOwned = (rel) => {
  if (rel === MAP_PATH) return true;
  const [first, ...rest] = rel.split('/');
  if (TEMPLATE_OWNED.dirs.includes(first)) return true;
  return rest.length === 0 && TEMPLATE_OWNED.files.some((re) => re.test(first));
};

/**
 * Bounded listing that also says whether it is whole (T94b, #903). Never throws, never follows a symbolic link.
 * `complete: false` = a limit cut the list or a folder could not be read; `unentered` = the folders that were too deep or could not be read; `links` = the symbolic links that were skipped.
 * @param {string} root
 * @param {{ maxFiles: number, maxDepth: number }} [limits]
 * @param {readonly string[]} [skip] names of folders not to enter; the ones met are returned in `skipped`
 * @returns {{ files: string[], links: string[], skipped: string[], unentered: string[], complete: boolean }}
 */
export function listTree(root, limits = LIST_LIMITS, skip = []) {
  const files = [];
  const skipped = [];
  const links = [];
  const unentered = [];
  let complete = true;
  let full = false;
  const walk = (rel, depth) => {
    let entries;
    try { entries = readdirSync(join(root, ...(rel ? rel.split('/') : [])), { withFileTypes: true }); } catch { complete = false; if (rel) unentered.push(rel); return; }
    for (const e of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (full) return;
      if (NEVER_LISTED.includes(e.name)) continue;
      const path = rel ? `${rel}/${e.name}` : e.name;
      if (e.isSymbolicLink()) links.push(path);
      else if (e.isDirectory() && skip.includes(e.name)) skipped.push(path);
      else if (e.isDirectory()) { if (depth < limits.maxDepth) walk(path, depth + 1); else { complete = false; unentered.push(path); } } else if (e.isFile()) {
        if (files.length >= limits.maxFiles) { full = true; complete = false; return; }
        files.push(path);
      }
    }
  };
  walk('', 0);
  return { files, links, skipped, unentered, complete };
}

/** Relative POSIX paths of the files under `root` (no `.git`, no `node_modules`, symbolic links skipped, bounded). Never throws: an unreadable folder is skipped. */
export const listFiles = (root) => listTree(root).files;

const parseJson = (text) => { try { const v = JSON.parse(text); return v && typeof v === 'object' && !Array.isArray(v) ? v : null; } catch { return null; } };
const depsOf = (pkg) => ({ ...(pkg?.dependencies ?? {}), ...(pkg?.devDependencies ?? {}) });
const hasDep = (deps, name) => Object.hasOwn(deps, name);
const at = (files, name) => files.includes(name);

/** Commands of a Node project from the scripts that exist. Anything missing keeps the default `npm run <name>` and is named in `missing` (the CI of that command is red until it exists). */
function nodeCommands({ pkg, files }) {
  const scripts = Object.fromEntries(Object.entries(pkg?.scripts ?? {}).filter(([k, v]) => SCRIPT_NAME.test(k) && typeof v === 'string'));
  const missing = [];
  const run = (name) => `npm run ${name}`;
  const install = at(files, 'package-lock.json') ? 'npm ci --ignore-scripts' : 'npm install --ignore-scripts';
  const build = run('build');
  if (!('build' in scripts)) missing.push('build');
  const checkName = CHECK_SCRIPTS.find((n) => n in scripts);
  const check = checkName ? run(checkName) : run('check');
  if (!checkName) missing.push('check');
  if (!('test' in scripts)) missing.push('tests');
  const checkFull = 'check:full' in scripts ? run('check:full') : check;
  const others = Object.entries(OTHER_LOCKS).filter(([f]) => at(files, f)).map(([, pm]) => pm);
  return { commands: { install, build, check, checkFull }, missing, packageManager: [...new Set(others)].filter(() => !at(files, 'package-lock.json')) };
}

/**
 * Detect the stack of an existing project. PURE: `files` = relative POSIX paths, `read(path)` = text of a file or undefined.
 * @param {{ files: string[], read: (rel: string) => string | undefined }} o
 * @returns {{ stack: string, profile: string, commands: object | null, missing: string[], packageManager: string[], signals: string[] }}
 *   `profile` is one id of the catalog the config accepts (`unsure` when the stack is unclear or has no profile yet); `commands` null = none can be named safely (today's defaults stay)
 */
export function detectStack({ files, read }) {
  const result = (stack, profile, extra = {}) => ({ stack, profile, commands: null, missing: [], packageManager: [], signals: [], ...extra });
  const profileOr = (id) => (CONFIG_PROFILE_IDS.includes(id) ? id : UNSURE_PROFILE); // a profile the catalog does not know yet (flutter before T16a) is `unsure`, never an invalid config
  const pkg = at(files, 'package.json') ? parseJson(read('package.json') ?? '') : null;
  const deps = depsOf(pkg);
  const appJson = at(files, 'app.json') ? parseJson(read('app.json') ?? '') : null;
  if (at(files, 'pubspec.yaml') && /^[^\S\r\n\u2028\u2029]*flutter\s*:/m.test(read('pubspec.yaml') ?? '')) return result('flutter', profileOr('flutter'), { commands: NATIVE_COMMANDS.flutter, signals: ['pubspec.yaml'] });
  if (pkg && (hasDep(deps, 'expo') || appJson?.expo)) return { ...result('expo', 'expo', { signals: ['package.json', ...(appJson?.expo ? ['app.json'] : [])] }), ...nodeCommands({ pkg, files }) };
  if (pkg && Object.keys(deps).some((d) => d.startsWith('@supabase/'))) return { ...result('node-web', 'web-auth', { signals: ['package.json', '@supabase/*'] }), ...nodeCommands({ pkg, files }) };
  if (pkg && (at(files, 'index.html') || WEB_DEPS.some((d) => hasDep(deps, d)))) return { ...result('node-web', 'web-pwa', { signals: ['package.json'] }), ...nodeCommands({ pkg, files }) };
  const gradle = ['build.gradle', 'build.gradle.kts', 'settings.gradle', 'settings.gradle.kts'].filter((f) => at(files, f));
  if (gradle.length) {
    const android = files.some((f) => f.endsWith('AndroidManifest.xml')) || gradle.some((f) => /com\.android/.test(read(f) ?? ''));
    if (android && at(files, 'gradlew')) return result('android', 'android-kotlin', { commands: NATIVE_COMMANDS['android-kotlin'], signals: gradle });
    return result(android ? 'android' : 'gradle', android ? 'android-kotlin' : UNSURE_PROFILE, { signals: gradle }); // no gradlew = the commands cannot run (the starter has it): defaults stay
  }
  if (at(files, 'Package.swift') || files.some((f) => /^[^/]+\.xcodeproj\//.test(f))) return result('ios', 'ios-swift', { commands: at(files, 'Package.swift') ? NATIVE_COMMANDS['ios-swift'] : null, signals: ['Package.swift'] });
  if (at(files, 'pyproject.toml')) return result('python', UNSURE_PROFILE, { signals: ['pyproject.toml'] });
  if (pkg) return { ...result('node', UNSURE_PROFILE, { signals: ['package.json'] }), ...nodeCommands({ pkg, files }) };
  return result('unknown', UNSURE_PROFILE);
}

/**
 * Is the repository at `root` an existing project, and what does the factory need to know about it?
 * `adopt: false` = the repository holds only the template's files (today's behaviour, byte for byte) or the factory is already installed (a re-run).
 * @param {string} root real path of the repository
 * @param {{ files?: string[] }} [o] `files` injectable (tests)
 * @returns {{ adopt: false } | { adopt: true, stack: string, profile: string, app: object, commands: object | null, missing: string[], packageManager: string[], signals: string[], fileCount: number }}
 */
export function planAdoption(root, { files } = {}) {
  const all = files ?? listFiles(root);
  if (all.includes(CONFIG_FILE)) return { adopt: false }; // already installed: a re-run behaves as it always did
  const own = all.filter((f) => !isOwned(f));
  if (!own.length) return { adopt: false };
  const read = (rel) => { try { return readText(root, rel).slice(0, LIST_LIMITS.maxReadBytes); } catch { return undefined; } };
  const d = detectStack({ files: own, read });
  return { adopt: true, ...d, app: appSection(d.profile), fileCount: own.length };
}

/** Options of `runInit` for an adopted project: its own commands when we can name them (then no placeholder package.json is written), else `undefined` = the options stay as they are. */
export const adoptInitOptions = (adoption) => (adoption.adopt && adoption.commands ? { packageJson: 'own', commands: { ...adoption.commands } } : undefined);

/**
 * The checklist of differences for the comment under the form. Names of files and scripts only; fixed texts of the catalog; nothing of the project's own text.
 * @param {{ stack: string, profile: string, commands: object | null, missing: string[], packageManager: string[] }} a result of `planAdoption`
 */
export function adoptLines(a, lang) {
  const T = (k, v) => t(`setup.ci.${k}`, v, lang);
  const p = describeProfile(a.profile, lang);
  const out = ['', `### ${T('adoptHeader')}`, '', T('adoptIntro'), '', `- ${T('adoptStack', { stack: `\`${a.stack}\``, title: p.title })}`];
  if (a.commands) out.push(`- ${T('adoptCommands', { install: `\`${a.commands.install}\``, build: `\`${a.commands.build}\``, check: `\`${a.commands.check}\``, full: `\`${a.commands.checkFull}\`` })}`);
  else out.push(`- ${T('adoptNoCommands')}`);
  for (const m of a.missing ?? []) out.push(`- ${T(`adoptMissing.${m}`)}`);
  if (a.packageManager?.length) out.push(`- ${T('adoptPackageManager', { manager: a.packageManager.map((m) => `\`${m}\``).join(', ') })}`);
  out.push(`- ${T('adoptKept')}`);
  return out;
}
