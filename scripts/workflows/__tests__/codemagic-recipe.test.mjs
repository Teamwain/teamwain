// T95c3 (#927): the recipe of the phone builds in the Flutter starter (`codemagic.yaml`): two release workflows apart, the first Android build by hand, exact versions, only a tag starts them, nothing goes to a store.
// Every rule is one function over the text, so the mutations below run through exactly the check the shipped file passes.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { recipeProblems } from '#adapters/build-codemagic/lib/recipe.mjs';

const STARTER = fileURLToPath(new URL('../../../templates/starter-app/flutter', import.meta.url));
const TEXT = readFileSync(join(STARTER, 'codemagic.yaml'), 'utf8');
const RELEASES = { 'android-release': 'google_play', 'ios-release': 'app_store_connect' };
const GUARD = 'node scripts/release-guard.mjs';

function problems(text) {
  const out = recipeProblems(text).map((p) => p.code);
  const { workflows } = parse(text, { merge: true });
  const need = (ok, code) => { if (!ok) out.push(code); };
  need(Object.keys(workflows).join() === 'android-first,android-release,ios-release,ios-simulator', 'workflows');
  // the names `release-guard.mjs files` asks for in its first step: without them the build stops at once
  const named = (id, vars) => need(Object.entries(vars).every(([name, value]) => workflows[id].environment.vars?.[name] === value), 'app-names');
  named('android-first', { ANDROID_PACKAGE: 'SET-ANDROID-PACKAGE' });
  named('android-release', { ANDROID_PACKAGE: 'SET-ANDROID-PACKAGE' });
  named('ios-release', { IOS_BUNDLE_ID: 'SET-IOS-BUNDLE-ID', APP_STORE_APPLE_ID: 'SET-APPLE-APP-ID' });
  for (const [id, wf] of Object.entries(workflows)) {
    const runs = wf.scripts.map((s) => s.script);
    const tests = runs.filter((r) => r.includes(`${GUARD} tests `));
    need(tests.length >= 1 && tests.every((r) => /--min (?:[1-9]|"\$TRIAL_MIN_TESTS")/.test(r) && /--minutes \S/.test(r) && / -- /.test(r)), 'tests-uncounted');
    need(wf.scripts.every((s) => !s.ignore_failure), 'failure-ignored');
    need(runs.filter((r) => r.trim().includes('\n')).every((r) => r.startsWith('#!/usr/bin/env bash\nset -euo pipefail\n')), 'script-not-strict');
    if (!Object.hasOwn(RELEASES, id)) { need(!wf.triggering && !wf.publishing, 'not-manual'); continue; }
    need(JSON.stringify(wf.triggering) === '{"events":["tag"],"tag_patterns":[{"pattern":"v*","include":true}]}', 'trigger');
    need(Object.keys(wf.publishing).join() === RELEASES[id], 'publishing');
    const at = (s) => runs.findIndex((r) => r.includes(s));
    const platform = id.split('-')[0];
    const build = at('flutter build ');
    need(at(`${GUARD} files ${platform}`) === 0 && at('flutter test') < build, 'order');
    // the number is a variable first: inside `echo "$(...)"` a failed command would not stop the script
    const number = runs.findIndex((r) => r.endsWith(`\nNUMBER="$(${GUARD} build-number ${platform})"\necho "BUILD_NUMBER=$NUMBER" >> "$CM_ENV"\n`));
    need(number > 0 && number < build, 'number-unchecked');
    need(runs[build].includes('--build-number="$BUILD_NUMBER"'), 'build-number');
    need(at('$TRIAL_COMMAND') === runs.length - 1, 'trial-not-last');
    need(/TRIAL_MINUTES/.test(runs.at(-1)) && wf.environment.vars.TRIAL_COMMAND === '' && Number(wf.environment.vars.TRIAL_MIN_TESTS) >= 1, 'trial');
  }
  const first = workflows['android-first'];
  const firstRuns = first.scripts.map((s) => s.script);
  need(firstRuns[0] === `${GUARD} files android` && firstRuns.at(-1) === 'flutter build appbundle --release --build-number=1' && first.environment.android_signing?.length === 1, 'first');
  need(!first.environment.groups && first.artifacts.includes('build/app/outputs/bundle/release/*.aab'), 'first');
  const { google_play: google } = workflows['android-release'].publishing;
  const { app_store_connect: apple } = workflows['ios-release'].publishing;
  need(google?.track === 'internal' && google.submit_as_draft === true, 'store');
  need(apple?.submit_to_testflight === false && apple.submit_to_app_store === false, 'store');
  need(google?.credentials === '$GOOGLE_PLAY_SERVICE_ACCOUNT_CREDENTIALS' && apple?.auth === 'integration', 'secret');
  need(!/-----BEGIN|\bghp_|\bsk-|AIza|(?:password|token|secret|api_key)["']?\s*[:=]\s*["']?[^\s"'$]{8,}/i.test(text), 'secret');
  // names of an app: only placeholders, and `com.example.app` in a comment
  const { app } = parse(text).definitions;
  need(app.length === 5 && app.every((v) => /^SET-[A-Z-]+$/.test(v)), 'name');
  need((text.match(/\b(?:com|cz|de|io|net|org|eu|app)\.[a-z0-9_]+(?:\.[a-z0-9_]+)+/g) ?? []).every((n) => n === 'com.example.app'), 'name');
  return [...new Set(out)];
}

