// Checks the iOS starter without a Mac or Xcode: `node scripts/check-starter.mjs [dir]` (exit 1 = problems).
// Self-contained (no dependency), so it runs in the generated project as well as in the teamwain tests. Pure functions return problem lists; only `checkDir` reads files.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

export const LIMITS = Object.freeze({ locales: ['en', 'cs', 'de'], catalog: 'App/Localizable.xcstrings' });
const problem = (code, message) => ({ code, message });
const walk = (dir) => (existsSync(dir) ? readdirSync(dir).sort().flatMap((n) => (statSync(join(dir, n)).isDirectory() ? walk(join(dir, n)) : [join(dir, n)])) : []);

/** The logic in Sources/ must stay free of the UI frameworks (plain unit tests, portable logic). */
export function coreProblems(files) {
  return files.filter((f) => /(^|\/)Sources\/[^/]+\/[^/]+\.swift$/.test(f.path)).flatMap((f) => (f.text.match(/^\s*import\s+(SwiftUI|UIKit|AppKit)\b/m) ? [problem('core-imports-ui', `${f.path}: the logic must not import SwiftUI, UIKit or AppKit`)] : []));
}

/** Every locale defines every text of the catalog (the name of the app is not translated: it is the navigation title placeholder). */
export function catalogProblems(json) {
  let catalog;
  try { catalog = JSON.parse(json); } catch { return [problem('catalog-json', `${LIMITS.catalog} is missing or is not valid JSON`)]; }
  const out = [];
  if (catalog.sourceLanguage !== 'en') out.push(problem('catalog-source', 'the source language of the catalog must be en'));
  for (const [key, entry] of Object.entries(catalog.strings ?? {})) {
    for (const l of LIMITS.locales) if (!entry.localizations?.[l]?.stringUnit?.value) out.push(problem('catalog-missing', `${LIMITS.catalog}: "${key}" has no ${l} text`));
  }
  if (Object.keys(catalog.strings ?? {}).length === 0) out.push(problem('catalog-empty', 'the catalog has no text'));
  return out;
}

/** The package manifest is the one the CI job runs `swift test` on: it names a test target and the iOS platform. */
export function packageProblems(text) {
  const out = [];
  if (!/\.testTarget\(/.test(text)) out.push(problem('package-tests', 'Package.swift has no testTarget'));
  if (!/\.iOS\(/.test(text)) out.push(problem('package-ios', 'Package.swift declares no iOS platform'));
  return out;
}

/** No signing material in the project: no certificate / profile / key file and no team id or signing identity in a build setting. */
export function secretProblems(paths, texts) {
  const out = paths.filter((p) => /\.(p12|cer|mobileprovision|provisionprofile|p8|pfx)$/.test(p)).map((p) => problem('secret-file', `${p}: signing material must not be in the repository`));
  for (const [p, t] of Object.entries(texts)) if (/DEVELOPMENT_TEAM\s*=\s*[A-Z0-9]{10}|CODE_SIGN_IDENTITY\s*=\s*"?(iPhone|Apple) (Distribution|Developer)|PROVISIONING_PROFILE_SPECIFIER\s*=\s*\S/.test(t)) out.push(problem('secret-setting', `${p}: a team or signing identity in a project file; Xcode Cloud / the release job supplies it`));
  return out;
}

/** Reads a project directory and returns every problem found. */
export function checkDir(dir = '.') {
  const read = (p) => (existsSync(join(dir, p)) ? readFileSync(join(dir, p), 'utf8') : '');
  const all = walk(dir).filter((p) => !/\/(\.build|DerivedData|node_modules)\//.test(`/${relative(dir, p)}`)).map((p) => relative(dir, p).split('\\').join('/'));
  const swift = all.filter((p) => p.endsWith('.swift')).map((p) => ({ path: p, text: read(p) }));
  const projectTexts = Object.fromEntries(all.filter((p) => /\.(pbxproj|xcconfig|plist|swift)$/.test(p)).map((p) => [p, read(p)]));
  return [...coreProblems(swift), ...catalogProblems(read(LIMITS.catalog)), ...packageProblems(read('Package.swift')), ...secretProblems(all, projectTexts)];
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const problems = checkDir(process.argv[2] ?? '.');
  for (const p of problems) console.error(`${p.code}: ${p.message}`);
  console.log(problems.length === 0 ? 'ios starter: ok' : `ios starter: ${problems.length} problem(s)`);
  process.exit(problems.length === 0 ? 0 : 1);
}
