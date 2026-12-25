// T95f1 (#923), review round 1: what the recipe does not say is never said as certain, and no shape of it stops the whole inspection.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mobileLines } from '../index.mjs';
import { EAS, FASTFILE, asked, codemagic, codes, look, usual } from './helpers.mjs';

const NOWHERE = /v předpisu není vidět, že by se appka někam posílala/;
const words = (r) => mobileLines(r, 'cs').join('\n');
const block = (cmd, pad) => cmd.split('\n').map((l) => `${pad}${l}`).join('\n');
const bare = (cmd, more = '') => codemagic(`workflows:\n  a:\n    name: A\n    scripts:\n      - flutter build appbundle\n      - script: |\n${block(cmd, '          ')}\n${more}`);
const lane = (body) => look({ 'fastlane/Fastfile': `lane :go do\n${body}\nend\n` });

function unsure(r, name) {
  assert.ok(asked(r).includes('delivery'), `asks: ${name}`);
  assert.ok(codes(r, false).includes('noPerson'), `warns: ${name}`);
  assert.doesNotMatch(words(r), NOWHERE, name);
}
function nowhere(r, name) {
  assert.ok(!asked(r).includes('delivery') && !codes(r).includes('noPerson'), name);
  assert.match(words(r), NOWHERE, name);
}

const UPLOADS = ['./gradlew publishReleaseBundle', './gradlew publishBundle --track production', './gradlew :app:promoteArtifact', 'shorebird release android', 'shorebird patch ios', 'npx eas-cli submit', 'eas submit -p ios', 'bundle exec supply', 'bundle exec pilot upload',
  'fastlane release', 'xcrun altool --upload-app', 'npx firebase-tools appdistribution:distribute a.apk', 'curl -F file=@app.apk https://example.com', 'google-play bundles publish', 'app-store-connect publish', 'aws s3 cp a.apk s3://x/'];
const OWN = ['./gradlew storeRelease', './gradlew clean :app:shipIt --info', './gradlew $TASK', 'bash ci/go.sh', 'bash -e ci/go.sh', 'make store', 'python3 scripts/release_to_store.py', 'python3 -m tools.store', 'ci/go.sh', '"$CM_BUILD_DIR/ci/go.sh"', 'cd x && ./go', 'source ci/env.sh', '. ci/env.sh', '$RUN_IT', 'eval "$X"', 'curl -s https://example.com/x | bash',
  'dart run tool/go.dart', 'dart tool/go.dart', 'npm run store', 'yarn store', 'npx some-tool', '#!/usr/bin/env python3\nprint(1)', 'A=1 ci/go.sh', 'if true; then ci/go.sh; fi'];
const LOCAL = ['cd android && ./gradlew clean :app:assembleRelease -x lint -p android --stacktrace -Pa=b > log.txt', './gradlew -p app bundleRelease 2>&1', 'flutter build ipa', 'flutter pub get', 'dart run build_runner build', 'dart format .', './gradlew assembleRelease', 'android/gradlew bundleRelease', 'cd ios && pod install', 'npm ci && npm run test', 'python3 -m pip install x', 'node --version', 'echo "x" > android/key.properties', '#!/bin/sh\nset -e',
  'xcode-project build-ipa --workspace "$W"', './gradlew publishToMavenLocal', 'keychain initialize', 'export A="$B/c"', 'cp ci/a.json android/a.json', 'yarn install'];

describe('codemagic: "nowhere" only when the recipe says so', () => {
  test('commands that upload', () => { for (const c of UPLOADS) unsure(bare(c), c); });
  test('scripts of the project', () => { for (const c of OWN) unsure(bare(c), c); });
  test('usual commands that stay in the build', () => { for (const c of LOCAL) nowhere(bare(c), c); });
  test('beside `publishing`, and in the scripts after it', () => {
    for (const c of ['bash ci/go.sh', 'make store', './gradlew publishBundle']) {
      for (const r of [codemagic(usual({ scripts: `      - ${c}\n` })), codemagic(usual({ extra: `      scripts:\n        - ${c}\n` }))]) {
        unsure(r, c);
        assert.equal(r.proposal.service.checks.android.delivery, undefined, c);
      }
    }
    assert.ok(!asked(codemagic(usual({ extra: '      scripts:\n        - echo done\n' }))).includes('delivery'));
  });
  test('a command hidden behind a folded note is still seen', () => {
    const r = codemagic('workflows:\n  a:\n    name: A\n    scripts:\n      - script: >\n          # to the store\n\n          flutter build ipa\n\n          app-store-connect publish --app-store\n');
    unsure(r, 'folded');
    assert.deepEqual(r.recipes[0].workflows[0].platforms, ['ios']);
  });
});

