// The checks of the release builds in codemagic.yaml. No dependency; it never prints a compared value, only the name of what differs.
//   node scripts/release-guard.mjs files <android|ios>          the files a release needs exist and belong to this app
//   node scripts/release-guard.mjs build-number <android|ios>   prints the highest build number in the store + 1 (1 for a new app)
//   node scripts/release-guard.mjs tests --min N --minutes M --report FILE -- <command>   runs the tests and counts them
// Exit 1 = the build must stop. A store that cannot be read is a stop too, never "zero builds so far".
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The highest number Google Play accepts; used for both stores. */
export const MAX_BUILD = 2_100_000_000;
const PLATFORMS = ['android', 'ios'];
const GRADLE = ['android/app/build.gradle.kts', 'android/app/build.gradle'];
const XCODE = 'ios/Runner.xcodeproj/project.pbxproj';
const NATIVE_FIREBASE = { android: 'android/app/google-services.json', ios: 'ios/Runner/GoogleService-Info.plist' };
const FIREBASE_OPTIONS = 'lib/firebase_options.dart';

const read = (root, rel) => { try { return statSync(join(root, rel)).isFile() ? readFileSync(join(root, rel), 'utf8') : null; } catch { return null; } };
const isSet = (v) => typeof v === 'string' && v !== '' && !v.startsWith('SET-');

/** The settings of one platform in the Dart file FlutterFire writes; `null` = the platform is not there. */
export function dartOptions(text, platform) {
  const block = text.replace(/^\s*\/\/.*$/gm, '').match(new RegExp(`FirebaseOptions\\s+${platform}\\s*=\\s*(?:const\\s+)?FirebaseOptions\\(([\\s\\S]*?)\\);`))?.[1];
  if (block === undefined) return null;
  const field = (name) => block.match(new RegExp(`\\b${name}:\\s*['"]([^'"]*)['"]`))?.[1];
  return { project: field('projectId'), app: field('appId'), ...(platform === 'ios' ? { package: field('iosBundleId') } : {}) };
}

/** The settings in the native Firebase file; `null` = unreadable or not for this app. */
export function nativeOptions(text, platform, appPackage) {
  if (platform === 'ios') {
    const field = (key) => text.match(new RegExp(`<key>${key}</key>\\s*<string>([^<]*)</string>`))?.[1];
    return { project: field('PROJECT_ID'), app: field('GOOGLE_APP_ID'), package: field('BUNDLE_ID') };
  }
  let json;
  try { json = JSON.parse(text); } catch { return null; }
  const info = (Array.isArray(json?.client) ? json.client : []).map((c) => c?.client_info).find((c) => c?.android_client_info?.package_name === appPackage);
  return { project: json?.project_info?.project_id, app: info?.mobilesdk_app_id, package: info?.android_client_info.package_name };
}

/** Firebase: the Dart settings and the native file must name the same project, app and package. */
function firebaseProblems(root, platform, appPackage) {
  const dart = read(root, FIREBASE_OPTIONS);
  const file = NATIVE_FIREBASE[platform];
  const uses = /^\s+(?:firebase_\w+|cloud_firestore|cloud_functions):/m.test(read(root, 'pubspec.yaml') ?? '');
  if (!uses && dart === null && !existsSync(join(root, file))) return [];
  const text = read(root, file);
  if (!text?.trim()) return [`${file} is missing or empty, but the app uses Firebase`];
  const native = nativeOptions(text, platform, appPackage);
  if (!native) return [`${file} cannot be read`];
  const out = [];
  if (native.package !== appPackage) out.push(`${file}: the package is not the one in codemagic.yaml`);
  if (dart === null) return out;
  const own = dartOptions(dart, platform);
  if (!own) return [...out, `${FIREBASE_OPTIONS} has no settings for ${platform}`];
  const labels = { project: 'project', app: 'app', ...(platform === 'ios' ? { package: 'package' } : {}) };
  for (const [key, label] of Object.entries(labels)) {
    if (!own[key] || !native[key] || own[key] !== native[key]) out.push(`Firebase ${label} differs between ${FIREBASE_OPTIONS} and ${file}`);
  }
  return out;
}

