// Checks the Expo starter without installing anything: `node scripts/check-starter.mjs [dir] [--template]` (exit 1 = problems).
// Default = a finished project (the app name is already filled in). `--template` = the raw teamwain template, where the title placeholder must still be there.
// Self-contained (no dependency), so it runs in the generated project as well as in the teamwain tests. Pure functions return problem lists; only `checkDir` reads files.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

export const LIMITS = Object.freeze({ readmeLangs: ['en', 'cs', 'de'], requiredDeps: ['expo', 'react', 'react-native'], registryHost: 'https://registry.npmjs.org/' });
const problem = (code, message) => ({ code, message });
const walk = (dir, skip) => (existsSync(dir) ? readdirSync(dir).sort().flatMap((n) => (skip.includes(n) ? [] : statSync(join(dir, n)).isDirectory() ? walk(join(dir, n), skip) : [join(dir, n)])) : []);
/** A version without a range operator: `1.2.3` (no `^`, `~`, `*`, `latest`, URL or tag), so two installs give the same app. */
export const isPinned = (v) => typeof v === 'string' && /^\d+\.\d+\.\d+$/.test(v);

/** app.json: a named app that can be exported as a static website (output `single`; `server` needs a server the starter does not have). */
export function appProblems(app) {
  const e = app?.expo;
  if (e === null || typeof e !== 'object') return [problem('app-shape', 'app.json needs an "expo" object')];
  const out = [];
  if (typeof e.name !== 'string' || e.name.trim() === '') out.push(problem('app-name', 'expo.name is missing or empty'));
  if (typeof e.slug !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(e.slug)) out.push(problem('app-slug', 'expo.slug must be lower case letters, digits and dashes'));
  if (!Array.isArray(e.platforms) || !e.platforms.includes('web')) out.push(problem('app-platform-web', 'expo.platforms must include "web": the preview is the web export'));
  if (e.web?.output !== 'single') out.push(problem('app-web-output', 'expo.web.output must be "single" (a static site any free hosting can serve)'));
  if (e.extra?.eas !== undefined || e.owner !== undefined) out.push(problem('app-account-bound', 'level 1 needs no Expo account: expo.extra.eas and expo.owner belong to the later levels'));
  return out;
}

/** package.json: exact versions, the entry file, no install scripts of our own (the CI installs with --ignore-scripts). */
export function packageProblems(pkg, exists) {
  const out = [];
  for (const group of ['dependencies', 'devDependencies']) {
    for (const [name, v] of Object.entries(pkg?.[group] ?? {})) if (!isPinned(v)) out.push(problem('package-unpinned', `${group}.${name} is "${v}": pin an exact version`));
  }
  for (const d of LIMITS.requiredDeps) if (!pkg?.dependencies?.[d]) out.push(problem('package-dependency', `dependencies.${d} is missing`));
  if (typeof pkg?.main !== 'string' || !exists(pkg.main)) out.push(problem('package-main', `"main" ${JSON.stringify(pkg?.main)} is not a file of the project`));
  for (const s of ['preinstall', 'install', 'postinstall', 'prepare']) if (pkg?.scripts?.[s] !== undefined) out.push(problem('package-install-script', `scripts.${s} would run on npm ci; the CI installs with --ignore-scripts`));
  if (typeof pkg?.scripts?.test !== 'string') out.push(problem('package-test', 'scripts.test is missing'));
  return out;
}

/** package-lock.json must exist (npm ci), describe the same direct dependencies and download only from the npm registry. */
export function lockProblems(lock, pkg) {
  if (lock === null || typeof lock !== 'object') return [problem('lock-missing', 'package-lock.json is missing or not JSON: `npm ci` needs it')];
  const out = [];
  const root = lock.packages?.[''] ?? {};
  for (const group of ['dependencies', 'devDependencies']) {
    const a = JSON.stringify(Object.entries(root[group] ?? {}).sort());
    const b = JSON.stringify(Object.entries(pkg?.[group] ?? {}).sort());
    if (a !== b) out.push(problem('lock-stale', `package-lock.json does not match package.json (${group}); run npm install`));
  }
  for (const [path, p] of Object.entries(lock.packages ?? {})) {
    if (p.resolved !== undefined && !String(p.resolved).startsWith(LIMITS.registryHost)) out.push(problem('lock-host', `${path || 'root'} is downloaded from ${p.resolved}, not from the npm registry`));
    if (path !== '' && !p.link && p.resolved !== undefined && !String(p.integrity ?? '').startsWith('sha')) out.push(problem('lock-integrity', `${path} has no integrity hash`));
  }
  return out;
}

