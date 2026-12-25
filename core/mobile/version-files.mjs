// core/mobile/version-files.mjs: what the project files say about the version (T95c1, #912). Pure: text in, readings out; nothing is guessed.
// A reading = { platform, field: 'version' | 'build', value } or { platform, field, problem: <question code> }.
import { posix } from 'node:path';
import { PLATFORMS, VERSION_RE, isBuild } from './constants.mjs';

const unquote = (s) => s.trim().replace(/^(["'])(.*)\1$/, '$2').trim();

/** One raw value → a reading. `undefined` = the file does not say (no reading). */
function reading(platform, field, raw) {
  if (raw === undefined || raw === null) return [];
  const text = unquote(String(raw));
  if (field === 'version') return [VERSION_RE.test(text) ? { platform, field, value: text } : { platform, field, problem: 'badVersion' }];
  return [/^\d+$/.test(text) && isBuild(Number(text)) ? { platform, field, value: Number(text) } : { platform, field, problem: 'badBuild' }];
}

/** Drops `//` and block comments, but not inside a quoted text (`"https://…"`). */
const stripComments = (text) => text.replace(/("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (m, quoted) => quoted ?? ' ');

/** Flutter: the top-level `version: 1.4.2+57` is the version and the build number of BOTH platforms. */
export function readPubspec(text) {
  const lines = [...text.matchAll(/^version[ \t]*:[ \t]*(.*)$/gm)].map((m) => unquote(m[1].replace(/(^|\s)#.*$/, '')));
  if (lines.length > 1) return PLATFORMS.map((platform) => ({ platform, field: 'version', problem: 'ambiguous' }));
  if (!lines[0]) return [];
  const plus = lines[0].indexOf('+');
  const [version, build] = plus < 0 ? [lines[0]] : [lines[0].slice(0, plus), lines[0].slice(plus + 1)];
  return PLATFORMS.flatMap((p) => [...reading(p, 'version', version), ...reading(p, 'build', build)]);
}

const parseJson = (text) => { try { const v = JSON.parse(text); return v && typeof v === 'object' && !Array.isArray(v) ? v : null; } catch { return null; } };
const unreadable = () => PLATFORMS.map((platform) => ({ platform, field: 'version', problem: 'unreadable' }));

/** Expo `app.json`: one version, a build number for each platform (`android.versionCode`, `ios.buildNumber`). */
export function readAppJson(text) {
  const json = parseJson(text);
  if (!json) return unreadable();
  const app = json.expo ?? json;
  return PLATFORMS.flatMap((p) => [
    ...reading(p, 'version', app[p]?.version ?? app.version),
    ...reading(p, 'build', p === 'android' ? app.android?.versionCode : app.ios?.buildNumber),
  ]);
}

/** Expo `eas.json`: unless the numbers are kept locally, the service holds them and the ones in `app.json` do not count. */
export function readEasJson(text) {
  const json = parseJson(text);
  if (!json) return unreadable();
  return json.cli?.appVersionSource === 'local' ? [] : PLATFORMS.map((platform) => ({ platform, field: 'build', remote: true }));
}

/** Values the Flutter tooling fills in from `pubspec.yaml`: the file has no opinion of its own. */
const FROM_FLUTTER = /^(?:flutter\.version(?:Code|Name)(?:\(\))?|flutterVersion(?:Code|Name)(?:\.to(?:Integer|Int)\(\))?|"?\$\(FLUTTER_BUILD_(?:NUMBER|NAME)\)"?)$/;

/** Every value of a setting in a file; two different values = ambiguous (flavours, targets). */
function single(platform, field, raws) {
  const own = [...new Set(raws.map((r) => r.trim()).filter((r) => !FROM_FLUTTER.test(r)).map(unquote))];
  return own.length > 1 ? [{ platform, field, problem: 'ambiguous' }] : reading(platform, field, own[0]);
}

/** Native Android: `versionCode = 57` / `versionCode 57`, `versionName = "1.4.2"` (Kotlin and Groovy). */
export function readGradle(text) {
  const code = stripComments(text);
  const find = (pattern) => [...code.matchAll(new RegExp(pattern, 'gm'))].map((m) => m[1]);
  const raws = (name) => [
    ...find(`^(?:.*[\\s{;])?${name}\\b[ \\t]*=?[ \\t]*([^\\n;}]*)`),
    // `android.defaultConfig.versionCode = 80` sets the value too; `versionCode = flutter.versionCode` only reads one
    ...find(`^.*\\.${name}(?:[ \\t]*=(?!=)|[ \\t]+(?=["'\\d]))[ \\t]*([^\\n;}]*)`),
  ];
  return [...single('android', 'version', raws('versionName')), ...single('android', 'build', raws('versionCode'))];
}

/** Native iPhone (`project.pbxproj`): the settings of the app; the configurations of test targets carry their own meaningless numbers.
 * A setting for one SDK only (`"CURRENT_PROJECT_VERSION[sdk=iphoneos*]"`) is a value like any other. */
export function readXcode(text) {
  const blocks = stripComments(text).split(/isa\s*=\s*XCBuildConfiguration\s*;/).slice(1)
    .filter((b) => !/\b(?:TEST_HOST|TEST_TARGET_NAME|BUNDLE_LOADER)\s*=/.test(b) && !/PRODUCT_BUNDLE_IDENTIFIER\s*=\s*"?[^;"]*Tests"?\s*;/.test(b));
  const raws = (name) => blocks.flatMap((b) => [...b.matchAll(new RegExp(`\\b${name}(?:\\[[^\\]]*\\])*"?\\s*=\\s*([^;]*);`, 'g'))].map((m) => m[1]));
  return [...single('ios', 'version', raws('MARKETING_VERSION')), ...single('ios', 'build', raws('CURRENT_PROJECT_VERSION'))];
}

export const READERS = Object.freeze({
  'pubspec.yaml': readPubspec, 'app.json': readAppJson, 'eas.json': readEasJson, 'build.gradle': readGradle, 'build.gradle.kts': readGradle, 'project.pbxproj': readXcode,
});

/** Readings of all files. `files` = [{ path, text }]; a file this module does not know is a mistake of the caller. */
export function readVersionFiles(files) {
  return files.flatMap(({ path, text }) => {
    const reader = READERS[posix.basename(path)];
    if (!reader) throw new TypeError(`version file not supported: ${path}`);
    return reader(String(text ?? ''));
  });
}
