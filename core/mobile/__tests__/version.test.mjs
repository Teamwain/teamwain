// T95c1: the next version and build number from Flutter, Expo, Gradle and Xcode files.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { bumpVersion, nextTag, nextVersion, questionText } from '../index.mjs';

const BOTH = ['android', 'ios'];
const file = (path, text) => ({ path, text });
const next = (files, o = {}) => nextVersion({ files, platforms: BOTH, ...o });
const numbers = (from, build) => ({ version: { from, to: bumpVersion(from) }, build: { from: build, to: build + 1 } });
const pubspec = (v) => file('pubspec.yaml', `name: app\n${v}\ndependencies:\n  x:\n    version: 9.9.9+9\n`);
const expo = (o) => file('app.json', JSON.stringify({ expo: { version: '1.4.2', ios: { buildNumber: '57' }, android: { versionCode: 61 }, ...o } }));
const gradle = (code, name = '"1.4.2"') => file('app/build.gradle.kts', `android {\n  defaultConfig {\n    // versionCode = 999\n    versionCode = ${code}\n    versionName = ${name}\n    versionNameSuffix = "-x"\n  }\n}\n`);
const config = (settings, name) => `X = {\n isa = XCBuildConfiguration;\n buildSettings = {\n${settings}\n };\n name = ${name};\n};\n`;
const xcode = (build, version = '1.4.2') => file('App.xcodeproj/project.pbxproj',
  config(`CURRENT_PROJECT_VERSION = ${build};\nMARKETING_VERSION = ${version};`, 'Release') + config(`CURRENT_PROJECT_VERSION = ${build};\nMARKETING_VERSION = ${version};`, 'Debug')
  + config('CURRENT_PROJECT_VERSION = 1;\nMARKETING_VERSION = 1.0;\nTEST_HOST = "$(BUILT_PRODUCTS_DIR)/App.app/App";', 'Release'));
const questions = (r) => [r.platforms.android?.question, r.platforms.ios?.question];

test('Flutter: one line for both platforms, the build number is the highest known + 1 for each platform', () => {
  assert.deepEqual(next([pubspec('version: 1.4.2+57 # note')]), { ok: true, platforms: { android: numbers('1.4.2', 57), ios: numbers('1.4.2', 57) } });
  const r = next([pubspec("version: '1.4.2+57'")], { known: { android: [60, 58], ios: [12] } });
  assert.deepEqual([r.platforms.android.build.to, r.platforms.ios.build.to], [61, 58]);
});

test('Flutter: missing and senseless values are questions', () => {
  assert.deepEqual(questions(next([pubspec('# version: 1.4.2+57')])), ['noVersion', 'noVersion']);
  assert.deepEqual(questions(next([pubspec('version: 1.4.2')])), ['noBuild', 'noBuild']);
  assert.deepEqual(questions(next([pubspec('version: 1.4.2')], { known: { ios: [4] } })), ['noBuild', undefined]);
  for (const v of ['1.4.2+', '1.4.2+x', '1.4.2+5.7', '1.4.2+-1', '1.4.2+2100000001', '1.4.2+2100000000']) assert.deepEqual(questions(next([pubspec(`version: ${v}`)])), ['badBuild', 'badBuild'], v);
  for (const v of ['1.4.2-beta+57', '1+57', '01.4.2+57', 'abc+57']) assert.deepEqual(questions(next([pubspec(`version: ${v}`)])), ['badVersion', 'badVersion'], v);
  assert.deepEqual(questions(next([pubspec('version: 1.4.2+57\nversion: 1.5.0+58')])), ['ambiguous', 'ambiguous']);
});

test('Flutter: native files that take the numbers from pubspec are silent, test targets do not count, an own number does', () => {
  const ios = file('ios/Runner.xcodeproj/project.pbxproj', config('CURRENT_PROJECT_VERSION = "$(FLUTTER_BUILD_NUMBER)";', 'Release') + config('CURRENT_PROJECT_VERSION = 1;\nMARKETING_VERSION = 1.0;\nPRODUCT_BUNDLE_IDENTIFIER = app.x.RunnerTests;', 'Release'));
  const r = next([pubspec('version: 1.4.2+57'), gradle('flutter.versionCode', 'flutter.versionName'), ios]);
  assert.deepEqual(r.platforms, { android: numbers('1.4.2', 57), ios: numbers('1.4.2', 57) });
  assert.deepEqual(questions(next([pubspec('version: 1.4.2+57'), gradle(80, '"2.0.0"')])), ['ambiguous', undefined]);
});

