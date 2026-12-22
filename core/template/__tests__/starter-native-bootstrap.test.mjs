// T14m (#355): the bootstrap writes the starter of the profiles android-kotlin, ios-swift, expo, flutter (T16b, #376) and python-data (T17d, #435) into the NEW repository (never over a file that is there; a second run changes nothing).
// OFFLINE: the lockfile maker of the web starter is a function that must NOT be asked for a native profile (the Expo lockfile comes from the template).
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { stagedInit } from '#core/setup/ci.mjs';
import { STARTER_LOCK, STARTER_PACKAGE } from '../starter-web.mjs';
import { defaultTokens } from '#core/design/tokens.mjs';
import { NATIVE_STARTERS, STORE_FORM_SOURCE, STORE_FORM_TARGET, appColors, dartPackageName, escapeNative, planNativeStarterWrites, planStarter, starterDirOf, starterFilesFor } from '../starter-native.mjs';
import { starterLines } from '../advisor.mjs';

const BASE = { repo: 'acme/demo', ref: 'v1.2.3', sessions: 'claude-routines', packageJson: 'create', deploy: 'pages' };
const noLock = () => { throw new Error('the lockfile maker must not be asked for a native profile'); };
const dirs = [];
const fresh = () => { const d = mkdtempSync(join(tmpdir(), 't14m-')); dirs.push(d); return d; };
const read = (d, rel) => readFileSync(join(d, rel), 'utf8');
const run = (dir, profile, extra = {}) => stagedInit({ ...BASE, dir, lockfile: noLock, app: { profile }, ...extra });
const tpl = (profile, rel) => readFileSync(join(starterDirOf(profile), rel));
const HOSTILE = `O'Brien "Q" & <b> \\ \${x} \\(1) @home %d`;
process.on('exit', () => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

describe('native starters in the bootstrap', () => {
  test('(a1) android-kotlin: the Gradle project is in the repository root, the wrapper is executable and the jar is untouched', () => {
    const d = fresh();
    const r = run(d, 'android-kotlin', { appName: 'Nákupy' });
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.equal(r.starter.status, 'written');
    for (const rel of ['gradlew', 'settings.gradle.kts', 'build.gradle.kts', 'app/build.gradle.kts', 'app/src/main/AndroidManifest.xml', 'app/src/main/res/values/strings.xml']) assert.ok(existsSync(join(d, rel)), rel);
    assert.ok(statSync(join(d, 'gradlew')).mode & 0o100, 'gradlew keeps the executable bit');
    assert.ok(readFileSync(join(d, 'gradle/wrapper/gradle-wrapper.jar')).equals(tpl('android-kotlin', 'gradle/wrapper/gradle-wrapper.jar')), 'binary file byte for byte');
    assert.ok(readFileSync(join(d, 'gradlew')).equals(tpl('android-kotlin', 'gradlew')), 'script byte for byte');
    assert.match(read(d, 'app/src/main/res/values/strings.xml'), /<string name="app_name">Nákupy<\/string>/);
    assert.ok(!existsSync(join(d, '.github', 'workflows')), 'no workflow is written by the bootstrap');
    assert.ok(r.files.includes('gradlew') && r.files.includes('settings.gradle.kts'));
  });

  test('(a2) ios-swift: Package.swift and the SwiftUI files, the name in the title', () => {
    const d = fresh();
    const r = run(d, 'ios-swift', { appName: 'Nákupy' });
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.equal(r.starter.status, 'written');
    for (const rel of ['Package.swift', 'Sources/StarterCore/Items.swift', 'App/ContentView.swift']) assert.ok(existsSync(join(d, rel)), rel);
    assert.match(read(d, 'App/ContentView.swift'), /\.navigationTitle\("Nákupy"\)/);
  });

  test('(a3) expo: app.json carries the name and slug, package.json and the lockfile are the template ones (no network, no regeneration)', () => {
    const d = fresh();
    const r = run(d, 'expo', { appName: 'Moje Nákupy' });
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.equal(r.starter.status, 'written');
    const app = JSON.parse(read(d, 'app.json')).expo;
    assert.equal(app.name, 'Moje Nákupy');
    assert.equal(app.slug, 'moje-nakupy');
    assert.ok(readFileSync(join(d, STARTER_PACKAGE)).equals(tpl('expo', STARTER_PACKAGE)));
    assert.ok(readFileSync(join(d, STARTER_LOCK)).equals(tpl('expo', STARTER_LOCK)));
    assert.match(JSON.parse(read(d, STARTER_PACKAGE)).scripts.typecheck, /tsc/, 'the starter package.json replaced the placeholder one of init');
    assert.equal(r.files.filter((f) => f === STARTER_PACKAGE).length, 1);
    assert.match(read(d, 'README.en.md'), /^# Moje Nákupy/);
  });

  test('(a4) flutter: pubspec.yaml carries the package name made from the app name, the Dart file the escaped title, the lock file and the tests are the template ones (no network)', () => {
    const d = fresh();
    const r = run(d, 'flutter', { appName: 'Moje Nákupy' });
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.equal(r.starter.status, 'written');
    for (const rel of ['pubspec.yaml', 'pubspec.lock', 'lib/main.dart', 'lib/core/items.dart', 'lib/ui/config.dart', 'test/items_test.dart', 'README.cs.md', 'scripts/check-starter.mjs']) assert.ok(existsSync(join(d, rel)), rel);
    assert.match(read(d, 'pubspec.yaml'), /^name: moje_nakupy$/m);
    assert.match(read(d, 'lib/ui/config.dart'), /const String appTitle = 'Moje Nákupy';/);
    assert.match(read(d, 'test/items_test.dart'), /import 'package:moje_nakupy\/core\/items\.dart';/);
    assert.match(read(d, 'README.en.md'), /^# Moje Nákupy/);
    assert.ok(readFileSync(join(d, 'pubspec.lock')).equals(tpl('flutter', 'pubspec.lock')), 'the lock file is the template one byte for byte');
    assert.ok(readFileSync(join(d, 'scripts/check-starter.mjs')).equals(tpl('flutter', 'scripts/check-starter.mjs')));
    assert.ok(!existsSync(join(d, 'android')) && !existsSync(join(d, 'web')), 'the platform folders are generated by the workflows, never written here');
    assert.ok(!existsSync(join(d, '.github', 'workflows')), 'no workflow is written by the bootstrap');
    assert.equal(r.files.filter((f) => f === 'pubspec.yaml').length, 1);
  });

  test('(b0) flutter: a hostile app name gives a valid Dart package name and an escaped Dart string; the package name is derived, never typed text', () => {
    const files = starterFilesFor('flutter', { appName: HOSTILE });
    const dart = files.get('lib/ui/config.dart').data;
    const lit = dart.match(/const String appTitle = '((?:[^'\\]|\\.)*)';/)[1];
    assert.equal(lit.replace(/\\(.)/g, '$1'), HOSTILE);
    assert.ok(!/(^|[^\\])(\\\\)*\$/.test(lit), 'no unescaped $ (interpolation)');
    const pkg = files.get('pubspec.yaml').data.match(/^name: (.*)$/m)[1];
    assert.match(pkg, /^[a-z][a-z0-9_]*$/);
    assert.ok(files.get('test/ui_test.dart').data.includes(`package:${pkg}/ui/app.dart`));
    for (const [name, want] of [['My App', 'my_app'], ['123 go', 'app_123_go'], ['class', 'class_app'], ['', 'app'], ['---', 'app'], ['Žluťoučký kůň', 'zlutoucky_kun']]) assert.equal(dartPackageName(name), want, JSON.stringify(name));
    assert.ok(dartPackageName('a'.repeat(100)).length <= 40);
    assert.equal(escapeNative('config.dart', "a'b$c\\"), "a\\'b\\$c\\\\");
    // mutation guard: a raw replacement would end the Dart string (so the check above can fail)
    const naive = tpl('flutter', 'lib/ui/config.dart').toString().replaceAll('__APP_NAME__', HOSTILE);
    assert.ok(!/^const String appTitle = '((?:[^'\\]|\\.)*)';$/m.test(naive), 'the unescaped name breaks the literal');
    for (const [rel, f] of files) assert.ok(!/__APP_(NAME|PACKAGE)__/.test(typeof f.data === 'string' && rel !== 'scripts/check-starter.mjs' ? f.data : ''), rel);
  });

  test('(b) a hostile app name is escaped for the type of file it lands in', () => {
    const android = starterFilesFor('android-kotlin', { appName: HOSTILE });
    const xmlText = android.get('app/src/main/res/values/strings.xml').data;
    const inner = xmlText.match(/<string name="app_name">(.*)<\/string>/)[1];
    assert.ok(!/[<>]/.test(inner) && !/&(?!amp;|lt;|gt;)/.test(inner), 'XML special characters are entities');
    const resource = inner.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
    assert.ok(!/(^|[^\\])(\\\\)*'/.test(resource) && !/(^|[^\\])(\\\\)*"/.test(resource), 'aapt2: quotes are backslash-escaped');
    assert.equal(resource.replace(/\\(.)/g, '$1'), HOSTILE);
    assert.equal(escapeNative('values/strings.xml', '@x'), '\\@x');
    // Swift: the literal is closed only by its own quote and `\(` is not an interpolation
    const swift = starterFilesFor('ios-swift', { appName: HOSTILE }).get('App/ContentView.swift').data;
    const lit = swift.match(/\.navigationTitle\("((?:[^"\\]|\\.)*)"\)/)[1];
    assert.equal(lit.replace(/\\(.)/g, '$1'), HOSTILE);
    assert.ok(!/(^|[^\\])(\\\\)*\\\(/.test(lit), 'no interpolation');
    // Expo: app.json is valid JSON and holds the name as written; the slug is safe
    const expo = JSON.parse(starterFilesFor('expo', { appName: HOSTILE }).get('app.json').data).expo;
    assert.equal(expo.name, HOSTILE);
    assert.match(expo.slug, /^[a-z0-9][a-z0-9-]*$/);
    // Kotlin / JSON / markdown / unknown type
    assert.equal(escapeNative('A.kt', 'a"$b\\'), 'a\\"\\$b\\\\');
    assert.equal(escapeNative('a.json', 'a"b'), 'a\\"b');
    assert.equal(escapeNative('README.en.md', '<b>'), '<b>');
    assert.throws(() => escapeNative('run.sh', 'x'), /no escaping/);
    for (const files of [android, starterFilesFor('expo', { appName: HOSTILE }), starterFilesFor('ios-swift', { appName: HOSTILE })]) {
      for (const [rel, f] of files) assert.ok(!/__APP_NAME__/.test(typeof f.data === 'string' && rel !== 'scripts/check-starter.mjs' ? f.data : ''), rel);
    }
  });

  test('(b2) mutation guard: without the escaping the hostile name would break the file (so test (b) can fail)', () => {
    const naive = tpl('android-kotlin', 'app/src/main/res/values/strings.xml').toString().replaceAll('__APP_NAME__', HOSTILE);
    assert.match(naive, /<b>/, 'a raw replacement puts a tag into the XML');
    assert.ok(!/<b>/.test(starterFilesFor('android-kotlin', { appName: HOSTILE }).get('app/src/main/res/values/strings.xml').data));
    const naiveSwift = tpl('ios-swift', 'App/ContentView.swift').toString().replaceAll('__APP_NAME__', HOSTILE);
    assert.ok(!/\.navigationTitle\("((?:[^"\\]|\\.)*)"\)/.test(naiveSwift) || naiveSwift.match(/\.navigationTitle\("((?:[^"\\]|\\.)*)"\)/)[1].replace(/\\(.)/g, '$1') !== HOSTILE);
  });

  test('(c) an existing file is not overwritten and is named; the rest is written', () => {
    for (const [profile, rel] of [['android-kotlin', 'settings.gradle.kts'], ['ios-swift', 'Package.swift'], ['expo', 'app.json'], ['flutter', 'analysis_options.yaml']]) {
      const d = fresh();
      writeFileSync(join(d, rel), 'mine');
      const r = run(d, profile);
      assert.equal(r.code, 0, r.lines.join('\n'));
      assert.equal(read(d, rel), 'mine', rel);
      assert.ok(r.starter.skipped.includes(rel), rel);
      assert.ok(starterLines(r.starter, 'en').join('\n').includes(`\`${rel}\``));
      assert.ok(r.starter.written > 3, `${profile}: the other files are written`);
    }
  });

  test('(d) a second run changes nothing and reports nothing as skipped', () => {
    for (const profile of Object.keys(NATIVE_STARTERS)) {
      const d = fresh();
      assert.equal(run(d, profile, { appName: 'Nákupy' }).code, 0);
      const plan = planNativeStarterWrites({ root: d, profile, appName: 'Nákupy' });
      assert.equal(plan.status, 'nothing', profile);
      assert.equal(plan.files.size, 0);
      assert.deepEqual(plan.skipped, [], profile);
    }
  });

  test('(e) a profile gets only its own starter; the web profiles are not touched by this module', () => {
    const d = fresh();
    assert.equal(run(d, 'expo').code, 0);
    assert.ok(!existsSync(join(d, 'Package.swift')) && !existsSync(join(d, 'gradlew')) && !existsSync(join(d, 'pubspec.yaml')), 'expo: no iOS, Android or Flutter files');
    const d2 = fresh();
    const r = run(d2, 'python-data');
    assert.equal(r.starter.status, 'written', 'T17d: python-data has a starter now');
    assert.ok(!existsSync(join(d2, 'app.json')) && !existsSync(join(d2, 'gradlew')) && !existsSync(join(d2, 'pubspec.yaml')), 'python: no Expo, Android or Flutter files');
    assert.equal(starterDirOf('web-pwa'), null);
    assert.equal(starterDirOf('constructor'), null, 'a prototype key is no profile');
    assert.throws(() => starterFilesFor('web-pwa', {}), /no native starter/);
    const web = planStarter({ root: fresh(), profile: 'web-pwa', lockfile: () => '{"fake":1}\n' });
    assert.equal(web.status, 'written');
    assert.ok(web.files.has('public/sw.js'), 'web-pwa still gets the web starter');
  });

  test('(f) expo: an existing package.json or lockfile means no half pair is written', () => {
    const d = fresh();
    writeFileSync(join(d, 'package.json'), '{"name":"own"}\n');
    const plan = planNativeStarterWrites({ root: d, profile: 'expo' });
    assert.ok(!plan.files.has(STARTER_PACKAGE) && !plan.files.has(STARTER_LOCK));
    assert.ok(plan.skipped.includes('package.json'));
    assert.ok(plan.files.has('app.json'), 'the rest of the starter is written');
    const d2 = fresh();
    writeFileSync(join(d2, STARTER_LOCK), '{"own":1}\n');
    const plan2 = planNativeStarterWrites({ root: d2, profile: 'expo' });
    assert.ok(!plan2.files.has(STARTER_PACKAGE) && !plan2.files.has(STARTER_LOCK));
    assert.ok(plan2.skipped.includes('package.json') && plan2.skipped.includes(STARTER_LOCK));
  });

  test('(f2) flutter: an existing pubspec.yaml or pubspec.lock means no half pair is written (the manifest and its lock go together)', () => {
    const d = fresh();
    writeFileSync(join(d, 'pubspec.yaml'), 'name: own\n');
    const plan = planNativeStarterWrites({ root: d, profile: 'flutter' });
    assert.ok(!plan.files.has('pubspec.yaml') && !plan.files.has('pubspec.lock'));
    assert.ok(plan.skipped.includes('pubspec.yaml'));
    assert.ok(plan.files.has('lib/main.dart'), 'the rest of the starter is written');
    const d2 = fresh();
    writeFileSync(join(d2, 'pubspec.lock'), 'own\n');
    const plan2 = planNativeStarterWrites({ root: d2, profile: 'flutter' });
    assert.ok(!plan2.files.has('pubspec.yaml') && !plan2.files.has('pubspec.lock'));
    assert.ok(plan2.skipped.includes('pubspec.yaml') && plan2.skipped.includes('pubspec.lock'));
    // mutation guard: without the pair rule the lock file of somebody else would be paired with our manifest
    const d3 = fresh();
    assert.ok(planNativeStarterWrites({ root: d3, profile: 'flutter' }).files.has('pubspec.lock'), 'both missing: both are written');
  });

  test('(g) the executable bit comes from the list, not from the checkout; no starter carries a workflow', () => {
    assert.equal(starterFilesFor('android-kotlin', {}).get('gradlew').mode, 0o755);
    assert.equal(starterFilesFor('android-kotlin', {}).get('gradlew.bat').mode, 0o644);
    for (const profile of Object.keys(NATIVE_STARTERS)) for (const rel of starterFilesFor(profile, {}).keys()) assert.ok(!rel.startsWith('.github/') || rel === STORE_FORM_TARGET, `${profile}: ${rel}`); // T14h6: the only .github file is the store issue form, never a workflow
  });

  test('(h) the comment names the starter in en, cs and de (its own sentence per profile, with the count)', () => {
    const seen = new Set();
    for (const profile of Object.keys(NATIVE_STARTERS)) for (const lang of ['en', 'cs', 'de']) {
      const text = starterLines({ status: 'written', written: 42, skipped: [], profile }, lang).join('\n');
      assert.match(text, /42/, `${profile}/${lang}`);
      assert.ok(!/Pages/.test(text), `${profile}/${lang}: not the web sentence`);
      seen.add(text);
    }
    assert.equal(seen.size, 15, 'fifteen different sentences');
    assert.match(starterLines({ status: 'written', written: 3, skipped: [], profile: 'web-pwa' }, 'en').join(''), /Pages/);
  });

  // T17d (#435): the Python starter in the bootstrap: project name, theme colours from the design tokens, never overwritten, lock pair, no store form.
  test('(p1) python-data: the project name and the title come from the app name, the Streamlit theme from the default tokens, no placeholder is left, no workflow', () => {
    const d = fresh();
    const r = run(d, 'python-data', { appName: 'Akciový nástroj' });
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.equal(r.starter.status, 'written');
    for (const rel of ['pyproject.toml', 'requirements.in', 'requirements.txt', 'src/app/dashboard.py', 'src/app/core/view.py', '.streamlit/config.toml', 'tests/test_dashboard.py', 'scripts/check-starter.mjs']) assert.ok(existsSync(join(d, rel)), rel);
    assert.match(read(d, 'pyproject.toml'), /^name = "akciovy-nastroj"$/m);
    assert.match(read(d, 'README.en.md'), /^# Akciový nástroj$/m);
    const c = defaultTokens().color;
    const theme = read(d, '.streamlit/config.toml');
    for (const [key, color] of [['primaryColor', c.primary], ['backgroundColor', c.surface], ['secondaryBackgroundColor', c.accentSurface], ['textColor', c.text]]) assert.match(theme, new RegExp(`^${key} = "${color}"$`, 'm'), key);
    for (const f of r.files) if (/\.(py|toml|md|in|txt)$/.test(f)) assert.ok(!/__[A-Z][A-Z_]*__/.test(read(d, f)), `${f}: no placeholder left`);
    assert.ok(!existsSync(join(d, '.github', 'workflows')) && !existsSync(join(d, STORE_FORM_TARGET)));
    assert.ok(readFileSync(join(d, 'requirements.txt')).equals(tpl('python-data', 'requirements.txt')), 'the lock file is the template one, byte for byte (the hashes belong to it)');
  });

  test('(p2) python-data: the colours of design/tokens.json of the project win; a value that is not a hex colour is never used', () => {
    const d = fresh();
    mkdirSync(join(d, 'design'));
    writeFileSync(join(d, 'design/tokens.json'), JSON.stringify({ color: { primary: '#6B9080', surface: '#F6F4E8', accentSurface: 'red"\nevil = 1', text: '#ABC' } }));
    const plan = planNativeStarterWrites({ root: d, profile: 'python-data', appName: 'X' });
    const theme = String(plan.files.get('.streamlit/config.toml').data);
    assert.match(theme, /^primaryColor = "#6b9080"$/m);
    assert.match(theme, /^backgroundColor = "#f6f4e8"$/m);
    assert.match(theme, /^secondaryBackgroundColor = "#f6f7f8"$/m, 'a bad colour falls back to the default');
    assert.match(theme, /^textColor = "#aabbcc"$/m, 'a 3-digit colour is normalized');
    assert.ok(!/evil/.test(theme));
    const viaDesign = planNativeStarterWrites({ root: fresh(), profile: 'python-data', appName: 'X', design: { choice: 'brand', detail: 'primary=#6B9080', lang: 'en' } });
    assert.match(String(viaDesign.files.get('.streamlit/config.toml').data), /^primaryColor = "#6b9080"$/m, 'the design answer of the installation is read before the tokens file exists');
  });

  test('(p3) python-data: a second run changes nothing; a file of yours is never overwritten; the lock file is never written without its input (and the other way round)', () => {
    const d = fresh();
    assert.equal(run(d, 'python-data', { appName: 'X' }).code, 0);
    assert.deepEqual([planNativeStarterWrites({ root: d, profile: 'python-data', appName: 'X' }).status, planNativeStarterWrites({ root: d, profile: 'python-data', appName: 'X' }).skipped], ['nothing', []]);
    const d2 = fresh();
    writeFileSync(join(d2, 'requirements.txt'), 'mine==1.0 --hash=sha256:' + 'a'.repeat(64) + '\n');
    writeFileSync(join(d2, 'pyproject.toml'), '[project]\nname = "mine"\n');
    const plan = planNativeStarterWrites({ root: d2, profile: 'python-data', appName: 'X' });
    assert.ok(!plan.files.has('requirements.txt') && !plan.files.has('requirements.in') && !plan.files.has('pyproject.toml'), 'a lock file of yours: no half pair');
    assert.ok(plan.skipped.includes('requirements.txt') && plan.skipped.includes('pyproject.toml'));
    assert.ok(plan.files.has('src/app/dashboard.py'), 'the rest of the starter is still written');
  });

  test('(p4) mutation guard: a hex colour in the dashboard code or a theme that kept its placeholder turns the finished project red', () => {
    const d = fresh();
    run(d, 'python-data', { appName: 'X' });
    const check = () => spawnSync(process.execPath, [join(d, 'scripts/check-starter.mjs'), d], { encoding: 'utf8' });
    assert.equal(check().status, 0);
    const dash = read(d, 'src/app/dashboard.py');
    writeFileSync(join(d, 'src/app/dashboard.py'), `${dash}\nCOLOR = "#336699"\n`);
    assert.match(check().stderr, /dashboard-colour/);
    writeFileSync(join(d, 'src/app/dashboard.py'), dash);
    writeFileSync(join(d, '.streamlit/config.toml'), read(d, '.streamlit/config.toml').replace(/primaryColor = "[^"]*"/, 'primaryColor = "__COLOR_PRIMARY__"'));
    assert.match(check().stderr, /theme-colour/);
  });

  test('mutation guard: the "never overwrite" protection is what test (c) relies on', () => {
    const d = fresh();
    mkdirSync(join(d, 'App'), { recursive: true });
    writeFileSync(join(d, 'App/ContentView.swift'), 'mine');
    const plan = planNativeStarterWrites({ root: d, profile: 'ios-swift' });
    assert.ok(!plan.files.has('App/ContentView.swift'));
    assert.deepEqual(plan.skipped, ['App/ContentView.swift']);
  });

  // T14o (#371): the first `npm run check:starter` in a finished project must not fail on a check that is meant for the raw template.
  test('(h) check-starter is green in the finished repository of every native profile (default mode), the exit code is 0', () => {
    for (const profile of Object.keys(NATIVE_STARTERS)) {
      const d = fresh();
      const r = run(d, profile, { appName: 'Moje Appka' });
      assert.equal(r.code, 0, r.lines.join('\n'));
      const res = spawnSync(process.execPath, [join(d, 'scripts/check-starter.mjs'), d], { encoding: 'utf8' });
      assert.equal(res.status, 0, `${profile}: ${res.stderr}${res.stdout}`);
      assert.match(res.stdout, /ok/);
    }
  });

  test('(i) --template is the raw-template mode: green on the raw template, red on a finished project (mutation: the placeholder check is on)', () => {
    const script = join(starterDirOf('expo'), 'scripts/check-starter.mjs');
    const exp = (args) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });
    assert.equal(exp([starterDirOf('expo'), '--template']).status, 0);
    assert.equal(exp(['--template', starterDirOf('expo')]).status, 0, 'the flag may come before the directory');
    const d = fresh();
    run(d, 'expo', { appName: 'Moje Appka' });
    const red = exp([d, '--template']);
    assert.equal(red.status, 1);
    assert.match(red.stderr, /readme-content: README\.en\.md lacks the title placeholder/);
    // a finished project that lost its web-preview mention is still caught in the default mode
    writeFileSync(join(d, 'README.en.md'), read(d, 'README.en.md').replace(/web-preview/g, 'x'));
    assert.equal(spawnSync(process.execPath, [join(d, 'scripts/check-starter.mjs'), d], { encoding: 'utf8' }).status, 1);
  });

  // T14h6 (#385): the checklist of the store release is an issue form that the bootstrap writes for the mobile profiles only.
  test('(j) store-release form: valid YAML, label teamwain:store, checkboxes, says the factory never pays or submits, no secret', () => {
    const text = readFileSync(STORE_FORM_SOURCE, 'utf8');
    const form = parse(text);
    assert.deepEqual(form.labels, ['teamwain:store']);
    assert.ok(form.body.filter((b) => b.type === 'checkboxes').length >= 4, 'the steps are checkboxes');
    assert.ok(form.body.every((b) => b.type === 'markdown' || b.attributes?.label), 'every field has a label');
    assert.match(form.body[0].attributes.value, /never pays, never opens an account, never accepts legal terms and never submits an app to review/);
    assert.match(form.body[0].attributes.value, /Do not paste passwords, keys or card numbers/);
    assert.ok(!/(?:ghp_|sk-|-----BEGIN|password\s*[:=])/i.test(text), 'no secret in the form');
    assert.ok(!/^\s*(?:run|uses):/m.test(text), 'a form carries no workflow step');
    assert.match(readFileSync(join(starterDirOf('expo'), '..', '..', '..', 'docs', 'obchody.md'), 'utf8'), /teamwain:store/);
  });

  test('(k) the mobile profiles get the form; web profiles and python-data do not; an existing form is not overwritten', () => {
    for (const profile of Object.keys(NATIVE_STARTERS).filter((p) => p !== 'python-data')) {
      const d = fresh();
      const r = run(d, profile);
      assert.equal(r.code, 0, r.lines.join('\n'));
      assert.ok(readFileSync(join(d, STORE_FORM_TARGET)).equals(readFileSync(STORE_FORM_SOURCE)), `${profile}: the form is the template one`);
      assert.ok(!existsSync(join(d, '.github', 'workflows')), `${profile}: still no workflow`);
      assert.equal(planNativeStarterWrites({ root: d, profile }).status, 'nothing', `${profile}: second run`);
    }
    for (const profile of ['web-pwa', 'web-auth', 'python-data']) {
      const d = fresh();
      run(d, profile);
      assert.ok(!existsSync(join(d, STORE_FORM_TARGET)), `${profile}: no store form (nothing goes to a store)`);
    }
    const d = fresh();
    mkdirSync(join(d, '.github', 'ISSUE_TEMPLATE'), { recursive: true });
    writeFileSync(join(d, STORE_FORM_TARGET), 'mine');
    const r = run(d, 'expo');
    assert.equal(read(d, STORE_FORM_TARGET), 'mine');
    assert.ok(r.starter.skipped.includes(STORE_FORM_TARGET));
  });

  test('(k2) mutation guard: without the form in the plan test (k) fails', () => {
    const plan = planNativeStarterWrites({ root: fresh(), profile: 'flutter' });
    assert.ok(plan.files.has(STORE_FORM_TARGET), 'the form is part of the plan');
    assert.equal(plan.files.get(STORE_FORM_TARGET).mode, 0o644);
  });
  // T16c (#399): iPhone build without a Mac: codemagic.yaml of the Flutter starter (workflow ios-simulator; the signed ios-release stays switched off).
  test('(l) flutter: codemagic.yaml parses, has only the unsigned simulator workflow, no secret, same Flutter version as app-build.yml', () => {
    const text = tpl('flutter', 'codemagic.yaml').toString();
    const doc = parse(text);
    assert.deepEqual(Object.keys(doc.workflows), ['ios-simulator'], 'the signed workflow is a comment, not active');
    const wf = doc.workflows['ios-simulator'];
    assert.match(wf.scripts.map((s) => s.script).join('\n'), /flutter build ios --simulator --no-codesign/);
    assert.ok(!wf.integrations && !wf.environment.ios_signing, 'no signing in the active workflow');
    const build = parse(readFileSync(join(starterDirOf('flutter'), '..', '..', 'workflows', 'app-build.yml'), 'utf8'));
    assert.equal(String(wf.environment.flutter), String(build.jobs.flutter.env.FLUTTER_VERSION), 'one Flutter version for both builds');
    assert.ok(!/(?:ghp_|sk-|-----BEGIN|(?:password|token|secret|api_key)\s*[:=]\s*\S{8,})/i.test(text), 'no secret value');
    assert.match(text, /^  # ios-release:/m, 'the release workflow is commented out with instructions');
    assert.ok(!/^\s*(?:password|certificate|private_key)\s*:/im.test(text.replace(/^\s*#.*$/gm, '')));
  });

  test('(m) flutter: the bootstrap writes codemagic.yaml byte for byte, never over an existing one; other profiles do not get it', () => {
    const d = fresh();
    assert.equal(run(d, 'flutter').code, 0);
    assert.ok(readFileSync(join(d, 'codemagic.yaml')).equals(tpl('flutter', 'codemagic.yaml')));
    const d2 = fresh();
    writeFileSync(join(d2, 'codemagic.yaml'), 'mine');
    const r = run(d2, 'flutter');
    assert.equal(read(d2, 'codemagic.yaml'), 'mine');
    assert.ok(r.starter.skipped.includes('codemagic.yaml'));
    for (const profile of ['expo', 'android-kotlin', 'ios-swift']) {
      const d3 = fresh();
      run(d3, profile);
      assert.ok(!existsSync(join(d3, 'codemagic.yaml')), profile);
    }
    // mutation guard: without the file in the starter the plan lacks it (so (m) can fail)
    assert.ok(starterFilesFor('flutter', {}).has('codemagic.yaml'));
    assert.ok(!starterFilesFor('expo', {}).has('codemagic.yaml'));
  });

  test('(n) docs/flutter.md has en, cs and de, names the workflow and a verification date; adaptery.md links to it; the READMEs mention codemagic.yaml', () => {
    const root = join(starterDirOf('flutter'), '..', '..', '..');
    const doc = readFileSync(join(root, 'docs', 'flutter.md'), 'utf8');
    for (const id of ['english', 'cestina', 'deutsch']) assert.ok(doc.includes(`<a id="${id}"></a>`), id);
    assert.equal((doc.match(/ios-simulator/g) ?? []).length >= 6, true);
    assert.match(doc, /2026-12-15/);
    assert.match(doc, /teamwain build start --workflow ios-simulator/);
    assert.match(readFileSync(join(root, 'docs', 'adaptery.md'), 'utf8'), /\]\(flutter\.md\)/);
    for (const l of ['en', 'cs', 'de']) assert.match(readFileSync(join(starterDirOf('flutter'), `README.${l}.md`), 'utf8'), /codemagic\.yaml/, l);
  });
});

// T19c1 (#412): the Expo `app.json` colours (the splash background, the colour of the app in Expo Go) follow the design tokens; Flutter and the screens read the tokens file itself (design-input.test.mjs).
describe('Expo app.json colours follow the design tokens (T19c1)', () => {
  const BRAND = { choice: 'brand', detail: 'primary=#6B9080; surface=#F6F4E8', lang: 'en' };
  const appOf = (d) => JSON.parse(read(d, 'app.json')).expo;

  test('(l1) without a design answer the colours are the factory default tokens (the template values are the defaults: one source)', () => {
    const t = defaultTokens().color;
    assert.deepEqual(appColors(), { primary: t.primary, surface: t.surface });
    const app = JSON.parse(starterFilesFor('expo', { appName: 'X' }).get('app.json').data).expo;
    assert.equal(app.primaryColor, t.primary);
    assert.equal(app.splash.backgroundColor, t.surface);
    const raw = JSON.parse(tpl('expo', 'app.json')).expo;
    assert.deepEqual([raw.primaryColor, raw.splash.backgroundColor], [t.primary, t.surface], 'the raw template already carries the defaults');
  });

  test('(l2) a brand answer reaches app.json although the design files are written AFTER the starter (the plan takes the answer, not the file)', () => {
    const d = fresh();
    const r = run(d, 'expo', { appName: 'Moje Appka', design: BRAND });
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.equal(appOf(d).primaryColor, '#6b9080');
    assert.equal(appOf(d).splash.backgroundColor, '#f6f4e8');
    const tokens = JSON.parse(read(d, 'design/tokens.json')).color;
    assert.deepEqual([tokens.primary, tokens.surface], [appOf(d).primaryColor, appOf(d).splash.backgroundColor], 'the screens and app.json have one source');
    assert.equal(appOf(d).name, 'Moje Appka', 'name and slug are untouched');
    assert.equal(appOf(d).slug, 'moje-appka');
    assert.equal(planNativeStarterWrites({ root: d, profile: 'expo', appName: 'Moje Appka', design: BRAND }).status, 'nothing', 'a second run changes nothing');
  });

  test('(l3) the design/tokens.json that is already in the project wins over the answer and is not overwritten', () => {
    const d = fresh();
    mkdirSync(join(d, 'design'));
    const own = JSON.stringify({ schema: 'teamwain-design-tokens/1', color: { primary: '#112233', surface: '#abc' } });
    writeFileSync(join(d, 'design/tokens.json'), own);
    const r = run(d, 'expo', { appName: 'X', design: BRAND });
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.equal(appOf(d).primaryColor, '#112233');
    assert.equal(appOf(d).splash.backgroundColor, '#aabbcc', 'a 3-digit colour is normalised');
    assert.equal(read(d, 'design/tokens.json'), own);
  });

  test('(l4) a hostile or unreadable value never reaches app.json: the default is used, the JSON stays valid and has no extra key', () => {
    const t = defaultTokens().color;
    for (const bad of [{ primary: 'red", "evil": "1', surface: 'javascript:alert(1)' }, { primary: '#12345', surface: 5 }, { primary: null }, 'not an object', null]) {
      const d = fresh();
      mkdirSync(join(d, 'design'));
      writeFileSync(join(d, 'design/tokens.json'), JSON.stringify({ color: bad }));
      assert.deepEqual(appColors({ root: d }), { primary: t.primary, surface: t.surface }, JSON.stringify(bad));
    }
    const d = fresh();
    mkdirSync(join(d, 'design'));
    writeFileSync(join(d, 'design/tokens.json'), '{ not json');
    assert.deepEqual(appColors({ root: d }), { primary: t.primary, surface: t.surface }, 'a file that is not JSON');
    assert.deepEqual(appColors({ design: { choice: 'link', detail: 'nope', lang: 'en' } }), { primary: t.primary, surface: t.surface }, 'a design answer the installation refuses does not throw here');
    // the colours go through the same escaping as the name: the file is valid JSON whatever the tokens held
    const files = starterFilesFor('expo', { appName: HOSTILE, colors: appColors({ root: d }) });
    assert.deepEqual(Object.keys(JSON.parse(files.get('app.json').data).expo).sort(), Object.keys(JSON.parse(tpl('expo', 'app.json')).expo).sort());
  });

  test('(l5) mutation guard: a raw replacement of the hostile value would break app.json (so test (l4) can fail)', () => {
    const naive = tpl('expo', 'app.json').toString().replace('"#1f4fd8"', '"red", "evil": "1"');
    assert.equal(JSON.parse(naive).expo.evil, '1', 'an unchecked colour adds a key');
    assert.equal(JSON.parse(starterFilesFor('expo', { appName: 'X', colors: { primary: 'red", "evil": "1', surface: '#ffffff' } }).get('app.json').data).expo.evil, undefined, 'only appColors() stands between a tokens file and app.json: the plan must be given its output');
  });

  test('(l6) the template keeps exactly one primaryColor and one backgroundColor (the replacement needs a unique key) and the check script accepts the finished project', () => {
    const text = tpl('expo', 'app.json').toString();
    assert.equal(text.match(/"primaryColor"/g).length, 1);
    assert.equal(text.match(/"backgroundColor"/g).length, 1);
    const d = fresh();
    run(d, 'expo', { appName: 'Moje Appka', design: BRAND });
    assert.equal(spawnSync(process.execPath, [join(d, 'scripts/check-starter.mjs'), d], { encoding: 'utf8' }).status, 0);
  });
});
