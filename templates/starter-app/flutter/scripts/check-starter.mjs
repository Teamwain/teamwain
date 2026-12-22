// Checks the Flutter starter without installing anything: `node scripts/check-starter.mjs [dir] [--template]` (exit 1 = problems).
// Default = a finished project (the app name and package are already filled in). `--template` = the raw teamwain template, where the placeholders must still be there.
// Self-contained (no dependency, no YAML library), so it runs in the generated project as well as in the teamwain tests. Pure functions return problem lists; only `checkDir` reads files.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

export const LIMITS = Object.freeze({ readmeLangs: ['en', 'cs', 'de'], requiredDeps: ['flutter', 'material_ui'], requiredDevDeps: ['flutter_test', 'flutter_lints'], pubHost: 'https://pub.dev' });
const problem = (code, message) => ({ code, message });
const walk = (dir, skip) => (existsSync(dir) ? readdirSync(dir).sort().flatMap((n) => (skip.includes(n) ? [] : statSync(join(dir, n)).isDirectory() ? walk(join(dir, n), skip) : [join(dir, n)])) : []);
/** A version without a range operator: `1.2.3` (no `^`, `>=`, `any`, URL or tag), so two installs give the same app. */
export const isPinned = (v) => typeof v === 'string' && /^\d+\.\d+\.\d+$/.test(v);
/** A valid Dart package name: lower case letters, digits and underscores, starts with a letter. */
export const isPackageName = (v) => typeof v === 'string' && /^[a-z][a-z0-9_]*$/.test(v);

/** The top level of pubspec.yaml as `{ key: scalar | { child: scalar | { grandchild: scalar } } }` (two levels are enough here). Comments and blank lines are skipped; no anchors, no flow style. */
export function parsePubspec(text) {
  const root = {};
  let top = null;
  let sub = null;
  for (const raw of String(text).split('\n')) {
    const line = raw.replace(/\s+#.*$/, '').replace(/^\s*#.*$/, '');
    if (line.trim() === '') continue;
    const indent = line.length - line.trimStart().length;
    const m = line.trim().match(/^([A-Za-z0-9_.-]+):\s*(.*)$/);
    if (!m) continue;
    const [, key, rest] = m;
    const value = rest.replace(/^["']|["']$/g, '');
    if (indent === 0) { top = key; sub = null; root[key] = rest === '' ? {} : value; }
    else if (indent === 2 && top && typeof root[top] === 'object') { sub = key; root[top][key] = rest === '' ? {} : value; }
    else if (indent >= 4 && top && sub && typeof root[top][sub] === 'object') root[top][sub][key] = value;
  }
  return root;
}

/** pubspec.yaml: a named package (the placeholder only in the template), not publishable, exact versions, no git / path dependencies, the dependencies the app and the tests need. */
export function pubspecProblems(pub, { template = false } = {}) {
  const out = [];
  if (template ? pub.name !== '__APP_PACKAGE__' : !isPackageName(pub.name)) out.push(problem('pubspec-name', template ? 'name must still be the placeholder __APP_PACKAGE__' : 'name must be lower case letters, digits and underscores, starting with a letter'));
  if (pub.publish_to !== 'none') out.push(problem('pubspec-publish', 'publish_to must be none (an app is not a pub.dev package)'));
  if (typeof pub.environment?.sdk !== 'string' || pub.environment.sdk === '' || pub.environment.sdk === 'any') out.push(problem('pubspec-sdk', 'environment.sdk needs a constraint'));
  for (const group of ['dependencies', 'dev_dependencies']) {
    for (const [name, v] of Object.entries(pub[group] ?? {})) {
      if (typeof v === 'object') { if (v.sdk !== 'flutter' || Object.keys(v).length !== 1) out.push(problem('pubspec-source', `${group}.${name} comes from ${Object.keys(v).join('/')}: only the Flutter SDK or pub.dev`)); continue; }
      if (!isPinned(v)) out.push(problem('pubspec-unpinned', `${group}.${name} is "${v}": pin an exact version`));
    }
  }
  for (const d of LIMITS.requiredDeps) if (pub.dependencies?.[d] === undefined) out.push(problem('pubspec-dependency', `dependencies.${d} is missing`));
  for (const d of LIMITS.requiredDevDeps) if (pub.dev_dependencies?.[d] === undefined) out.push(problem('pubspec-dependency', `dev_dependencies.${d} is missing`));
  return out;
}

/** Packages of pubspec.lock: `{ name: { dependency, source, url, sha256, version } }`. */
export function parseLock(text) {
  const packages = {};
  let current = null;
  for (const line of String(text).split('\n')) {
    const name = line.match(/^ {2}([A-Za-z0-9_]+):\s*$/);
    if (name) { current = packages[name[1]] = {}; continue; }
    const field = line.match(/^ {4,6}(dependency|source|url|sha256|version):\s*(?:"([^"]*)"|([^"\s]*))\s*$/);
    if (field && current) current[field[1]] = field[2] ?? field[3];
  }
  return packages;
}