test('Expo: a number for each platform; missing or senseless = a question for that platform only', () => {
  assert.deepEqual(next([expo({})]).platforms, { android: numbers('1.4.2', 61), ios: numbers('1.4.2', 57) });
  assert.deepEqual(questions(next([expo({ ios: {} })])), [undefined, 'noBuild']);
  assert.deepEqual(questions(next([expo({ ios: { buildNumber: '1.2.3' } })])), [undefined, 'badBuild']);
  assert.deepEqual(questions(next([expo({ version: undefined })])), ['noVersion', 'noVersion']);
  for (const bad of ['{', '[]', 'null']) assert.deepEqual(questions(next([file('app.json', bad)])), ['unreadable', 'unreadable']);
});

test('Expo: numbers held by the service (eas.json) make the ones in app.json worthless', () => {
  const eas = (cli) => file('eas.json', JSON.stringify({ cli }));
  assert.deepEqual(questions(next([expo({}), eas({ appVersionSource: 'remote' })])), ['remoteBuild', 'remoteBuild']);
  assert.deepEqual(questions(next([expo({}), eas(undefined)])), ['remoteBuild', 'remoteBuild']);
  assert.equal(next([expo({}), eas({ appVersionSource: 'remote' })], { known: { android: [5], ios: [6] } }).platforms.android.build.to, 6);
  assert.equal(next([expo({}), eas({ appVersionSource: 'local' })]).ok, true);
});

test('Gradle: Kotlin and Groovy, comments ignored; missing, computed and different values are questions', () => {
  const android = (f) => nextVersion({ files: [f], platforms: ['android'] }).platforms.android;
  assert.deepEqual(android(gradle(57)), numbers('1.4.2', 57));
  assert.deepEqual(android(file('app/build.gradle', "defaultConfig {\n  versionCode 57 /* x */\n  versionName '1.4.2' // see https://x\n}")), numbers('1.4.2', 57));
  assert.equal(android(file('build.gradle', 'versionName "1.4.2"')).question, 'noBuild');
  assert.equal(android(file('build.gradle', 'versionCode 57')).question, 'noVersion');
  assert.equal(android(gradle('getCode()')).question, 'badBuild');
  assert.equal(android(gradle(57, 'libs.versions.app.get()')).question, 'badVersion');
  assert.equal(android(file('build.gradle', 'a {\n versionCode 57\n versionName "1.4.2"\n}\nb {\n versionCode 58\n}')).question, 'ambiguous');
  for (const line of ['android.defaultConfig.versionCode = 80', 'android.defaultConfig.versionCode 80', 'android.productFlavors.getByName("a").versionCode = 80']) {
    assert.equal(android(file('build.gradle', `defaultConfig {\n versionCode 57\n versionName "1.4.2"\n}\n${line}`)).question, 'ambiguous', line);
  }
  assert.equal(android(file('build.gradle', 'versionCode 57; android.defaultConfig.versionCode = 80\nversionName "1.4.2"')).question, 'ambiguous');
});

test('Gradle: a line that only reads a number from elsewhere does not set it', () => {
  const lines = ["def flutterVersionCode = localProperties.getProperty('flutter.versionCode')", 'if (other.versionCode == 80) { }', 'versionCode = flutter.versionCode'];
  for (const line of lines) assert.deepEqual(next([pubspec('version: 1.4.2+57'), file('build.gradle', line)]).platforms.android, numbers('1.4.2', 57), line);
});