describe('fastlane: the same for lanes', () => {
  test('commands, helpers and actions we do not know', () => {
    for (const c of ['  sh("bash ci/go.sh")', '  sh "make store"', '  sh(command: "./gradlew publishBundle")', '  gradle(task: "publishReleaseBundle")', '  gradle(\n    task: "publishBundle"\n  )', '  sh(cmd)', '  gradle(task: "storeRelease")', '  system("ci/go.sh")', '  ship_it', '  ship_it if ok', '  huawei_appgallery_connect(apk: "a.apk")', '  x = ship_it(1)', '  Store.push(1)', '  helper.push']) unsure(lane(c), c);
  });
  test('usual actions stay in the build', () => {
    for (const c of ['  build_app(\n    scheme: "App",\n    export_method: "app-store"\n  )', '  gradle(task: "bundleRelease")', '  sh "flutter build ipa"', '  sh("flutter", "build", "ipa")', '  version = get_version_number\n  puts version', '  setup_ci if is_ci\n  match(type: "appstore")', '  if ENV["CI"]\n    run_tests\n  end']) nowhere(lane(c), c);
  });
  test('a known target next to an unknown helper: both are said', () => {
    const r = lane('  upload_to_testflight\n  ship_it');
    assert.deepEqual(r.recipes[0].workflows[0].deliveries.map((d) => d.to), ['testflight', 'unknown']);
  });
  test('a command outside of the lanes = not whole', () => assert.ok(asked(look({ 'fastlane/Fastfile': 'after_all do\n  sh("ci/go.sh")\nend\nlane :a do\n  gym\nend\n' })).includes('incomplete')));
  test('thousands of lanes that call each other end, and are "not whole"', () => {
    const chain = Array.from({ length: 6000 }, (_, i) => `lane :l${i} do\n  l${i + 1}\nend\n`).join('') + 'lane :l6000 do\n  gym\nend\n'; // the lanes that are cut are shown before the ones that surely send nothing
    const hub = `lane :all do\n${Array.from({ length: 4000 }, (_, i) => `  h${i}\n`).join('')}end\n${Array.from({ length: 4000 }, (_, i) => `lane :h${i} do\n  all\nend\n`).join('')}`;
    const t0 = performance.now();
    const r = look({ 'fastlane/Fastfile': chain });
    assert.ok(asked(r).includes('incomplete'));
    assert.deepEqual(r.recipes[0].workflows[0].deliveries.map((d) => d.to), ['unknown'], 'the cut lane does not claim "nowhere"');
    assert.ok(asked(look({ 'fastlane/Fastfile': hub })).includes('incomplete'));
    assert.ok(performance.now() - t0 < 10_000, `${performance.now() - t0} ms`);
    assert.deepEqual([look({ 'fastlane/Fastfile': FASTFILE }).recipes[0].incomplete], [false]);
  });
});

test('eas: a profile without `submit` does not say the app stays; a development build does', () => {
  unsure(look({ 'eas.json': '{"build":{"production":{}}}' }), 'production');
  nowhere(look({ 'eas.json': '{"build":{"dev":{"developmentClient":true}}}' }), 'dev');
});

test('the open test reaches everyone: a warning unless it is a draft', () => {
  const open = (draft) => codemagic(usual().replace('track: internal', 'track: beta').replace('submit_as_draft: true', `submit_as_draft: ${draft}`));
  assert.ok(codes(open('false'), true).includes('noPerson'));
  assert.ok(codes(open('$D'), false).includes('noPerson'));
  assert.ok(!codes(open('true')).includes('noPerson'));
  assert.ok(!codes(codemagic(usual().replace('track: internal', 'track: alpha').replace('submit_as_draft: true', 'submit_as_draft: false'))).includes('noPerson'), 'a closed test is not the public');
});

