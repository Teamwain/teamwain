// T14j (#324): the Android starter (profile android-kotlin): the checks of scripts/check-starter.mjs, the pinned Gradle wrapper, texts in en + cs + de,
// and the agreement between the starter and the job `android` of app-build.yml (SDK platform, wrapper, APK path). Gradle itself runs only in that job (no Android SDK here).
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parse } from 'yaml';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
// Path built from segments: the coupling gate reads a literal web directory name followed by a slash as a path of the upstream project.
const DIR = join(ROOT, 'templates', 'starter-app', 'android');
const { LIMITS, checkDir, coreProblems, manifestProblems, secretProblems, stringsProblems, wrapperProblems } = await import(pathToFileURL(join(DIR, 'scripts', 'check-starter.mjs')).href);
const read = (p) => readFileSync(join(DIR, p), 'utf8');
const codes = (l) => l.map((p) => p.code);

describe('the Android starter as shipped', () => {
  test('the raw template passes every check', () => {
    assert.deepEqual(checkDir(DIR), []);
  });

  test('the READMEs exist in en + cs + de and name the same sections (APK, limited distribution, applicationId)', () => {
    for (const l of ['en', 'cs', 'de']) {
      const t = read(`README.${l}.md`);
      assert.match(t, /__APP_NAME__/, l);
      assert.match(t, /apk-debug/, l);
      assert.match(t, /applicationId/, l);
      assert.match(t, /\b20\b/, `${l}: limited distribution up to 20 devices`);
      assert.match(t, /25 USD/, l);
    }
  });

  test('the only placeholder is __APP_NAME__ (the bootstrap fills one value; the application id stays a documented manual step)', () => {
    const found = new Set();
    for (const f of readdirSync(DIR, { recursive: true })) {
      if (!/\.(kt|kts|xml|md|mjs|properties)$/.test(f)) continue;
      for (const m of read(f).matchAll(/__[A-Z][A-Z_]*__/g)) found.add(m[0]);
    }
    assert.deepEqual([...found], ['__APP_NAME__']);
  });

  test('the wrapper is pinned (distribution checksum, https) and the app uses the SDK platform the job checks', () => {
    assert.deepEqual(wrapperProblems(read('gradle/wrapper/gradle-wrapper.properties'), 30000), []);
    const job = parse(readFileSync(join(ROOT, 'templates', 'workflows', 'app-build.yml'), 'utf8')).jobs.android;
    const compileSdk = /compileSdk = (\d+)/.exec(read('app/build.gradle.kts'))[1];
    assert.equal(job.env.ANDROID_PLATFORM, `android-${compileSdk}`);
    assert.ok(job.steps.some((s) => s.uses?.startsWith('actions/upload-artifact@') && s.with.path === 'app/build/outputs/apk/debug/*.apk'));
    assert.ok(existsSync(join(DIR, 'gradlew')), 'gradlew');
  });

  test('the debug build needs no key: no signing config, no permission', () => {
    assert.doesNotMatch(read('app/build.gradle.kts'), /signingConfig|storeFile|storePassword/);
    assert.deepEqual(manifestProblems(read('app/src/main/AndroidManifest.xml')), []);
  });
});

describe('the checks catch what they claim', () => {
  test('core importing Android or Compose', () => {
    assert.deepEqual(codes(coreProblems([{ path: 'app/src/main/kotlin/app/starter/core/Items.kt', text: 'package x\nimport android.util.Log\n' }])), ['core-imports-android']);
    assert.deepEqual(coreProblems([{ path: 'app/src/main/kotlin/app/starter/core/Items.kt', text: 'package x\nimport kotlin.math.max\n' }, { path: 'app/src/main/kotlin/app/starter/ui/A.kt', text: 'import androidx.compose.ui.Modifier' }]), []);
  });

  test('a missing or extra translated text; a missing locale', () => {
    const ok = { values: ['app_name', 'a', 'b'], 'values-cs': ['a', 'b'], 'values-de': ['a', 'b'] };
    assert.deepEqual(stringsProblems(ok), []);
    assert.deepEqual(codes(stringsProblems({ ...ok, 'values-cs': ['a'] })), ['strings-missing']);
    assert.deepEqual(codes(stringsProblems({ ...ok, 'values-de': ['a', 'b', 'c'] })), ['strings-extra']);
    assert.deepEqual(codes(stringsProblems({ values: ok.values, 'values-cs': ['a', 'b'] })), ['strings-locale']);
    assert.deepEqual(LIMITS.locales, ['values', 'values-cs', 'values-de']);
  });

  test('an unpinned or foreign Gradle distribution, a missing jar', () => {
    const good = 'distributionUrl=https\\://services.gradle.org/distributions/gradle-8.14.3-bin.zip\ndistributionSha256Sum=' + 'a'.repeat(64);
    assert.deepEqual(wrapperProblems(good, 30000), []);
    assert.deepEqual(codes(wrapperProblems(good.replace(/\ndistributionSha256Sum=.*/, ''), 30000)), ['wrapper-sha']);
    assert.deepEqual(codes(wrapperProblems(good.replace('services.gradle.org', 'evil.example'), 30000)), ['wrapper-url']);
    assert.deepEqual(codes(wrapperProblems(good, 0)), ['wrapper-jar']);
  });

  test('a permission, a missing launcher, debuggable; signing material in the project', () => {
    const base = '<manifest><application android:label="@string/app_name"><intent-filter><action android:name="android.intent.action.MAIN"/><category android:name="android.intent.category.LAUNCHER"/></intent-filter></application></manifest>';
    assert.deepEqual(manifestProblems(base), []);
    assert.deepEqual(codes(manifestProblems(base.replace('<application', '<uses-permission android:name="x"/><application'))), ['manifest-permission']);
    assert.deepEqual(codes(manifestProblems(base.replace('LAUNCHER', 'OTHER'))), ['manifest-launcher']);
    assert.deepEqual(codes(manifestProblems(base.replace('<application', '<application android:debuggable="true"'))), ['manifest-debuggable']);
    assert.deepEqual(codes(secretProblems(['release.jks', 'keystore.properties', 'app/build.gradle.kts'], { 'app/build.gradle.kts': 'storePassword = "x"' })), ['secret-file', 'secret-file', 'secret-gradle']);
  });
});