/** src/core is the logic layer: no React, no React Native, no Expo, no browser global, no import from the UI. `files` = `[{ path, text }]`. */
const GLOBAL = 'browser global';
const BANNED = [
  [/\b(?:from|import)\s*\(?\s*['"](?:react|react-dom|react-native|react-native-web|expo|@expo|@react-native|react-native-[\w-]+|expo-[\w-]+)(?:\/[^'"]*)?['"]/, 'framework import'],
  [/\b(?:from|import)\s*\(?\s*['"][^'"]*(?:\.\.\/ui\/|\.\/ui\/)/, 'import from the UI'],
  [/\b(?:from|import)\s*\(?\s*['"][^'"]*\.(?:tsx|jsx|css)['"]/, 'UI file import'],
  [/\b(document|window|localStorage|sessionStorage|navigator|location)\s*(?:[.[]|\?\.(?!\d))/, GLOBAL],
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

/** No token or password written into a file of the project (the name of a variable is fine, a value is not). */
const SECRET = /(?:EXPO_TOKEN|ACCESS_TOKEN|API_KEY|SECRET|PASSWORD|PRIVATE_KEY)['"]?\s*[:=]\s*['"]?[A-Za-z0-9_\-./+=]{12,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:[sr]k_(?:live|test)|whsec)_[A-Za-z0-9]{16,}/;
export const secretProblems = (files) => files.filter((f) => SECRET.test(f.text)).map((f) => problem('secret', `${f.path} contains what looks like a secret value`));

/** README in en + cs + de, each with the two ways to a preview. Only the raw template (`template: true`) must still carry the title placeholder; a finished project has the name filled in. */
export function readmeProblems(readmes, { template = false } = {}) {
  const out = [];
  for (const l of LIMITS.readmeLangs) {
    const t = readmes[l];
    if (typeof t !== 'string') { out.push(problem('readme-missing', `README.${l}.md is missing`)); continue; }
    const wanted = [[/web-preview/, 'the artifact name web-preview'], [/Expo Go/, 'Expo Go']];
    if (template) wanted.unshift([/__APP_NAME__/, 'the title placeholder __APP_NAME__']);
    for (const [re, what] of wanted) if (!re.test(t)) out.push(problem('readme-content', `README.${l}.md lacks ${what}`));
  }
  return out;
}

const readJson = (p) => { try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return null; } };

/** Runs every check on a starter directory: a finished project by default, the raw template with `{ template: true }`. */
export function checkDir(root, { template = false } = {}) {
  const exists = (p) => existsSync(join(root, p));
  const out = [];
  const app = readJson(join(root, 'app.json'));
  if (app === null) out.push(problem('app-read', 'app.json is missing or not JSON')); else out.push(...appProblems(app));
  const pkg = readJson(join(root, 'package.json'));
  if (pkg === null) out.push(problem('package-read', 'package.json is missing or not JSON')); else { out.push(...packageProblems(pkg, exists)); out.push(...lockProblems(readJson(join(root, 'package-lock.json')), pkg)); }
  const files = walk(root, ['node_modules', 'dist', '.expo', 'package-lock.json', '.git']).filter((p) => /\.(ts|tsx|js|mjs|json|md)$/.test(p)).map((p) => ({ path: relative(root, p).split('\\').join('/'), text: readFileSync(p, 'utf8') }));
  const core = files.filter((f) => /^src\/core\/.+\.(ts|tsx|js|mjs)$/.test(f.path));
  if (core.length === 0) out.push(problem('core-missing', 'src/core is missing or empty'));
  out.push(...coreProblems(core), ...secretProblems(files));
  out.push(...readmeProblems(Object.fromEntries(LIMITS.readmeLangs.map((l) => [l, files.find((f) => f.path === `README.${l}.md`)?.text])), { template }));
  return out;
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const args = process.argv.slice(2);
  const problems = checkDir(args.find((a) => !a.startsWith('--')) ?? '.', { template: args.includes('--template') });
  for (const p of problems) console.error(`${p.code}: ${p.message}`);
  console.log(problems.length ? `check-starter: ${problems.length} problem(s)` : 'check-starter: ok');
  process.exit(problems.length ? 1 : 0);
}
