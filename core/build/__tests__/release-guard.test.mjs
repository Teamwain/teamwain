// T95c3 (#927): scripts/release-guard.mjs of the Flutter starter: files of a release, the next build number, counted tests. The store tools are small fakes that answer like codemagic-cli-tools 0.73.3.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';

const GUARD = fileURLToPath(new URL('../../../templates/starter-app/flutter/scripts/release-guard.mjs', import.meta.url));
const { MAX_BUILD, countReport, fileProblems, nextBuild, testProblems } = await import(pathToFileURL(GUARD).href);

const PKG = 'com.example.app';
const ENV = { ANDROID_PACKAGE: PKG, IOS_BUNDLE_ID: PKG, APP_STORE_APPLE_ID: '1234567890' };
const options = (o = {}) => ['android', 'ios'].map((p) => `  static const FirebaseOptions ${p} = FirebaseOptions(\n    appId: '${o.app ?? `1:1:${p}:a`}',\n    projectId: '${o.project ?? 'demo'}',\n    iosBundleId: '${PKG}',\n  );\n`).join('');
const plist = (o = {}) => Object.entries({ PROJECT_ID: 'demo', GOOGLE_APP_ID: '1:1:ios:a', BUNDLE_ID: PKG, ...o }).map(([k, v]) => `<key>${k}</key>\n<string>${v}</string>`).join('\n');
const google = (pkg = PKG) => JSON.stringify({ project_info: { project_id: 'demo' }, client: [{ client_info: { mobilesdk_app_id: '1:1:android:a', android_client_info: { package_name: pkg } } }] });
const FILES = {
  'pubspec.yaml': 'name: demo\n', 'pubspec.lock': 'packages:\n',
  'android/app/build.gradle.kts': `applicationId = "${PKG}"\nstoreFile = file(System.getenv("CM_KEYSTORE_PATH"))\n`,
  'ios/Runner.xcodeproj/project.pbxproj': `PRODUCT_BUNDLE_IDENTIFIER = ${PKG};\n`,
};
const FIREBASE = { 'pubspec.yaml': 'name: demo\ndependencies:\n  firebase_core: 4.0.0\n', 'lib/firebase_options.dart': options(), 'android/app/google-services.json': google(), 'ios/Runner/GoogleService-Info.plist': plist() };