/** A change of the text; it must really change something. */
const mutant = (from, to) => { const t = TEXT.replace(from, to); assert.notEqual(t, TEXT, `the mutation did nothing: ${from}`); return t; };

describe('codemagic.yaml of the Flutter starter', () => {
  test('the shipped file passes every rule', () => assert.deepEqual(problems(TEXT), []));

  test('one source of versions: Flutter as in the GitHub build, the store tools as the guard reads them, each number written once', () => {
    const { versions } = parse(TEXT).definitions;
    const flutter = parse(readFileSync(join(STARTER, '..', '..', 'workflows', 'app-build.yml'), 'utf8')).jobs.flutter.env.FLUTTER_VERSION;
    assert.equal(versions[0], flutter);
    assert.ok(readFileSync(join(STARTER, 'scripts', 'release-guard.mjs'), 'utf8').includes(`codemagic-cli-tools ${versions.at(-1)}`), 'the texts of the store tools were read in this version');
    for (const v of versions) assert.equal(TEXT.split('\n').filter((l) => l.replace(/#.*$/, '').match(new RegExp(`(?<![\\d.])${String(v).replaceAll('.', '\\.')}(?![\\d.])`))).length, 1, String(v));
  });

  const NUMBER = (p) => `NUMBER="$(node scripts/release-guard.mjs build-number ${p})"\n          echo "BUILD_NUMBER=$NUMBER" >> "$CM_ENV"`;
  const MUTATIONS = [
    ['the stop of an unreadable store is swallowed', NUMBER('android'), 'echo "BUILD_NUMBER=$(node scripts/release-guard.mjs build-number android)" >> "$CM_ENV"', 'number-unchecked'],
    ['Android asks the store of the iPhone', NUMBER('android'), NUMBER('ios'), 'number-unchecked'],
    ['the first build starts by a tag', '    name: Android first build (nothing is uploaded)\n', '    name: Android first build\n    triggering: *release_trigger\n', 'not-manual'],
    ['the first build uploads', '    name: Android first build (nothing is uploaded)\n', '    name: Android first build\n    publishing:\n      google_play:\n        track: internal\n', 'not-manual'],
    ['the first build does not know the package', '      vars:\n        ANDROID_PACKAGE: *android_package\n    scripts:', '    scripts:', 'app-names'],
    ['the Android release does not know the package', /(  android-release:\n[\s\S]*?)        ANDROID_PACKAGE: \*android_package\n/, '$1', 'app-names'],
    ['the iPhone release gets the Android name', 'IOS_BUNDLE_ID: *ios_bundle_id', 'IOS_BUNDLE_ID: *android_package', 'app-names'],
    ['a version "latest"', '&xcode "27.2"', '&xcode latest', 'unpinned'],
    ['a version that moves (stable channel)', '&flutter 3.50.3', '&flutter stable', 'unpinned'],
    ['a build on every push', '    events:\n      - tag\n', '    events:\n      - tag\n      - push\n', 'every-change'],
    ['a build on a pull request', '    events:\n      - tag\n', '    events: [pull_request]\n', 'every-change'],
    ['any tag starts it', 'pattern: "v*"', 'pattern: "*"', 'trigger'],
    ['sent to the App Store', 'submit_to_app_store: false', 'submit_to_app_store: true', 'store'],
    ['sent to the beta review', 'submit_to_testflight: false', 'submit_to_testflight: true', 'store'],
    ['Google Play production', 'track: internal', 'track: production', 'store'],
    ['Google Play without the draft', 'submit_as_draft: true', 'submit_as_draft: false', 'store'],
    ['zero tests are enough', '--min 1 ', '--min 0 ', 'tests-uncounted'],
    ['the tests run without the count', /script: node scripts\/release-guard\.mjs tests .* -- flutter test.*/, 'script: flutter test', 'tests-uncounted'],
    ['a failure is ignored', 'name: Run tests\n', 'name: Run tests\n      ignore_failure: true\n', 'failure-ignored'],
    ['one workflow for both', 'script: flutter build appbundle --release --build-number="$BUILD_NUMBER"', 'script: flutter build appbundle --build-number="$BUILD_NUMBER" && flutter build ipa', 'shared'],
    ['only the shared workflow is left', '  ios-release:\n', '  both-release:\n', 'workflows'],
    ['a key in the file', 'credentials: $GOOGLE_PLAY_SERVICE_ACCOUNT_CREDENTIALS', 'credentials: made-up-value-of-a-key', 'secret'],
    ['a real name of an app', '&android_package SET-ANDROID-PACKAGE', '&android_package org.someone.shop', 'name'],
  ];
  for (const [what, from, to, code] of MUTATIONS) {
    test(`mutation: ${what} -> ${code}`, () => {
      let found;
      try { found = problems(mutant(from, to)); } catch (e) { if (e.code === 'ERR_ASSERTION') throw e; found = ['workflows']; } // a workflow that is not there cannot be read further
      assert.ok(found.includes(code), found.join());
    });
  }
});
