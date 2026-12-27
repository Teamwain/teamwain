// Checks the Android starter without Gradle or the Android SDK: `node scripts/check-starter.mjs [dir]` (exit 1 = problems).
// Self-contained (no dependency), so it runs in the generated project as well as in the teamwain tests. Pure functions return problem lists; only `checkDir` reads files.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

export const LIMITS = Object.freeze({ locales: ['values', 'values-cs', 'values-de'], wrapperJarMinBytes: 20000 });
const problem = (code, message) => ({ code, message });
const walk = (dir) => (existsSync(dir) ? readdirSync(dir).sort().flatMap((n) => (statSync(join(dir, n)).isDirectory() ? walk(join(dir, n)) : [join(dir, n)])) : []);

/** The core/ directory of the app must stay free of Android and Compose (plain JVM tests, portable logic). */
export function coreProblems(files) {
  return files.filter((f) => /\/core\/[^/]+\.kt$/.test(f.path)).flatMap((f) => (f.text.match(/^import\s+(android|androidx)\./m) ? [problem('core-imports-android', `${f.path}: the logic in core/ must not import android or androidx`)] : []));
}

/** The names of `<string name="...">` in a strings.xml. */
export const stringNames = (xml) => [...xml.matchAll(/<string\s+name="([^"]+)"/g)].map((m) => m[1]).sort();

/** Every locale defines the same texts as the default one (app_name is the default's only: the name is not translated). */
export function stringsProblems(byLocale) {
  const base = (byLocale.values ?? []).filter((n) => n !== 'app_name');
  const out = [];
  for (const loc of LIMITS.locales) if (!byLocale[loc]) out.push(problem('strings-locale', `res/${loc}/strings.xml is missing`));
  for (const [loc, names] of Object.entries(byLocale)) {
    if (loc === 'values') continue;
    for (const n of base) if (!names.includes(n)) out.push(problem('strings-missing', `res/${loc}/strings.xml lacks "${n}"`));
    for (const n of names) if (!base.includes(n)) out.push(problem('strings-extra', `res/${loc}/strings.xml has "${n}" which the default does not`));
  }
  return out;
}

/** The wrapper is pinned: distribution over https from services.gradle.org with a checksum, and the jar is present. */
export function wrapperProblems(props, jarBytes) {
  const out = [];
  const url = props.match(/^distributionUrl=(.+)$/m)?.[1]?.replace(/\\/g, '');
  if (!url || !/^https:\/\/services\.gradle\.org\/distributions\/gradle-[\d.]+-bin\.zip$/.test(url)) out.push(problem('wrapper-url', 'distributionUrl must be https://services.gradle.org/distributions/gradle-<version>-bin.zip'));
  if (!/^distributionSha256Sum=[0-9a-f]{64}$/m.test(props)) out.push(problem('wrapper-sha', 'distributionSha256Sum (64 hex) is missing: the Gradle download must be pinned'));
  if (jarBytes < LIMITS.wrapperJarMinBytes) out.push(problem('wrapper-jar', 'gradle/wrapper/gradle-wrapper.jar is missing or too small'));
  return out;
}

/** The manifest declares the launcher activity, no permission and a label from the strings. */
export function manifestProblems(xml) {
  const out = [];
  if (/<uses-permission/.test(xml)) out.push(problem('manifest-permission', 'the starter declares no permission; add one only with the feature that needs it'));
  if (!/android\.intent\.action\.MAIN/.test(xml) || !/android\.intent\.category\.LAUNCHER/.test(xml)) out.push(problem('manifest-launcher', 'no launcher activity'));
  if (!/android:label="@string\/app_name"/.test(xml)) out.push(problem('manifest-label', 'the label must be @string/app_name'));
  if (/android:debuggable/.test(xml)) out.push(problem('manifest-debuggable', 'never set android:debuggable by hand'));
  return out;
}

/** No signing material in the project (the release key lives only in a GitHub environment). */
export function secretProblems(paths, gradleTexts) {
  const out = paths.filter((p) => /\.(jks|keystore|p12|pfx)$|(^|\/)keystore\.properties$/.test(p)).map((p) => problem('secret-file', `${p}: signing material must not be in the repository`));
  for (const [p, t] of Object.entries(gradleTexts)) if (/storePassword|keyPassword/.test(t)) out.push(problem('secret-gradle', `${p}: a password in a Gradle file; read the key from the environment of the release job`));
  return out;
}

/** Reads a project directory and returns every problem found. */
export function checkDir(dir = '.') {
  const read = (p) => (existsSync(join(dir, p)) ? readFileSync(join(dir, p), 'utf8') : '');
  const all = walk(dir).filter((p) => !/\/(\.gradle|build)\//.test(`/${relative(dir, p)}`)).map((p) => relative(dir, p).split('\\').join('/'));
  const kt = all.filter((p) => p.endsWith('.kt')).map((p) => ({ path: p, text: read(p) }));
  const byLocale = {};
  for (const l of LIMITS.locales) { const x = read(`app/src/main/res/${l}/strings.xml`); if (x) byLocale[l] = stringNames(x); }
  const gradle = Object.fromEntries(all.filter((p) => p.endsWith('.gradle.kts')).map((p) => [p, read(p)]));
  const jar = join(dir, 'gradle/wrapper/gradle-wrapper.jar');
  return [
    ...coreProblems(kt), ...stringsProblems(byLocale), ...manifestProblems(read('app/src/main/AndroidManifest.xml')),
    ...wrapperProblems(read('gradle/wrapper/gradle-wrapper.properties'), existsSync(jar) ? statSync(jar).size : 0), ...secretProblems(all, gradle),
  ];
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const problems = checkDir(process.argv[2] ?? '.');
  for (const p of problems) console.error(`${p.code}: ${p.message}`);
  console.log(problems.length === 0 ? 'android starter: ok' : `android starter: ${problems.length} problem(s)`);
  process.exit(problems.length === 0 ? 0 : 1);
}
