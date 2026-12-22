// T14i (#323): the iOS starter (profile ios-swift): the checks of scripts/check-starter.mjs, texts in en + cs + de, READMEs, and the agreement between the starter and the job `ios` of app-build.yml.
// Swift itself is compiled only in that job (a cloud session has no macOS), so here only the files and their rules are tested.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parse } from 'yaml';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const DIR = join(ROOT, 'templates', 'starter-app', 'ios');
const { LIMITS, catalogProblems, checkDir, coreProblems, packageProblems, secretProblems } = await import(pathToFileURL(join(DIR, 'scripts', 'check-starter.mjs')).href);
const read = (p) => readFileSync(join(DIR, p), 'utf8');
const codes = (l) => l.map((p) => p.code);

describe('the iOS starter as shipped', () => {
  test('the raw template passes every check', () => {
    assert.deepEqual(checkDir(DIR), []);
  });

  test('the READMEs exist in en + cs + de and name the same sections (macOS cost, Xcode project, Xcode Cloud, 99 USD, bundle identifier, no signing)', () => {
    for (const l of ['en', 'cs', 'de']) {
      const t = read(`README.${l}.md`);
      assert.match(t, /__APP_NAME__/, l);
      assert.match(t, /Xcode Cloud/, l);
      assert.match(t, /99 USD/, l);
      assert.match(t, /0,062|0\.062/, `${l}: the macOS minute price`);
      assert.match(t, /Bundle/i, l);
      assert.match(t, /swift test/, l);
      assert.match(t, /Expo/, `${l}: phase 2, the advisor recommends Expo first`);
    }
  });

  test('the only placeholder is __APP_NAME__ (the bundle identifier stays a documented manual step)', () => {
    const found = new Set();
    for (const f of readdirSync(DIR, { recursive: true })) {
      if (!/\.(swift|xcstrings|md|mjs)$/.test(f)) continue;
      for (const m of read(f).matchAll(/__[A-Z][A-Z_]*__/g)) found.add(m[0]);
    }
    assert.deepEqual([...found], ['__APP_NAME__']);
  });

  test('the job ios builds what the starter has: Package.swift at the root, swift test, no signing', () => {
    const job = parse(readFileSync(join(ROOT, 'templates', 'workflows', 'app-build.yml'), 'utf8')).jobs.ios;
    assert.ok(existsSync(join(DIR, 'Package.swift')));
    assert.ok(job.steps.some((s) => /Package\.swift/.test(s.run ?? '')), 'the job checks the manifest');
    assert.ok(job.steps.some((s) => /^swift test$/m.test(s.run ?? '')));
    assert.match(job.env.IOS_SIMULATOR, /^iPhone \d+/);
    assert.doesNotMatch(read('Package.swift') + read('.gitignore').replace(/#.*/g, ''), /DEVELOPMENT_TEAM/);
    assert.match(read('.gitignore'), /\*\.p12/);
  });
});

describe('the checks catch what they claim', () => {
  test('logic importing the UI', () => {
    assert.deepEqual(codes(coreProblems([{ path: 'Sources/StarterCore/Items.swift', text: 'import SwiftUI\n' }])), ['core-imports-ui']);
    assert.deepEqual(coreProblems([{ path: 'Sources/StarterCore/Items.swift', text: 'import Foundation\n' }, { path: 'App/ContentView.swift', text: 'import SwiftUI\n' }]), []);
  });

  test('a missing locale or text, a wrong source language, broken JSON', () => {
    const unit = (value) => ({ stringUnit: { state: 'translated', value } });
    const ok = { sourceLanguage: 'en', strings: { a: { localizations: { en: unit('A'), cs: unit('A'), de: unit('A') } } } };
    assert.deepEqual(catalogProblems(JSON.stringify(ok)), []);
    const noDe = structuredClone(ok); delete noDe.strings.a.localizations.de;
    assert.deepEqual(codes(catalogProblems(JSON.stringify(noDe))), ['catalog-missing']);
    assert.deepEqual(codes(catalogProblems(JSON.stringify({ ...ok, sourceLanguage: 'cs' }))), ['catalog-source']);
    assert.deepEqual(codes(catalogProblems('{')), ['catalog-json']);
    assert.deepEqual(codes(catalogProblems(JSON.stringify({ sourceLanguage: 'en', strings: {} }))), ['catalog-empty']);
    assert.deepEqual(LIMITS.locales, ['en', 'cs', 'de']);
  });

  test('a package without tests or without iOS', () => {
    assert.deepEqual(packageProblems('.testTarget(name: "T") platforms: [.iOS(.v17)]'), []);
    assert.deepEqual(codes(packageProblems('platforms: [.iOS(.v17)]')), ['package-tests']);
    assert.deepEqual(codes(packageProblems('.testTarget(name: "T")')), ['package-ios']);
  });

  test('signing material: files and a team / identity in a project file', () => {
    assert.deepEqual(codes(secretProblems(['dist.p12', 'a.mobileprovision', 'App.xcodeproj/project.pbxproj'], { 'App.xcodeproj/project.pbxproj': 'DEVELOPMENT_TEAM = ABCDE12345;' })), ['secret-file', 'secret-file', 'secret-setting']);
    assert.deepEqual(secretProblems(['App.xcodeproj/project.pbxproj'], { 'App.xcodeproj/project.pbxproj': 'DEVELOPMENT_TEAM = "";' }), []);
  });
});