/** Gradle text without comments; a `//` inside a string stays. */
const stripComments = (text) => text.replace(/"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\/\*[\s\S]*?\*\/|\/\/.*$/gm, (m) => (m.startsWith('/') ? ' ' : m));
const DEBUG_KEY = /\bsigningConfigs\s*(?:\.\s*debug\b|(?:\.\s*(?:getByName|named)\s*\(|\[)\s*["']debug["'])/;

/** Does a `release` block (or `release.signingConfig = ...`) name the debug key? Kotlin and Groovy, comments already gone. The debug build type may. */
export function releaseUsesDebugKey(gradle) {
  for (const m of gradle.matchAll(/\brelease(?:["']\s*\))?\s*(?:\{|\.\s*signingConfig\b.*)/g)) {
    let end = m.index + m[0].length;
    if (m[0].endsWith('{')) for (let depth = 1; depth > 0 && end < gradle.length; end += 1) depth += { '{': 1, '}': -1 }[gradle[end]] ?? 0;
    if (DEBUG_KEY.test(gradle.slice(m.index, end))) return true;
  }
  return false;
}

/** What is wrong with the files of a release, in words; empty = build. */
export function fileProblems(root, platform, env) {
  const names = platform === 'android' ? ['ANDROID_PACKAGE'] : ['IOS_BUNDLE_ID', 'APP_STORE_APPLE_ID'];
  const out = names.filter((n) => !isSet(env[n])).map((n) => `${n} is not filled in: replace its SET-... in codemagic.yaml`);
  const appPackage = env[names[0]];
  const need = (rel) => { const text = read(root, rel); if (!text?.trim()) out.push(`${rel} is missing or empty`); return text ?? ''; };
  need('pubspec.yaml');
  need('pubspec.lock');
  if (platform === 'android') {
    const gradle = stripComments(need(GRADLE.find((f) => existsSync(join(root, f))) ?? GRADLE[0]));
    if (gradle && !gradle.includes('CM_KEYSTORE_PATH')) out.push('the Android build does not read the signing key (CM_KEYSTORE_PATH): see README, "Release builds"');
    if (releaseUsesDebugKey(gradle)) out.push('the release build is signed with the debug key, Google Play refuses it: replace the generated buildTypes block, see README, "Release builds"');
    const ids = [...gradle.matchAll(/\bapplicationId\b\s*=?\s*["']([^"']+)["']/g)].map((m) => m[1]);
    if (ids.length && !ids.includes(appPackage)) out.push('applicationId of the Android app is not ANDROID_PACKAGE from codemagic.yaml');
  } else {
    const ids = [...need(XCODE).matchAll(/\bPRODUCT_BUNDLE_IDENTIFIER\s*=\s*"?([^";]+)"?\s*;/g)].map((m) => m[1].trim());
    if (ids.length && !ids.includes(appPackage)) out.push('the bundle id of the iPhone app is not IOS_BUNDLE_ID from codemagic.yaml');
  }
  if (out.some((p) => p.startsWith(`${names[0]} `))) return out;
  return [...out, ...firebaseProblems(root, platform, appPackage)];
}

/** How to ask a store for its highest number, whatever the version, and how its tool says "no build yet" (codemagic-cli-tools 0.73.3, pinned in codemagic.yaml). */
export const STORES = {
  android: {
    args: (env) => ['google-play', 'get-latest-build-number', '--package-name', env.ANDROID_PACKAGE, '--include-uploaded-builds'],
    empty: (r) => r.status !== 0 && /Version code info is missing from all tracks and uploaded builds/.test(r.stderr),
    // before the first upload by hand Google Play does not know the package at all; a typo in the name looks the same, so this is never "number 1"
    unknown: (r) => r.status !== 0 && /package not found/i.test(r.stderr),
  },
  ios: {
    args: (env) => ['app-store-connect', 'get-latest-build-number', env.APP_STORE_APPLE_ID, '--platform', 'IOS', '--all-versions'],
    empty: (r) => r.status === 0 && r.stdout.trim() === '' && /Did not find any builds for app/.test(r.stderr),
  },
};

/** The next build number from the answer of the store tool. Throws when the answer is anything but a number or "no build yet". */
export function nextBuild(platform, answer) {
  if (STORES[platform].empty(answer)) return 1;
  if (STORES[platform].unknown?.(answer)) throw new Error('Google Play does not know this package. New app: run the workflow android-first and upload its .aab by hand once (README, "Release builds"). Otherwise check ANDROID_PACKAGE.');
  const text = answer.stdout.trim();
  if (answer.status !== 0) throw new Error(`the store could not be read (the tool ended with ${answer.status}). Nothing is built, a guessed number could collide.`);
  if (!/^\d+$/.test(text)) throw new Error('the store did not answer with a whole number. Nothing is built, a guessed number could collide.');
  const next = Number(text) + 1;
  if (next > MAX_BUILD) throw new Error(`the next build number is over ${MAX_BUILD}`);
  return next;
}

function askStore(platform, env) {
  const [tool, ...args] = STORES[platform].args(env);
  const r = spawnSync(env.STORE_TOOLS_BIN ? join(env.STORE_TOOLS_BIN, tool) : tool, args, { encoding: 'utf8', timeout: 300_000, env });
  if (r.stderr) process.stderr.write(r.stderr);
  return { status: r.status ?? (r.error?.code || r.signal || 'no result'), stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

/** Counts of a report: JUnit XML, or the JSON lines of `flutter test`. `null` = no complete report. A skipped test did not run. */
export function countReport(text) {
  if (/<testsuites?\b/.test(text)) {
    const xml = text.replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '').replace(/<!--[\s\S]*?-->/g, '');
    if (!/<\/testsuites?>\s*$|<testsuites?\b[^>]*\/>\s*$/.test(xml)) return null;
    const cases = [...xml.matchAll(/<testcase\b(?:"[^"]*"|'[^']*'|[^>"'])*?(?:\/>|>([\s\S]*?)<\/testcase>)/g)].map((m) => m[1] ?? '');
    return { ran: cases.filter((c) => !/<skipped\b/.test(c)).length, failed: (xml.match(/<(?:failure|error)\b/g) ?? []).length };
  }
  const events = text.split('\n').flatMap((line) => { try { const e = JSON.parse(line); return e && !Array.isArray(e) ? [e] : []; } catch { return []; } });
  const done = events.findLast((e) => e.type === 'done');
  if (!done) return null;
  const tests = events.filter((e) => e.type === 'testDone' && !e.hidden);
  const failed = events.filter((e) => e.type === 'testDone' && e.result !== 'success').length;
  return { ran: tests.filter((e) => !e.skipped).length, failed: Math.max(failed, done.success === true ? 0 : 1) };
}

/** Runs the command with a time limit of its own; the whole process group ends with it. */
function runLimited(command, minutes) {
  return new Promise((resolve) => {
    const child = spawn(command[0], command.slice(1), { stdio: 'inherit', detached: true });
    let late = false;
    const timer = setTimeout(() => { late = true; try { process.kill(-child.pid, 'SIGKILL'); } catch { /* it has just ended */ } }, minutes * 60_000);
    child.on('error', (e) => { clearTimeout(timer); resolve(`could not start: ${e.code}`); });
    child.on('exit', (code) => { clearTimeout(timer); resolve(late ? `did not finish in ${minutes} min` : code === 0 ? null : `ended with ${code ?? 'a signal'}`); });
  });
}

/** @returns {Promise<string[]>} what is wrong; empty = enough tests ran and none failed */
export async function testProblems({ min, minutes, report, command }) {
  if (!Number.isInteger(min) || min < 1) return ['--min must be a whole number, 1 or more'];
  if (!(minutes > 0 && minutes <= 1440)) return ['--minutes must be a positive number (at most 1440)'];
  if (!report || !command.length) return ['--report and a command after -- are needed'];
  mkdirSync(dirname(report), { recursive: true });
  rmSync(report, { force: true }); // a report of an earlier run must not count
  const ended = await runLimited(command, minutes);
  const counts = countReport(read(dirname(report), basename(report)) ?? '');
  const out = ended ? [`the tests ${ended}`] : [];
  if (!counts) return [...out, `no complete report in ${report}`];
  console.log(`tests: ${counts.ran} ran, ${counts.failed} failed`);
  if (counts.failed > 0) out.push(`${counts.failed} failed`);
  if (counts.ran < min) out.push(`only ${counts.ran} ran, at least ${min} must`);
  return out;
}

async function main([action, ...rest], env) {
  if (action === 'tests') {
    const cut = rest.indexOf('--');
    const options = cut < 0 ? rest : rest.slice(0, cut);
    const value = (name) => (options.includes(name) ? options[options.indexOf(name) + 1] : undefined);
    return testProblems({ min: Number(value('--min')), minutes: Number(value('--minutes')), report: value('--report'), command: cut < 0 ? [] : rest.slice(cut + 1) });
  }
  const [platform] = rest;
  if (!PLATFORMS.includes(platform) || !['files', 'build-number'].includes(action)) return ['usage: release-guard.mjs files|build-number <android|ios>, or tests --min N --minutes M --report FILE -- <command>'];
  if (action === 'files') return fileProblems('.', platform, env);
  try { console.log(String(nextBuild(platform, askStore(platform, env)))); return []; } catch (e) { return [e.message]; }
}

// Compared by real path: through a symlink the checks would otherwise be skipped in silence and the build would go on.
if (process.argv[1] && realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1])) {
  const problems = await main(process.argv.slice(2), process.env);
  for (const p of problems) console.error(`STOP: ${p}`);
  process.exit(problems.length ? 1 : 0);
}
