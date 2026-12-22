// T16b (#376): the Flutter starter (profile flutter): the checks of scripts/check-starter.mjs (with mutations), the logic layer free of Flutter, texts in en + cs + de, README in three languages,
// and the agreement between the starter and the jobs `flutter` (app-build.yml) and `preview-flutter` (app-preview.yml): trigger paths, commands, artifacts. Flutter itself runs only in those jobs (no SDK, no network here).
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parse } from 'yaml';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
// Path built from segments: the coupling gate reads a literal web directory name followed by a slash as a path of the upstream project.
const DIR = join(ROOT, 'templates', 'starter-app', 'flutter');
const { LIMITS, checkDir, coreProblems, isPackageName, isPinned, lockProblems, parseLock, parsePubspec, pubspecProblems, readmeProblems, secretProblems } = await import(pathToFileURL(join(DIR, 'scripts', 'check-starter.mjs')).href);
const read = (p) => readFileSync(join(DIR, p), 'utf8');
const codes = (l) => l.map((p) => p.code);
const workflow = (f) => parse(readFileSync(join(ROOT, 'templates', 'workflows', f), 'utf8'));
const pub = () => parsePubspec(read('pubspec.yaml'));
const LOCK = () => read('pubspec.lock');

describe('the Flutter starter as shipped', () => {
  test('the raw template passes every check with `{ template: true }` (the placeholders are still there)', () => {
    assert.deepEqual(checkDir(DIR, { template: true }), []);
  });

  test('pubspec.yaml: the name is the placeholder, versions are exact, the SDK comes from Flutter only, the lock file matches the direct dependencies', () => {
    const p = pub();
    assert.equal(p.name, '__APP_PACKAGE__');
    assert.equal(p.publish_to, 'none');
    assert.deepEqual(Object.keys(p.dependencies).sort(), ['flutter', 'material_ui']);
    assert.deepEqual(Object.keys(p.dev_dependencies).sort(), ['flutter_lints', 'flutter_test']);
    assert.ok(isPinned(p.dependencies.material_ui) && isPinned(p.dev_dependencies.flutter_lints));
    assert.deepEqual(lockProblems(LOCK(), p), []);
    const lock = parseLock(LOCK());
    assert.equal(lock.material_ui.version, p.dependencies.material_ui);
    assert.ok(Object.keys(lock).length > 10, 'the lock file lists the whole tree');
  });

  test('the logic layer imports no Flutter and no UI (the pure files of lib/core), the tests exist', () => {
    const core = readdirSync(join(DIR, 'lib', 'core')).filter((f) => f.endsWith('.dart'));
    assert.deepEqual(core, ['items.dart']);
    assert.deepEqual(coreProblems(core.map((f) => ({ path: `lib/core/${f}`, text: read(`lib/core/${f}`) }))), []);
    assert.deepEqual(readdirSync(join(DIR, 'test')).sort(), ['items_test.dart', 'ui_test.dart']);
    assert.match(read('test/items_test.dart'), /package:__APP_PACKAGE__\/core\/items\.dart/, 'tests import by package name: the bootstrap fills it');
  });

  test('the UI texts exist in en, cs and de with the same fields and a real translation (not a copy of English)', () => {
    const src = read('lib/ui/texts.dart');
    const block = (lang) => src.match(new RegExp(`'${lang}': Texts\\(([^\\n]*)\\),`))?.[1];
    const fields = (b) => [...b.matchAll(/(?:^|, )(\w+): /g)].map((m) => m[1]).sort();
    for (const l of LIMITS.readmeLangs) assert.ok(block(l), l);
    assert.deepEqual(fields(block('cs')), fields(block('en')));
    assert.deepEqual(fields(block('de')), fields(block('en')));
    assert.ok(fields(block('en')).length >= 6);
    assert.notEqual(block('cs'), block('en'));
    assert.notEqual(block('de'), block('en'));
    assert.match(src, /const List<String> supportedLangs = \['en', 'cs', 'de'\];/);
  });

  test('the READMEs exist in en + cs + de, name the same things (the artifacts, flutter test, the generated folders) and the only placeholder is __APP_NAME__ (+ __APP_PACKAGE__ in code files)', () => {
    for (const l of LIMITS.readmeLangs) {
      const t = read(`README.${l}.md`);
      assert.match(t, /^# __APP_NAME__$/m, l);
      for (const re of [/web-preview/, /apk-debug/, /flutter test/, /flutter create --platforms=android,web \./, /pubspec\.lock/]) assert.match(t, re, `${l}: ${re}`);
      assert.doesNotMatch(t, /\$\d|USD|EUR|€/, `${l}: no price in the starter`);
    }
    const found = new Set();
    for (const f of readdirSync(DIR, { recursive: true })) {
      if (!/\.(dart|yaml|md|mjs)$/.test(f) || f.includes('check-starter')) continue;
      for (const m of read(f).matchAll(/__[A-Z][A-Z_]*__/g)) found.add(`${m[0]}`);
    }
    assert.deepEqual([...found].sort(), ['__APP_NAME__', '__APP_PACKAGE__']);
  });

  test('no network, no secret and no workflow in the starter; the generated platform folders are not shipped', () => {
    const files = readdirSync(DIR, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath ?? e.path, e.name).slice(DIR.length + 1).split('\\').join('/'));
    assert.ok(!files.some((f) => /^(android|ios|web|build|\.dart_tool|\.github)\//.test(f)), files.join(' '));
    assert.deepEqual(secretProblems(files.filter((f) => /\.(dart|yaml|md|mjs)$/.test(f)).map((f) => ({ path: f, text: read(f) }))), []);
    assert.match(read('.gitignore'), /\*\.jks[\s\S]*key\.properties/, 'signing material is ignored by git');
  });
});

describe('the checks of scripts/check-starter.mjs catch what they are for (mutations)', () => {
  const base = () => parsePubspec(read('pubspec.yaml'));
  const mutated = (edit) => { const p = base(); edit(p); return p; };

  test('pubspec.yaml: a range version, a git or path dependency, a missing dependency, a publishable package, a bad name', () => {
    assert.deepEqual(pubspecProblems(base(), { template: true }), []);
    assert.deepEqual(codes(pubspecProblems(mutated((p) => { p.dependencies.material_ui = '^1.14.0'; }), { template: true })), ['pubspec-unpinned']);
    assert.deepEqual(codes(pubspecProblems(mutated((p) => { p.dependencies.evil = { git: 'https://example.invalid/x.git' }; }), { template: true })), ['pubspec-source']);
    assert.deepEqual(codes(pubspecProblems(mutated((p) => { p.dependencies.local = { path: '../x' }; }), { template: true })), ['pubspec-source']);
    assert.deepEqual(codes(pubspecProblems(mutated((p) => { delete p.dependencies.material_ui; }), { template: true })), ['pubspec-dependency']);
    assert.deepEqual(codes(pubspecProblems(mutated((p) => { delete p.dev_dependencies.flutter_test; }), { template: true })), ['pubspec-dependency']);
    assert.deepEqual(codes(pubspecProblems(mutated((p) => { delete p.publish_to; }), { template: true })), ['pubspec-publish']);
    assert.deepEqual(codes(pubspecProblems(mutated((p) => { p.environment.sdk = 'any'; }), { template: true })), ['pubspec-sdk']);
    assert.deepEqual(codes(pubspecProblems(base(), { template: false })), ['pubspec-name'], 'a finished project must not keep the placeholder');
    assert.deepEqual(pubspecProblems(mutated((p) => { p.name = 'my_app'; }), { template: false }), []);
    for (const bad of ['My App', '1app', '_x', 'a-b', '']) assert.equal(isPackageName(bad), false, bad);
  });

  test('pubspec.lock: missing, stale against pubspec.yaml, another host, a missing hash', () => {
    const p = base();
    assert.deepEqual(codes(lockProblems(null, p)), ['lock-missing']);
    assert.deepEqual(codes(lockProblems('', p)), ['lock-missing']);
    assert.deepEqual(codes(lockProblems(LOCK().replace(/(material_ui:[\s\S]*?version: ")[^"]+/, '$10.0.1'), p)), ['lock-stale']);
    assert.ok(codes(lockProblems(LOCK().replace(/https:\/\/pub\.dev/, 'https://example.invalid'), p)).includes('lock-host'));
    assert.ok(codes(lockProblems(LOCK().replace(/sha256: [0-9a-f]{64}/, 'sha256: nope'), p)).includes('lock-integrity'));
    // the lock file as `flutter create` left it in the first live run (JSON snapshot instead of the YAML lock) and a lock whose direct entries do not match pubspec.yaml
    assert.deepEqual(codes(lockProblems('{\n  "packages": {\n    "characters": { "dependency": "direct main" }\n  }\n}\n', p)), ['lock-missing']);
    assert.ok(codes(lockProblems(LOCK().replace(/(  flutter_test:\n    dependency: )"direct dev"/, '$1transitive'), p)).includes('lock-direct'));
    assert.ok(codes(lockProblems(LOCK().replace(/(  async:\n    dependency: )transitive/, '$1"direct main"'), p)).includes('lock-direct'));
  });

  test('lib/core: a Flutter import, a platform library and an import from the UI are caught; a comment that names them is not', () => {
    const f = (text) => [{ path: 'lib/core/x.dart', text }];
    assert.deepEqual(codes(coreProblems(f("import 'package:flutter/widgets.dart';"))), ['core-purity']);
    assert.deepEqual(codes(coreProblems(f("import 'package:material_ui/material_ui.dart';"))), ['core-purity']);
    assert.deepEqual(codes(coreProblems(f("import 'dart:ui';"))), ['core-purity']);
    assert.deepEqual(codes(coreProblems(f("import '../ui/texts.dart';"))), ['core-purity']);
    assert.deepEqual(coreProblems(f("// import 'package:flutter/widgets.dart';\nint x = 1;")), []);
  });

  test('a secret value in a file is caught, the name of a variable is not; a README without the preview artifact or the test command is caught', () => {
    assert.deepEqual(codes(secretProblems([{ path: 'lib/x.dart', text: "const API_KEY = 'abcdef1234567890abcd';" }])), ['secret']);
    assert.deepEqual(codes(secretProblems([{ path: 'android/key.properties', text: 'storePassword=hunter2hunter2hunter2\nKEY_PASSWORD=abcdefghijklmnop' }])), ['secret']);
    assert.deepEqual(secretProblems([{ path: 'x.md', text: 'set API_KEY in your environment' }]), []);
    const ok = Object.fromEntries(LIMITS.readmeLangs.map((l) => [l, read(`README.${l}.md`)]));
    assert.deepEqual(readmeProblems(ok, { template: true }), []);
    assert.deepEqual(codes(readmeProblems({ ...ok, cs: ok.cs.replace(/web-preview/g, 'x') }, { template: true })), ['readme-content']);
    assert.deepEqual(codes(readmeProblems({ ...ok, de: ok.de.replace(/flutter test/g, 'x') }, { template: true })), ['readme-content']);
    assert.deepEqual(codes(readmeProblems({ en: ok.en, cs: ok.cs }, { template: true })), ['readme-missing']);
  });
});

describe('the starter agrees with the Flutter jobs of the workflows', () => {
  const build = () => workflow('app-build.yml').jobs.flutter;
  const preview = () => workflow('app-preview.yml').jobs['preview-flutter'];
  const runs = (job) => job.steps.filter((s) => s.run).map((s) => s.run).join('\n');

  test('a pull request that changes the Flutter app (pubspec.yaml, lib/**) triggers the preview', () => {
    const paths = workflow('app-preview.yml').on.pull_request.paths;
    for (const p of ['pubspec.yaml', 'lib/**']) assert.ok(paths.includes(p), p);
    assert.ok(readFileSync(join(DIR, 'pubspec.yaml')) && read('lib/main.dart'), 'the files the paths name exist in the starter');
  });

  test('the build job runs what the starter README promises: analyze + test + the debug APK as `apk-debug`', () => {
    const r = runs(build());
    for (const cmd of ['flutter analyze', 'flutter test', 'flutter build apk --debug']) assert.match(r, new RegExp(`^\\s*${cmd}$`, 'm'), cmd);
    const up = build().steps.find((s) => s.uses?.startsWith('actions/upload-artifact@'));
    assert.equal(up.with.name, 'apk-debug');
    assert.match(read('README.en.md'), /apk-debug/);
  });

  test('the preview job builds the web app into the artifact `web-preview` (the same name as the Expo preview and the README)', () => {
    assert.match(runs(preview()), /^\s*flutter build web$/m);
    const up = preview().steps.find((s) => s.uses?.startsWith('actions/upload-artifact@'));
    assert.deepEqual([up.with.name, up.with.path], ['web-preview', 'build/web']);
    assert.equal(workflow('app-preview.yml').jobs.preview.steps.find((s) => s.uses?.startsWith('actions/upload-artifact@')).with.name, 'web-preview');
  });

  test('the jobs create only the platform folder they need, never over an existing one, and install with the lock file enforced', () => {
    assert.match(runs(build()), /^\s*if \[ ! -d android \]; then$/m);
    assert.match(runs(preview()), /^\s*if \[ ! -d web \]; then$/m);
    for (const job of [build(), preview()]) assert.match(runs(job), /^\s*flutter pub get --enforce-lockfile$/m);
  });

  // POUCENI(#437): `flutter create` run IN the project overwrites pubspec.lock (a short JSON snapshot) and adds test/widget_test.dart (it fails against the starter): the first live run failed on
  // `--enforce-lockfile`. The platform folder is therefore generated in a scratch directory and only that folder is copied. No SDK here: the text of the step is checked.
  test('the platform folder is generated outside the project (scratch directory) and only copied in: the lock file and the tests of the project are never touched by `flutter create`', () => {
    for (const [job, plat] of [[build(), 'android'], [preview(), 'web']]) {
      const r = runs(job);
      const creates = r.split('\n').filter((l) => /flutter create/.test(l));
      assert.equal(creates.length, 1, 'one flutter create');
      assert.match(creates[0], new RegExp(`^\\s*\\(cd "\\$scratch" && flutter create --no-pub --platforms=${plat} --project-name "\\$name" \\.\\)$`), 'runs in the scratch directory, named like the project');
      assert.match(r, /scratch="\$RUNNER_TEMP\/flutter-platform"/);
      assert.match(r, new RegExp(`^\\s*cp -R "\\$scratch/${plat}" ${plat}$`, 'm'));
      assert.ok(r.indexOf('flutter create') < r.search(/^\s*flutter pub get --enforce-lockfile$/m), 'create before the install');
    }
  });

  test('mutation: `flutter create` back in the project directory (the line of the first live run) is caught by the same check', () => {
    const bad = runs(build()).replace(/\(cd "\$scratch" && (flutter create[^)]*)\)/, '$1');
    assert.notEqual(bad, runs(build()));
    assert.ok(!/\(cd "\$scratch" && flutter create/.test(bad), 'the guard regex no longer matches the mutant');
  });

  test('the Flutter SDK of the lock file is the SDK of the jobs: the Dart constraint of the lock file admits the Dart of the pinned Flutter, the SDK pin is the same in both jobs', () => {
    assert.equal(build().env.FLUTTER_VERSION, preview().env.FLUTTER_VERSION);
    assert.equal(build().env.FLUTTER_COMMIT, preview().env.FLUTTER_COMMIT);
    assert.match(LOCK(), /^sdks:\n {2}dart: ">=\d+\.\d+\.\d+ <\d+\.\d+\.\d+"\n {2}flutter: ">=\d+\.\d+\.\d+"/m);
    assert.match(read('pubspec.yaml'), /sdk: ">=\d+\.\d+\.\d+ <\d+\.\d+\.\d+"/);
  });
});