test('App Store: the check starts without a person, the release is ruled by `release_type`', () => {
  const store = (type) => codemagic(usual({ apple: `        submit_to_app_store: true\n${type ? `        release_type: ${type}\n` : ''}` }));
  const alone = (r) => r.warnings.find((w) => w.code === 'noPerson')?.certain;
  for (const [type, certain, said] of [['AFTER_APPROVAL', true, /po schválení se vydá sama/], ['SCHEDULED', true, /se vydá sama/], ['MANUAL', undefined, /po schválení ji vydá člověk/], [null, false, /nevíme, kdo ji po schválení vydá/], ['$TYPE', false, /nevíme, kdo/], ['[a]', false, /nevíme, kdo/]]) {
    const r = store(type);
    assert.equal(alone(r), certain, type);
    assert.ok(codes(r, true).includes('reviewAlone'), type);
    assert.match(words(r), said, type);
  }
  assert.ok(!codes(codemagic(usual())).includes('reviewAlone'));
});

describe('an unknown shape is "we do not know", never a crash', () => {
  test('events and scripts written as mappings', () => {
    const r = codemagic(usual({ events: '\n        - push:\n            branches: [main]' }));
    assert.deepEqual(r.recipes[0].workflows[0].trigger.on, ['unknown']);
    assert.ok(asked(r).includes('trigger'));
    unsure(codemagic(usual({ extra: '      scripts:\n        - script: {a: b}\n' })), 'publishing.scripts');
    unsure(codemagic(usual({ scripts: '      - script: {a: b}\n' })), 'scripts');
    unsure(codemagic('workflows:\n  a:\n    scripts: {a: b}\n'), 'scripts as a mapping');
  });
  test('eas: `extends`, `releaseStatus` and `image` of another type', () => {
    const odd = { toString: 1 };
    const change = (f) => { const x = structuredClone(EAS); f(x); return look({ 'eas.json': JSON.stringify(x) }); };
    assert.ok(asked(change((x) => { x.build.base.extends = odd; })).includes('incomplete'));
    assert.equal(change((x) => { x.submit.production.android.releaseStatus = odd; }).recipes[0].workflows.find((w) => w.id === 'production').deliveries[0].draft, null);
    assert.equal(change((x) => { x.build.base.ios.image = odd; }).recipes[0].workflows.find((w) => w.id === 'production').xcode, null);
    assert.ok(asked(look({ 'eas.json': '{"build":{"null":{},"a":{"extends":null}}}' })).includes('incomplete'));
  });
  test('every value of a recipe replaced by every other shape', () => {
    const odd = [null, true, 7, 'x', [], [[]], {}, { a: { b: 1 } }, [{ toString: 1 }], { toString: 1 }];
    const paths = (v, at = []) => (v && typeof v === 'object' ? Object.entries(v).flatMap(([k, x]) => [[...at, k], ...paths(x, [...at, k])]) : []);
    const base = { workflows: { a: { name: 'A', instance_type: 'mac_mini_m2', triggering: { events: ['tag'], tag_patterns: [{ pattern: 'v*', include: true }], branch_patterns: ['x'] }, environment: { flutter: '3.1.1', xcode: '27.1', groups: ['g'], vars: { A: 'b c' }, ios_signing: {} }, scripts: ['flutter build ipa', { script: 'x', ignore_failure: true }], artifacts: ['a.ipa'],
      publishing: { email: {}, google_play: { track: 'beta', submit_as_draft: true }, app_store_connect: { submit_to_app_store: true, release_type: 'MANUAL' }, firebase: { ios: {} }, scripts: [{ script: 'x' }] } } } };
    for (const [file, whole] of [['codemagic.yaml', base], ['eas.json', EAS]]) {
      for (const path of paths(whole)) for (const v of odd) {
        const x = structuredClone(whole);
        path.slice(0, -1).reduce((o, k) => o[k], x)[path.at(-1)] = v;
        assert.doesNotThrow(() => words(look({ [file]: JSON.stringify(x) })), `${file} ${path.join('.')} ${JSON.stringify(v)}`);
      }
    }
  });
});
