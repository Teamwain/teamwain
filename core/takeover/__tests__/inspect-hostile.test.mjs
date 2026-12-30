// T94b (#903), review round 1: text of a stranger cannot stall the inspection, a Firebase client key is not a leaked secret, folders of tools do not use up the limit, a lane is not always a deployment.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { LANGUAGES, missingKeys, resetMissing } from '#core/i18n/index.mjs';
import { listFiles, planAdoption } from '#core/template/adopt.mjs';
import { inspectFolder } from '../disk.mjs';
import { inspectProject } from '../inspect.mjs';
import { reportLines } from '../report.mjs';
import { purposesOf, triggersOf } from '../workflows.mjs';
import { workspaceMatcher, workspacePatterns } from '../workspaces.mjs';

const dirs = [];
process.on('exit', () => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const fresh = (files) => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), 't94b-h-')));
  dirs.push(d);
  for (const [rel, data] of Object.entries(files)) {
    mkdirSync(dirname(join(d, rel)), { recursive: true });
    writeFileSync(join(d, rel), typeof data === 'string' ? data : JSON.stringify(data));
  }
  return d;
};
/** The pure inspection over texts in memory. */
const inspect = (texts) => inspectProject({ files: Object.keys(texts), complete: true, read: (p) => texts[p], size: (p) => texts[p]?.length });

/** Far above what the inputs need (milliseconds) and far below what they took before (13 s and more). */
const LIMIT_MS = 3000;
const quick = (name, fn) => test(name, () => {
  const start = performance.now();
  fn();
  const ms = performance.now() - start;
  assert.ok(ms < LIMIT_MS, `${Math.round(ms)} ms`);
});

describe('text of a stranger cannot stall the inspection', () => {
  quick('spaces and a quote in pnpm-workspace.yaml', () => {
    inspect({ 'package.json': '{"name":"a"}', 'pnpm-workspace.yaml': `packages:\n  -${' '.repeat(6000)}"\n` });
  });
  quick('a long line of one word in a workflow', () => {
    for (const word of ['vercel ', 'gradlew ', 'xcodebuild ', 'eas build ', 'fastlane ', 'firebase-tools-']) purposesOf(`on: push\nx: ${word.repeat(420000 / word.length)}\n`);
  });
  quick('empty lines in pubspec.yaml', () => {
    inspect({ 'pubspec.yaml': `name: a\n${'\n'.repeat(100000)}x: 1\n` });
  });
  quick('a word made of thousands of token starts is named as not scanned', () => {
    const r = inspect({ 'a.txt': '-eyJabcdefgh'.repeat(400000), 'tokens.txt': 'eyJabcdefgh.x\n'.repeat(1000) });
    assert.deepEqual(r.secrets.unscanned, ['a.txt'], 'many separate tokens are scanned');
  });
  quick('comments, an open list of triggers, stars against a long path', () => {
    triggersOf(`on: [\n${'a,\n'.repeat(400000)}`);
    purposesOf(`x${' #'.repeat(200000)}\u2028y`);
    const match = workspaceMatcher(workspacePatterns({ workspaces: Array(200).fill('**/a*a*a*b') }));
    assert.equal(match(Array(16).fill('a'.repeat(250)).join('/')), false);
  });
});

describe('workspace patterns', () => {
  const list = (yaml) => workspacePatterns(undefined, yaml);
  test('a block list with quotes and comments, a list on one line, the end of the list', () => {
    assert.deepEqual(list('packages:\n  - "apps/*" # x\n  # c\n\n- \'libs/**\'\n  - tools\n  - "open\ncatalog:\n  - no\n'), ['apps/*', 'libs/**', 'tools']);
    assert.deepEqual(list('packages: [apps/*, "libs/a"] # c\n  - no\n'), ['apps/*', 'libs/a']);
    assert.deepEqual(list(`packages:\n  - ${'a'.repeat(101)}\n  - "*a*a*a*a*a"\n`), []);
  });
  test('stars, exclusions', () => {
    const match = workspaceMatcher(['./packages/*', 'libs/**', '**/plugin-?', 'a*c/', '!packages/old']);
    for (const yes of ['packages/a', 'libs/a', 'libs/a/b', 'plugin-1', 'x/y/plugin-2', 'abcbc', 'ac']) assert.equal(match(yes), true, yes);
    for (const no of ['packages', 'packages/a/b', 'packages/old', 'libs', 'x/plugin-12', 'abcb']) assert.equal(match(no), false, no);
  });
  test('members listed on one line of pnpm-workspace.yaml belong to the workspace', () => {
    const r = inspect({ 'package.json': '{"name":"r"}', 'pnpm-workspace.yaml': 'packages: [shop, api]\n', 'shop/package.json': '{"name":"s"}', 'api/package.json': '{"name":"a"}', 'other/package.json': '{"name":"o"}' });
    assert.deepEqual(r.parts.map((p) => [p.path, p.workspaceRoot]), [['.', null], ['api', '.'], ['other', null], ['shop', '.']]);
  });
});