test('Xcode: the app target counts, the test target does not; missing and senseless values are questions', () => {
  const ios = (f) => nextVersion({ files: [f], platforms: ['ios'] }).platforms.ios;
  assert.deepEqual(ios(xcode(57)), numbers('1.4.2', 57));
  assert.equal(ios(xcode('"$(MY_NUMBER)"')).question, 'badBuild');
  assert.equal(ios(xcode(57, '"$(MY_VERSION)"')).question, 'badVersion');
  assert.equal(ios(file('project.pbxproj', config('MARKETING_VERSION = 1.4.2;', 'Release'))).question, 'noBuild');
  assert.equal(ios(file('project.pbxproj', '')).question, 'noVersion');
  assert.equal(ios(file('project.pbxproj', config('CURRENT_PROJECT_VERSION = 1;', 'Debug') + config('CURRENT_PROJECT_VERSION = 2;', 'Release'))).question, 'ambiguous');
  const perSdk = (build) => ios(file('project.pbxproj', config(`"CURRENT_PROJECT_VERSION[sdk=iphoneos*]" = ${build};\nCURRENT_PROJECT_VERSION = 5;\nMARKETING_VERSION = 1.4.2;`, 'Release')));
  assert.equal(perSdk(90).question, 'ambiguous');
  assert.deepEqual(perSdk(5), numbers('1.4.2', 5));
});

test('a native project: Android and iPhone keep their own numbers', () => {
  assert.deepEqual(next([gradle(61), xcode(57, '2.0')]).platforms, { android: numbers('1.4.2', 61), ios: numbers('2.0', 57) });
});

test('the starter apps of this repository can be read', () => {
  const read = (p) => file(p, readFileSync(join(import.meta.dirname, '../../../templates/starter-app', p), 'utf8'));
  assert.equal(next([read('flutter/pubspec.yaml')]).platforms.ios.build.to, 2);
  assert.equal(next([read('android/app/build.gradle.kts')], { platforms: ['android'] }).platforms.android.build.to, 2);
  assert.deepEqual(questions(next([read('expo/app.json')])), ['noBuild', 'noBuild']);
});

test('used numbers that make no sense are asked about; wrong calls throw; every question has a text', () => {
  for (const known of [null, ['57'], [-1], 57]) assert.equal(next([pubspec('version: 1.4.2+57')], { known: { android: known } }).platforms.android.question, 'badKnown');
  assert.throws(() => next([file('package.json', '{}')]), /not supported/);
  assert.throws(() => next([], { platforms: [] }), /platforms/);
  assert.deepEqual(['patch', 'minor', 'major'].map((b) => bumpVersion('1.4', b)), ['1.4.1', '1.5.0', '2.0.0']);
  assert.throws(() => bumpVersion('1.4.2', 'big'));
  const codes = ['noVersion', 'noBuild', 'badVersion', 'badBuild', 'ambiguous', 'unreadable', 'badKnown', 'remoteBuild'];
  for (const l of ['cs', 'en', 'de']) for (const c of codes) assert.match(questionText('ios', c, l), /^iPhone: .*\?/);
});

test('nextTag: the highest attempt of this version + 1, an existing tag never comes back', () => {
  const tag = (tags, o = {}) => nextTag({ version: '1.4.3', tags, ...o });
  assert.equal(tag([]), 'v1.4.3-rc1');
  assert.equal(tag(['v1.4.3-rc2', 'v1.4.3-rc10', 'v1.4.3-rc9', 'v1.4.2-rc40', 'v1.4.30-rc50', 'v1.4.3', 'v1.4.3-rc11-old', 'xv1.4.3-rc60']), 'v1.4.3-rc11');
  assert.equal(tag(['refs/tags/v1.4.3-rc1']), 'v1.4.3-rc2');
  let tags = [];
  for (let i = 0; i < 12; i += 1) { const t = tag(tags); assert.ok(!tags.includes(t)); tags = [t, ...tags]; }
  assert.equal(tag(['app/1.4.3/try-4-x', 'v1.4.3-rc9'], { pattern: 'app/{version}/try-{n}-x' }), 'app/1.4.3/try-5-x');
});

test('nextTag: a missing list, a bad pattern, version or number throws instead of guessing', () => {
  const call = (o) => () => nextTag({ version: '1.4.3', tags: [], ...o });
  for (const tags of [undefined, null, 'v1.4.3-rc1', [1]]) assert.throws(call({ tags }), /list of existing tags/);
  for (const pattern of ['v{version}', 'rc{n}', 'v{version}{n}', 'v{version}-{n}-{n}', 'v {version}-{n}', null]) assert.throws(call({ pattern }), /pattern/, String(pattern));
  for (const version of [undefined, '1.4.3-beta', 'x']) assert.throws(call({ version }), /version/);
  assert.throws(call({ tags: [`v1.4.3-rc${Number.MAX_SAFE_INTEGER}`] }), RangeError);
});