/** pubspec.lock must exist (`flutter pub get` records it), match the direct dependencies of pubspec.yaml and fetch only from pub.dev with a hash. */
export function lockProblems(lockText, pub) {
  if (typeof lockText !== 'string' || !/^packages:/m.test(lockText)) return [problem('lock-missing', 'pubspec.lock is missing: run `flutter pub get` once on your computer and commit it')];
  const out = [];
  const lock = parseLock(lockText);
  for (const group of ['dependencies', 'dev_dependencies']) {
    for (const [name, v] of Object.entries(pub[group] ?? {})) {
      if (typeof v === 'object') continue;
      if (lock[name]?.version !== v) out.push(problem('lock-stale', `pubspec.lock has ${name} ${lock[name]?.version ?? '(none)'}, pubspec.yaml pins ${v}; run flutter pub get`));
    }
  }
  // The direct entries of the lock are exactly the direct dependencies of pubspec.yaml (kind included): a lock written for another pubspec (or a trimmed one) fails `--enforce-lockfile`.
  const want = { ...Object.fromEntries(Object.keys(pub.dependencies ?? {}).map((n) => [n, 'direct main'])), ...Object.fromEntries(Object.keys(pub.dev_dependencies ?? {}).map((n) => [n, 'direct dev'])) };
  for (const [name, p] of Object.entries(lock)) if (p.dependency?.startsWith('direct') && want[name] !== p.dependency) out.push(problem('lock-direct', `pubspec.lock marks ${name} as "${p.dependency}", pubspec.yaml does not declare it that way`));
  for (const [name, kind] of Object.entries(want)) if (lock[name] && lock[name].dependency !== kind) out.push(problem('lock-direct', `pubspec.lock marks ${name} as "${lock[name].dependency}", pubspec.yaml declares "${kind}"`));
  for (const [name, p] of Object.entries(lock)) {
    if (p.source === 'sdk') continue;
    if (p.source !== 'hosted' || p.url !== LIMITS.pubHost) out.push(problem('lock-host', `${name} comes from ${p.url ?? p.source}, not from ${LIMITS.pubHost}`));
    if (!/^[0-9a-f]{64}$/.test(p.sha256 ?? '')) out.push(problem('lock-integrity', `${name} has no sha256 hash`));
  }
  return out;
}

/** lib/core is the logic layer: no Flutter, no Material, no dart:ui / dart:html, no import from the UI. `files` = `[{ path, text }]`. */
const BANNED = [
  [/\bimport\s+['"]package:(?:flutter|material_ui|flutter_test)\//, 'Flutter import'],
  [/\bimport\s+['"]dart:(?:ui|html|js|js_interop|io)['"]/, 'platform library'],
  [/\b(?:import|export)\s+['"][^'"]*(?:\.\.\/ui\/|\/ui\/)/, 'import from the UI'],
];
export function coreProblems(files) {
  const out = [];
  for (const f of files) {
    const code = f.text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    for (const [re, what] of BANNED) if (re.test(code)) out.push(problem('core-purity', `${f.path}: ${what} in lib/core (logic must stay independent of the UI)`));
  }
  return out;
}

/** No token, password or key written into a file of the project (the name of a variable is fine, a value is not). */
const SECRET = /(?:ACCESS_TOKEN|API_KEY|SECRET|PASSWORD|STORE_PASSWORD|KEY_PASSWORD|PRIVATE_KEY)['"]?\s*[:=]\s*['"]?[A-Za-z0-9_\-./+=]{12,}|-----BEGIN [A-Z ]*PRIVATE KEY-----/;
export const secretProblems = (files) => files.filter((f) => SECRET.test(f.text)).map((f) => problem('secret', `${f.path} contains what looks like a secret value`));

/** README in en + cs + de, each with the preview artifact and the test command. Only the raw template (`template: true`) must still carry the title placeholder. */
export function readmeProblems(readmes, { template = false } = {}) {
  const out = [];
  for (const l of LIMITS.readmeLangs) {
    const t = readmes[l];
    if (typeof t !== 'string') { out.push(problem('readme-missing', `README.${l}.md is missing`)); continue; }
    const wanted = [[/web-preview/, 'the artifact name web-preview'], [/flutter test/, 'flutter test']];
    if (template) wanted.unshift([/__APP_NAME__/, 'the title placeholder __APP_NAME__']);
    for (const [re, what] of wanted) if (!re.test(t)) out.push(problem('readme-content', `README.${l}.md lacks ${what}`));
  }
  return out;
}

const read = (p) => { try { return readFileSync(p, 'utf8'); } catch { return null; } };

/** Runs every check on a starter directory: a finished project by default, the raw template with `{ template: true }`. */
export function checkDir(root, { template = false } = {}) {
  const out = [];
  const pubText = read(join(root, 'pubspec.yaml'));
  if (pubText === null) out.push(problem('pubspec-read', 'pubspec.yaml is missing'));
  else { const pub = parsePubspec(pubText); out.push(...pubspecProblems(pub, { template }), ...lockProblems(read(join(root, 'pubspec.lock')), pub)); }
  const files = walk(root, ['build', '.dart_tool', 'android', 'ios', 'web', '.git', 'pubspec.lock']).filter((p) => /\.(dart|yaml|mjs|md)$/.test(p)).map((p) => ({ path: relative(root, p).split('\\').join('/'), text: readFileSync(p, 'utf8') }));
  const core = files.filter((f) => /^lib\/core\/.+\.dart$/.test(f.path));
  if (core.length === 0) out.push(problem('core-missing', 'lib/core is missing or empty'));
  if (!files.some((f) => /^test\/.+_test\.dart$/.test(f.path))) out.push(problem('tests-missing', 'test/ has no *_test.dart file'));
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