/** Assembled at run time: the source of the test holds no key. */
const googleKey = (seed) => ['AI', 'za', `Sy${seed}`.padEnd(35, 'Qw7Er2Ty9Ui4Op1As8Df3Gh6Jk5Lz0Xc')].join('');
const KEY = googleKey('A1');
const OTHER = googleKey('B2');
const STRIPE = ['sk', 'live', 'q7Rz2Lm9Xc4Vb8Nd1Kf6'].join('_');
const places = (r, code) => r.blockers.find((b) => b.code === code);

describe('the key of a Firebase app', () => {
  const config = (key) => `const firebaseConfig = {\n  apiKey: "${key}",\n  authDomain: "a.firebaseapp.com",\n  projectId: "a",\n};\n`;

  test('in the files of Firebase and in the web config it is only something to keep in mind', () => {
    const r = inspect({ 'android/app/google-services.json': `{"current_key": "${KEY}"}`, 'ios/GoogleService-Info.plist': `<string>${KEY}</string>`, 'lib/firebase_options.dart': `\napiKey: '${KEY}',`, 'src/fb.js': config(KEY), 'dist/a.js': `a();x({projectId:"a",messagingSenderId:"1",apiKey:"${KEY}"})` });
    assert.equal(places(r, 'secrets'), undefined);
    assert.deepEqual(places(r, 'firebaseKey'), { code: 'firebaseKey', level: 'attention', items: ['android/app/google-services.json:1', 'ios/GoogleService-Info.plist:1', 'lib/firebase_options.dart:2', 'src/fb.js:2', 'dist/a.js:1'] });
    assert.ok(r.secrets.findings.every((f) => f.firebaseClient === true));
    assert.ok(!JSON.stringify(r).includes(KEY.slice(0, 4)));
  });

  test('another secret in the same file is still a stop', () => {
    const r = inspect({ 'google-services.json': `"${KEY}"\n"${STRIPE}"\n`, 'fb.js': `${config(KEY)}const pay = "${STRIPE}";\n` });
    assert.deepEqual(places(r, 'secrets'), { code: 'secrets', level: 'stop', items: ['google-services.json:2', 'fb.js:6'] });
    assert.deepEqual(places(r, 'firebaseKey').items, ['google-services.json:1', 'fb.js:2']);
  });

  test('the same kind of key anywhere else is a stop, also next to the config', () => {
    const r = inspect({
      'maps.js': `const k = "${KEY}";\n`,
      'maps2.js': `load({ apiKey: "${KEY}", projectId: "a" });\n`,
      'both.js': `${config(KEY)}const maps = "${OTHER}";\n`,
      'line.js': `x({authDomain:"a",apiKey:"${KEY}"});maps("${OTHER}")\n`,
      'after.js': `x({ authDomain: "a" }); y({ apiKey: "${KEY}" });\n`,
      'field.js': `x({ authDomain: "a", geminiKey: "${KEY}" });\n`,
      'my-google-services.json': `"${KEY}"`,
    });
    assert.deepEqual(places(r, 'secrets').items, ['maps.js:1', 'maps2.js:1', 'both.js:6', 'line.js:1', 'line.js:1', 'after.js:1', 'field.js:1', 'my-google-services.json:1']);
    assert.deepEqual(places(r, 'firebaseKey').items, ['both.js:2']);
  });

  test('the advice never says to replace it, in every language', () => {
    resetMissing();
    const r = inspect({ 'google-services.json': KEY });
    const says = { cs: /Neměňte ho/, en: /Do not replace it/, de: /Ersetzen Sie ihn nicht/ };
    for (const l of LANGUAGES) assert.match(reportLines(r, l).join('\n'), says[l]);
    assert.deepEqual(missingKeys(), []);
  });
});