/** A folder with `files` (a value of `null` leaves the file out); removed after the test. */
function project(t, files) {
  const dir = mkdtempSync(join(tmpdir(), 'tw-guard-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const [rel, text] of Object.entries(files)) if (text !== null) { mkdirSync(dirname(join(dir, rel)), { recursive: true }); writeFileSync(join(dir, rel), text, { mode: 0o755 }); }
  return dir;
}
const run = (cwd, args, env = {}, script = GUARD) => spawnSync(process.execPath, [script, ...args], { cwd, env: { PATH: process.env.PATH, ...env }, encoding: 'utf8' });

describe('files', () => {
  test('a complete project passes on both platforms, with and without Firebase', (t) => {
    for (const files of [FILES, { ...FILES, ...FIREBASE }]) for (const p of ['android', 'ios']) assert.deepEqual(fileProblems(project(t, files), p, ENV), [], p);
  });

  test('a missing or empty file, a placeholder, a foreign package and a release without the key stop the build', (t) => {
    const cases = [
      ['android', { 'pubspec.lock': null }, {}, /pubspec\.lock is missing/],
      ['android', { 'pubspec.lock': ' \n' }, {}, /pubspec\.lock is missing or empty/],
      ['android', { 'android/app/build.gradle.kts': null }, {}, /build\.gradle\.kts is missing/],
      ['android', { 'android/app/build.gradle.kts': `applicationId = "${PKG}"\n// CM_KEYSTORE_PATH\n` }, {}, /does not read the signing key/],
      ['android', {}, { ANDROID_PACKAGE: 'com.example.other' }, /applicationId/],
      ['android', {}, { ANDROID_PACKAGE: 'SET-ANDROID-PACKAGE' }, /ANDROID_PACKAGE is not filled in/],
      ['ios', { 'ios/Runner.xcodeproj/project.pbxproj': null }, {}, /project\.pbxproj is missing/],
      ['ios', {}, { IOS_BUNDLE_ID: 'com.example.other' }, /bundle id/],
      ['ios', {}, { APP_STORE_APPLE_ID: '' }, /APP_STORE_APPLE_ID is not filled in/],
    ];
    for (const [p, files, env, re] of cases) assert.match(fileProblems(project(t, { ...FILES, ...files }), p, { ...ENV, ...env }).join('\n'), re);
  });

  test('a release signed with the debug key stops the build (Kotlin and Groovy); comments and the debug build type do not count', (t) => {
    const look = (gradle, file = 'android/app/build.gradle.kts') => fileProblems(project(t, { ...FILES, 'android/app/build.gradle.kts': null, [file]: `// "it's a comment\n${FILES['android/app/build.gradle.kts']}${gradle}` }), 'android', ENV).join();
    const own = 'buildTypes { release { signingConfig = signingConfigs.getByName("release") } }\n';
    const bad = [
      'buildTypes {\n  release {\n    // TODO\n    signingConfig = signingConfigs.getByName("debug")\n  }\n}', `${own}buildTypes { release { signingConfig = signingConfigs.getByName("debug") } }`,
      'buildTypes { getByName("release") { ndk { }\n signingConfig = signingConfigs["debug"] } }', 'buildTypes { release { signingConfig signingConfigs.debug } }', 'buildTypes { release { signingConfig = signingConfigs.debug } }', 'buildTypes.release.signingConfig = signingConfigs.debug',
    ];
    for (const g of bad) for (const f of ['android/app/build.gradle.kts', 'android/app/build.gradle']) assert.match(look(g, f), /signed with the debug key/, g);
    const fine = [
      own, `${own}// signingConfig = signingConfigs.getByName("debug")`, 'buildTypes { release { // signingConfigs.debug\n /* signingConfig = signingConfigs.getByName("debug")\n */ signingConfig = signingConfigs.getByName("release") } }',
      'buildTypes { debug { signingConfig = signingConfigs.debug }\n release { signingConfig = signingConfigs.release } }', 'buildTypes { release { signingConfig = signingConfigs.release }\n debug { signingConfig = signingConfigs.debug } }',
    ];
    for (const g of fine) assert.equal(look(g), '', g);
  });

  test('Firebase: another project, app or package, a missing native file and an unreadable one stop the build', (t) => {
    const cases = [
      ['android', { 'lib/firebase_options.dart': options({ project: 'other' }) }, /project differs/],
      ['ios', { 'lib/firebase_options.dart': options({ project: 'other' }) }, /project differs/],
      ['android', { 'lib/firebase_options.dart': options({ app: 'x' }) }, /app differs/],
      ['android', { 'android/app/google-services.json': google('com.example.other') }, /package is not the one/],
      ['ios', { 'ios/Runner/GoogleService-Info.plist': plist({ BUNDLE_ID: 'com.example.other' }) }, /package is not the one/],
      ['android', { 'android/app/google-services.json': null }, /missing or empty, but the app uses Firebase/],
      ['ios', { 'ios/Runner/GoogleService-Info.plist': '' }, /missing or empty/],
      ['android', { 'android/app/google-services.json': '{' }, /cannot be read/],
      ['ios', { 'lib/firebase_options.dart': 'class X {}' }, /no settings for ios/],
    ];
    for (const [p, files, re] of cases) assert.match(fileProblems(project(t, { ...FILES, ...FIREBASE, ...files }), p, ENV).join('\n'), re);
  });

  test('the compared values are never printed; a run through a symlink still checks', (t) => {
    const dir = project(t, { ...FILES, ...FIREBASE, 'lib/firebase_options.dart': options({ project: 'private-project-name', app: 'private-app-id' }) });
    symlinkSync(GUARD, join(dir, 'guard.mjs'));
    for (const script of [GUARD, join(dir, 'guard.mjs')]) {
      const r = run(dir, ['files', 'android'], ENV, script);
      assert.equal(r.status, 1);
      assert.match(r.stderr, /STOP: Firebase project differs/);
      assert.doesNotMatch(r.stdout + r.stderr, /private-|1:1:|demo/);
    }
  });
});

describe('build number', () => {
  const EMPTY = { android: { status: 1, stdout: '', stderr: `Version code info is missing from all tracks and uploaded builds for package "${PKG}"` }, ios: { status: 0, stdout: '', stderr: 'Did not find any builds for app 1234567890' } };

  test('the highest one + 1; a store without builds = 1', () => {
    for (const p of ['android', 'ios']) {
      assert.equal(nextBuild(p, { status: 0, stdout: '57\n', stderr: '' }), 58);
      assert.equal(nextBuild(p, EMPTY[p]), 1);
    }
  });

  test('a store that cannot be read is never "number 1"', () => {
    const answers = [
      { status: 1, stdout: '', stderr: 'The caller does not have permission' }, { status: 9, stdout: '', stderr: 'Traceback' }, { status: 'ENOENT', stdout: '', stderr: '' }, { status: 'ETIMEDOUT', stdout: '', stderr: '' },
      { status: 1, stdout: '57', stderr: 'late failure' }, { status: 0, stdout: '', stderr: '' }, { status: 0, stdout: '1.4.2', stderr: '' }, { status: 0, stdout: String(MAX_BUILD), stderr: '' },
    ];
    for (const p of ['android', 'ios']) for (const a of answers) assert.throws(() => nextBuild(p, a), JSON.stringify(a));
    assert.throws(() => nextBuild('ios', EMPTY.android), 'the words of one store do not count for the other');
    assert.throws(() => nextBuild('android', { ...EMPTY.android, status: 0 }), 'Android says "no build yet" with a failure');
    assert.throws(() => nextBuild('ios', { ...EMPTY.ios, status: 1 }), 'iPhone says "no build yet" with a success');
  });

  test('a package Google Play does not know is no "number 1": the message leads to the first build by hand', () => {
    const answer = { status: 1, stdout: '', stderr: `Unable to get the build number: Package not found: ${PKG}.` };
    assert.throws(() => nextBuild('android', answer), /android-first.*by hand/);
  });

  test('as a command: only the number on stdout; a failing or missing tool ends with 1 and no number', (t) => {
    const tool = (body) => project(t, { 'google-play': `#!/bin/sh\n${body}\n` });
    const ask = (dir) => run(dir, ['build-number', 'android'], { ...ENV, STORE_TOOLS_BIN: dir });
    const ok = ask(tool('[ "$*" = "get-latest-build-number --package-name com.example.app --include-uploaded-builds" ] || exit 7; echo log >&2; echo 41'));
    assert.deepEqual([ok.status, ok.stdout], [0, '42\n']);
    for (const dir of [tool('echo "403 forbidden" >&2; exit 1'), project(t, {})]) {
      const bad = ask(dir);
      assert.deepEqual([bad.status, bad.stdout], [1, '']);
      assert.match(bad.stderr, /STOP: the store could not be read/);
    }
  });
});

describe('tests', () => {
  const junit = (...cases) => `<testsuites><testsuite>${cases.join('')}</testsuite></testsuites>`;
  const OK = '<testcase name="a &gt; b"/>';
  const dart = (...tests) => [...tests.map((e, i) => ({ type: 'testDone', testID: i, result: 'success', skipped: false, hidden: false, ...e })), { type: 'done', success: true }].map((e) => JSON.stringify(e)).join('\n');

  test('counts both kinds of report; skipped and hidden tests did not run; a cut report is no report', () => {
    assert.deepEqual(countReport(junit(OK, '<testcase name="x > y"></testcase>', '<testcase><skipped/></testcase>', '<testcase><failure>f</failure></testcase>')), { ran: 3, failed: 1 });
    assert.deepEqual(countReport('<testsuite tests="0"/>'), { ran: 0, failed: 0 });
    assert.equal(countReport(`<testsuites><testsuite>${OK}`), null);
    assert.deepEqual(countReport(dart({}, { skipped: true }, { hidden: true })), { ran: 1, failed: 0 });
    assert.deepEqual(countReport(dart({}, { result: 'error' })), { ran: 2, failed: 1 });
    assert.deepEqual(countReport(dart({}).replace('"success":true', '"success":false')), { ran: 1, failed: 1 }, 'the run failed although no single test did');
    assert.equal(countReport(JSON.stringify({ type: 'testDone', result: 'success' })), null);
    assert.equal(countReport(''), null);
  });

  const attempt = (t, script, o = {}) => { const dir = project(t, { 'r.xml': junit(OK) }); return testProblems({ min: 1, minutes: 1, report: join(dir, 'r.xml'), command: ['sh', '-c', script, 'sh', join(dir, 'r.xml')], ...o }); };
  const write = (xml) => `printf '%s' '${xml}' > "$1"`;

  test('enough passed tests = fine; zero, too few, failed, an ended command and an old report are not', async (t) => {
    assert.deepEqual(await attempt(t, write(junit(OK))), []);
    assert.match((await attempt(t, write(junit()))).join(), /only 0 ran/);
    assert.match((await attempt(t, write(junit(OK)), { min: 2 })).join(), /only 1 ran, at least 2/);
    assert.match((await attempt(t, write(junit(OK, '<testcase><error/></testcase>')))).join(), /1 failed/);
    assert.match((await attempt(t, `${write(junit(OK))}; exit 3`)).join(), /ended with 3/);
    assert.match((await attempt(t, 'true')).join(), /no complete report/, 'the report that was there before does not count');
    assert.match((await attempt(t, 'true', { command: ['no-such-command-here'] })).join(), /could not start/);
  });

  test('its own time limit ends the whole command; a limit or a minimum that makes no sense is refused', async (t) => {
    const from = Date.now();
    assert.match((await attempt(t, `${write(junit(OK))}; sleep 30 & sleep 30`, { minutes: 0.01 })).join(), /did not finish in 0\.01 min/);
    assert.ok(Date.now() - from < 15_000);
    for (const o of [{ min: 0 }, { min: NaN }, { minutes: 0 }, { minutes: NaN }, { command: [] }, { report: undefined }]) assert.equal((await attempt(t, 'true', o)).length, 1, JSON.stringify(o));
  });

  test('the time limit ends the children of the command too', async (t) => {
    const dir = project(t, {});
    const beat = join(dir, 'beat');
    const beats = () => readFileSync(beat, 'utf8').length;
    // a child in the background writes for 10 s; the command itself waits
    const script = '(i=0; while [ $i -lt 100 ]; do printf x >> "$1"; i=$((i+1)); sleep 0.1; done) & sleep 30';
    assert.match((await testProblems({ min: 1, minutes: 0.02, report: join(dir, 'r.xml'), command: ['sh', '-c', script, 'sh', beat] })).join(), /did not finish/);
    await sleep(300);
    const before = beats();
    assert.ok(before > 0, 'the child did run');
    await sleep(1000);
    assert.equal(beats(), before, 'the child is still running');
  });

  test('as a command: zero tests end with 1, a wrong call too', (t) => {
    const dir = project(t, {});
    assert.equal(run(dir, ['tests', '--min', '1', '--minutes', '1', '--report', 'reports/r.xml', '--', 'sh', '-c', `echo '${junit(OK)}' > reports/r.xml`]).status, 0);
    assert.equal(run(dir, ['tests', '--min', '1', '--minutes', '1', '--report', 'reports/r.xml', '--', 'sh', '-c', `echo '${junit()}' > reports/r.xml`]).status, 1);
    for (const args of [[], ['files'], ['files', 'web'], ['nothing', 'ios']]) assert.equal(run(dir, args).status, 1);
  });
});