describe('folders of tools', () => {
  const files = { 'package.json': { name: 'a', scripts: { build: 'b' } }, 'src/a.js': '', '.venv/lib/a.py': '', '.venv/lib/b.py': '', '.venv/lib/c.py': '', '.next/x/y.js': '', 'app/.dart_tool/z': '', 'ios/Pods/P/package.json': { name: 'p' }, '.gradle/g': '', 'docs/venv': 'a file, not a folder' };

  test('they do not use up the limit and the report names them', () => {
    const r = inspectFolder(fresh(files), { limits: { maxFiles: 3, maxDepth: 9 } });
    assert.equal(r.complete, true);
    assert.equal(r.fileCount, 3);
    assert.deepEqual(r.skippedFolders, ['.gradle', '.next', '.venv', 'app/.dart_tool', 'ios/Pods']);
    for (const l of LANGUAGES) assert.match(reportLines(r, l).join('\n'), /\.gradle, \.next, \.venv, app\/\.dart_tool, ios\/Pods/);
  });

  test('the installation from the template still lists them and answers the same', () => {
    const d = fresh(files);
    assert.equal(listFiles(d).length, Object.keys(files).length);
    const plan = planAdoption(d);
    assert.equal(plan.fileCount, Object.keys(files).length);
    assert.deepEqual([plan.stack, plan.commands.build, plan.missing], ['node', 'npm run build', ['check', 'tests']]);
  });

  test('the Flutter section is found as before', () => {
    for (const [text, stack] of [['name: a\n\n\nflutter:\n', 'flutter'], ['a:\r\n  flutter :\r\n', 'flutter'], ['\u00a0\tflutter:', 'flutter'], ['x flutter:\n', 'unknown'], ['# flutter:\n', 'unknown']]) {
      assert.equal(planAdoption(fresh({ 'pubspec.yaml': text })).stack, stack, JSON.stringify(text));
    }
  });
});

describe('what a workflow does', () => {
  const purposes = (...commands) => purposesOf(`on: push\njobs:\n  a:\n    steps:\n${commands.map((c) => `      - run: ${c}\n`).join('')}`);
  test('a lane counts by its name, an unusual one is a question', () => {
    for (const c of ['fastlane test', 'bundle exec fastlane ios tests', 'fastlane run scan', 'fastlane android lint', '"fastlane test"']) assert.deepEqual(purposes(c), ['tests'], c);
    for (const c of ['fastlane beta', 'fastlane ios release', 'fastlane --env prod deploy', 'fastlane supply track:beta', 'fastlane deliver; echo', 'cd a && bin/fastlane pilot', 'fastlane \\\n          android beta']) assert.deepEqual(purposes(c), ['deploy'], c);
    for (const c of ['fastlane nightly', 'fastlane ios build', 'fastlane ${{ inputs.lane }}', 'gem install fastlane bundler', 'cd fastlane && ls']) assert.deepEqual(purposes(c), ['unknown'], c);
    assert.deepEqual(purposes('fastlane test', 'fastlane nightly'), ['tests', 'unknown']);
    assert.deepEqual(purposes('fastlane install_plugins', 'fastlane beta'), ['deploy']);
    assert.deepEqual(purposesOf('on: push\nname: Install fastlane tools\njobs:\n  a:\n    steps:\n      - name: Run fastlane beta\n        run: npm test\n'), ['tests'], 'a name is prose');
  });
  test('eas build only builds; submitting and updating ship', () => {
    assert.deepEqual(purposes('eas build --platform all'), ['unknown']);
    for (const c of ['eas build -p ios --auto-submit', 'eas submit -p ios', 'eas update --auto']) assert.deepEqual(purposes(c), ['deploy'], c);
  });
  test('words on one line still count together', () => {
    assert.deepEqual(purposes('npx vercel pull && vercel --prod'), ['deploy']);
    assert.deepEqual(purposes('./gradlew :app:testDebug', 'xcodebuild -scheme A test'), ['tests']);
    assert.deepEqual(purposes('vercel build', 'echo --prod'), ['unknown']);
  });
});
