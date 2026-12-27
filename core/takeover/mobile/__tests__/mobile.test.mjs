// T95f1 (#923): what is read from a recipe, what a person is warned about and asked, and that no value of a secret gets out.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { LANGUAGES, missingKeys, resetMissing } from '#core/i18n/index.mjs';
import { releaseSettings, settingsProblems } from '#core/mobile/settings.mjs';
import { mobileLines } from '../index.mjs';
import { writtenSecrets } from '../words.mjs';
import { EAS, FASTFILE, asked, codemagic, codes, look, secret, usual } from './helpers.mjs';

const flow = (r, id) => r.recipes.flatMap((x) => x.workflows).find((w) => w.id === id);
const to = (w) => w.deliveries.map((d) => [d.platform, d.to, d.draft, d.review]);
const eas = (change = (x) => x) => look({ 'eas.json': JSON.stringify(change(structuredClone(EAS))) });
const lane = (body, more = {}) => look({ 'fastlane/Fastfile': `lane :go do\n${body}\nend\n`, ...more });

describe('codemagic: the usual shape', () => {
  test('one workflow for both phones, started by a tag', () => {
    const r = codemagic(usual());
    const w = flow(r, 'release');
    assert.equal(w.line, 3);
    assert.deepEqual([w.name, w.trigger.on, w.platforms, w.buildNumber, w.xcode, r.recipes[0].separate], ['Release both', ['tag'], ['android', 'ios'], 'service', 27, false]);
    assert.deepEqual([w.groups, w.variables], [['store_keys', 'signing'], ['PACKAGE_NAME']]);
    assert.deepEqual(to(w), [['android', 'internal', true, null], ['ios', 'testflight', false, false]], 'a draft in the internal test and TestFlight without a check are two different things');
    assert.deepEqual(codes(r, true), ['shared', 'androidFirst', 'noTrial']);
    assert.deepEqual(asked(r), []);
  });
  test('the proposal fits core/mobile, is switched off and says what is missing', () => {
    const { proposal, missing } = codemagic(usual());
    assert.deepEqual(proposal, { enabled: false, platforms: ['android', 'ios'], tagPattern: 'v{version}-rc{n}', service: { app: { id: 34548, slug: 'codemagic-ci-cd' }, checks: { android: { name: 'Release both', delivery: 'draft' }, ios: { name: 'Release both', delivery: 'testers' } } } });
    assert.deepEqual(missing, ['versionFiles', 'tests']);
    assert.deepEqual(settingsProblems(releaseSettings({ mobile: { release: { ...proposal, enabled: true, versionFiles: ['pubspec.yaml'], tests: ['Tests'] } } })), []);
  });
  test('the pattern of the tag: another prefix is kept, an unclear one is asked about', () => {
    assert.equal(codemagic(usual({ tags: '"app-*"' })).proposal.tagPattern, 'app-{version}-rc{n}');
    for (const tags of ['"+([0-9]).*"', '"v1.0.0"', '$TAGS']) {
      const r = codemagic(usual({ tags }));
      assert.equal(r.proposal.tagPattern, undefined, tags);
      assert.ok(asked(r).includes('tag') && r.missing.includes('tagPattern'), tags);
    }
    const none = codemagic(usual({ tags: '"v*"\n          include: true\n        - pattern: "*-rc*"' }).replace(/("\*-rc\*"\n\s+)include: true/, '$1include: false'));
    assert.equal(none.proposal.tagPattern, undefined, 'our tag is excluded');
  });
  test('several workflows for one phone: a person picks', () => {
    const two = usual() + usual().split('workflows:\n')[1].replace('release:', 'other:');
    const r = codemagic(two);
    assert.deepEqual(r.questions.find((q) => q.code === 'whichWorkflow').items, ['release', 'other']);
    assert.deepEqual(r.proposal.service.checks, {});
  });
});

describe('codemagic: warnings', () => {
  test('a build on every change', () => {
    for (const events of ['[push]', '[tag, pull_request]', 'push']) assert.ok(codes(codemagic(usual({ events })), true).includes('everyChange'), events);
    assert.ok(codes(codemagic(usual({ events: '[$WHEN]' })), false).includes('everyChange'));
    assert.ok(!codes(codemagic(usual())).includes('everyChange'));
  });
  test('sending to the store without a person', () => {
    const live = usual().replace('track: internal', 'track: production');
    assert.ok(!codes(codemagic(live)).includes('noPerson'), 'a draft waits for a person');
    assert.ok(codes(codemagic(live.replace('submit_as_draft: true', 'submit_as_draft: false')), true).includes('noPerson'));
    assert.ok(codes(codemagic(live.replace('        submit_as_draft: true\n', '')), true).includes('noPerson'), 'missing = not a draft');
    assert.ok(!codes(codemagic(live.replace('submit_as_draft: true', 'changes_not_sent_for_review: true'))).includes('noPerson'));
  });
  test('a variable is not known: said as "look" and asked, never as certain', () => {
    for (const [from, into] of [['submit_as_draft: true', 'submit_as_draft: $DRAFT'], ['track: internal', 'track: $TRACK'], ['track: internal', 'track: internal\n        # x']]) {
      const r = codemagic(usual().replace(from, into).replace('submit_as_draft: true', into.includes('TRACK') ? 'submit_as_draft: false' : 'submit_as_draft: true'));
      assert.equal(asked(r).includes('delivery'), into.includes('$'), into);
      assert.ok(!codes(r, true).includes('noPerson'));
      if (into.includes('$')) assert.equal(r.proposal.service.checks.android.delivery, undefined);
    }
    const store = codemagic(usual({ apple: '        submit_to_app_store: $GO\n' }));
    assert.ok(codes(store, false).includes('noPerson') && !codes(store, true).includes('noPerson'));
  });
  test('GOOGLE_PLAY_TRACK wins over the track in the file', () => {
    const r = codemagic(usual({ environment: '        GOOGLE_PLAY_TRACK: production\n' }).replace('submit_as_draft: true', 'submit_as_draft: false'));
    assert.equal(flow(r, 'release').deliveries[0].to, 'production');
    assert.ok(codes(r, true).includes('noPerson'));
  });
  test('an unknown way out of the service is asked about', () => {
    for (const more of [{ extra: '      partner_center:\n        store_id: x\n' }, { scripts: '      - fastlane release\n' }, { scripts: '      - ./ci/upload-app.sh\n' }, { extra: '      scripts:\n        - eas submit\n' }]) {
      const r = codemagic(usual(more));
      assert.ok(asked(r).includes('delivery'), JSON.stringify(more));
      assert.ok(codes(r, false).includes('noPerson'));
      assert.equal(r.proposal.service.checks.ios.delivery, undefined);
    }
  });
  test('versions that move, order on a small machine, tests', () => {
    const items = (o) => codemagic(usual(o)).warnings.find((w) => w.code === 'unpinned')?.items;
    assert.deepEqual([items({ flutter: 'stable' }), items({ xcode: 'latest' }), items({ xcode: '27' }), items({ flutter: 'fvm' }), items()], [['flutter'], ['xcode'], ['xcode'], undefined, undefined]);
    assert.ok(!codes(codemagic(usual({ machine: 'mac_studio_m4' }))).includes('androidFirst'));
    assert.ok(codes(codemagic(usual({ machine: '$SIZE' })), false).includes('androidFirst'));
    assert.ok(!codes(codemagic(usual({ scripts: '      - flutter test integration_test\n' }))).includes('noTrial'));
    assert.ok(codes(codemagic(usual({ scripts: '      - bash ci/try.sh\n' })), false).includes('noTrial'), 'a script of the project may try it');
    const ignored = codemagic(usual().replace('- flutter test', '- name: T\n        script: flutter test\n        ignore_failure: true'));
    assert.ok(codes(ignored, true).includes('testsIgnored') && !codes(ignored).includes('noTests'), 'it runs, but it stops nothing');
  });
  test('deadlines: an old Xcode is certain, an unknown one is to be looked at, a new one is silent', () => {
    const ios = (o, now = new Date('2027-03-01')) => look({ 'codemagic.yaml': usual(o) }, now).warnings.filter((w) => w.code === 'deadline' && w.platform === 'ios').map((w) => w.certain);
    assert.deepEqual([ios(), ios({ xcode: '"26.1"' }), ios({ xcode: 'latest' })], [[], [true], [false]]);
    assert.ok(codemagic(usual()).warnings.filter((w) => w.platform === 'android').every((w) => w.certain === false));
    assert.ok(!codes(look({ 'codemagic.yaml': usual() }, null)).includes('deadline'));
  });
  test('anchors: the values behind them count', () => {
    const r = codemagic(`x: &t\n  events: [push]\nworkflows:\n  a: &a\n    name: A\n    triggering: *t\n    environment: &e { flutter: stable }\n    scripts: [flutter build apk]\n  b:\n    <<: *a\n    name: B\n    environment: { <<x: 1 }\n`);
    assert.deepEqual(r.recipes[0].workflows.map((w) => [w.name, w.trigger.on, w.platforms]), [['A', ['branch'], ['android']], ['B', ['branch'], ['android']]]);
  });
});

describe('eas.json', () => {
  test('profiles with `extends`; what the file does not say is asked', () => {
    const r = eas();
    const w = flow(r, 'production');
    assert.deepEqual([w.variables, w.groups, w.buildNumber, w.xcode, w.trigger.on, r.recipes[0].separate], [['API_URL', 'STAGE'], ['production'], 'service', 26, ['unknown'], true]);
    assert.deepEqual(to(w), [['android', 'production', false, null], ['ios', 'testflight', false, null]]);
    assert.ok(codes(r, true).includes('noPerson') && !codes(r).includes('shared'));
    assert.ok(codes(r, false).includes('everyChange'));
    assert.deepEqual(flow(r, 'preview').platforms, [], 'the profile does not say which phone');
    assert.deepEqual(flow(eas((x) => { x.build.preview.ios = { simulator: true }; return x; }), 'preview').platforms, [], 'one named phone does not say the other is not built');
    assert.ok(['trigger', 'platform'].every((c) => asked(r).includes(c)));
    assert.ok(r.missing.includes('app') && r.missing.includes('checks'));
  });
  test('the default track, a draft, a missing status, local numbers, a broken `extends`', () => {
    const android = (a) => to(flow(eas((x) => { x.submit.production.android = a; return x; }), 'production'))[0];
    assert.deepEqual([android({}), android({ track: 'production', releaseStatus: 'draft' })], [['android', 'internal', null, null], ['android', 'production', true, null]]);
    assert.ok(codes(eas((x) => { x.submit.production.android = { track: 'production' }; return x; }), false).includes('noPerson'));
    assert.equal(flow(eas((x) => { x.cli.appVersionSource = 'local'; return x; }), 'production').buildNumber, 'project');
    assert.ok(asked(eas((x) => { x.build.base.extends = 'production'; return x; })).includes('incomplete'));
  });
});

describe('fastlane', () => {
  test('lanes of both phones, a called lane, a note is no code', () => {
    const r = look({ 'fastlane/Fastfile': FASTFILE });
    const got = r.recipes[0].workflows.map((w) => [w.name, w.platforms, to(w), w.buildNumber]);
    assert.deepEqual(got, [
      ['beta', ['ios'], [['ios', 'testflight', false, null]], 'service'], ['release', ['ios'], [['ios', 'app-store', null, true]], 'unknown'],
      ['beta', ['android'], [['android', 'internal', true, null]], 'unknown'], ['release', ['android'], [['android', 'unknown', null, null]], 'unknown'],
    ]);
    assert.deepEqual(r.recipes[0].workflows[0].variables, ['APPLE_KEY_PATH']);
    assert.deepEqual(r.warnings.filter((w) => w.code === 'noPerson').map((w) => [w.line, w.certain]), [[16, false], [26, false]]);
    assert.deepEqual([r.recipes[0].separate, r.recipes[0].incomplete], [true, false]);
    assert.ok(asked(r).includes('trigger'));
  });
  test('the Deliverfile decides when the lane is silent; missing options stay unknown', () => {
    const sure = (r) => r.warnings.find((w) => w.code === 'noPerson')?.certain;
    const sent = (r) => r.warnings.find((w) => w.code === 'reviewAlone')?.certain;
    assert.deepEqual([sure(lane('  upload_to_app_store')), sent(lane('  upload_to_app_store'))], [false, false]);
    for (const [more, alone] of [['', false], [', automatic_release: true', true], [', automatic_release: false', undefined], [', automatic_release: x', false], [', auto_release_date: 1', true]]) {
      const r = lane(`  deliver(submit_for_review: true${more})`);
      assert.deepEqual([sure(r), sent(r)], [alone, true], more);
    }
    assert.equal(sent(lane('  upload_to_app_store', { 'fastlane/Deliverfile': 'submit_for_review(true)\n' })), true);
    assert.equal(sent(lane('  upload_to_app_store', { 'fastlane/Deliverfile': 'submit_for_review false\n' })), undefined);
    assert.equal(sure(lane('  supply(track: "production", release_status: "completed")')), true);
    assert.equal(sure(lane('  supply(track: "internal", track_promote_to: "production", release_status: "completed")')), false, 'the promoted one has a status of its own');
    assert.equal(sure(lane('  supply(track: "internal", track_promote_to: "production", track_promote_release_status: "completed")')), true);
    assert.equal(sure(lane('  supply')), false);
    assert.equal(sure(lane('  supply(track: "production", validate_only: true)')), undefined);
  });
  test('code elsewhere and an unclosed lane = not whole', () => {
    for (const text of ['import "../other"\nlane :a do\nend\n', 'lane :a do\n  gym\n', 'before_all do\n  deliver\nend\nlane :a do\nend\n', 'puts 1\n']) assert.ok(asked(look({ 'fastlane/Fastfile': text })).includes('incomplete'), text);
  });
});

describe('damaged, huge and repeated files', () => {
  test('a damaged file is a question with a line, nothing is made up from it', () => {
    const r = codemagic(`${usual()}   broken: [\n`);
    assert.deepEqual([r.recipes[0].problem, r.recipes[0].workflows, r.proposal, r.warnings], ['unreadable', [], null, []]);
    assert.match(r.questions[0].items[0], /^codemagic\.yaml:\d+$/);
    for (const texts of [{ 'eas.json': '{"build":' }, { 'eas.json': '[]' }, { 'codemagic.yaml': undefined }]) assert.deepEqual(asked(look(texts)), ['unreadable']);
    assert.deepEqual(asked(codemagic('other: 1\n')), ['incomplete']);
  });
  test('a huge file is not read', () => {
    let reads = 0;
    const r = (size) => { const files = ['codemagic.yaml', 'eas.json', 'fastlane/Fastfile']; return { files, size: () => size, read: () => { reads += 1; return 'x'.repeat(400_000); } }; };
    const run = (o) => look({}) && import('../index.mjs').then((m) => m.takeoverMobile(o));
    return run(r(5_000_000)).then((big) => { assert.equal(reads, 0); assert.deepEqual(big.recipes.map((x) => x.problem), ['tooBig', 'tooBig', 'tooBig']); return run(r(undefined)); })
      .then((big) => assert.ok(big.recipes.every((x) => x.problem === 'tooBig')));
  });
  test('two recipes: a person says which one is used; fastlane beside a service is only its tool', () => {
    const two = look({ 'codemagic.yaml': usual(), 'eas.json': JSON.stringify(EAS) });
    assert.ok(asked(two).includes('severalRecipes') && two.proposal === null);
    assert.equal(look({ 'codemagic.yaml': usual(), 'ios/fastlane/Fastfile': FASTFILE }).proposal.tagPattern, 'v{version}-rc{n}');
    assert.deepEqual([look({ 'vendor/x/eas.json': '{}' }).found, look({ 'a.txt': '' }).found], [false, false]);
  });
});

describe('secrets', () => {
  const S = secret('Zz');
  const gh = ['gh', 'p_', 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8'].join('');
  const everything = (r) => [JSON.stringify(r), ...LANGUAGES.map((l) => mobileLines(r, l).join('\n'))].join('\n');
  test('a value written in the file is a finding with a place, and never gets out', () => {
    const cases = [
      [{ 'codemagic.yaml': usual({ environment: `        STORE_PASSWORD: ${S}\n` }) }, 'STORE_PASSWORD'],
      [{ 'codemagic.yaml': usual({ environment: `        PLAIN: ${S}\n` }) }, 'PLAIN'],
      [{ 'codemagic.yaml': usual({ scripts: `      - export API_TOKEN=${S} && run\n` }) }, 'API_TOKEN'],
      [{ 'codemagic.yaml': usual({ scripts: `      - script: API_TOKEN=${S} run\n` }) }, 'API_TOKEN'],
      [{ 'codemagic.yaml': `k: &k ${S}\n${usual({ environment: '        MY_SECRET: *k\n' })}` }, 'MY_SECRET'],
      [{ 'codemagic.yaml': usual({ environment: `        MY_SECRET: |\n          ${S}\n` }) }, 'MY_SECRET'],
      [{ 'codemagic.yaml': `${usual({ environment: `        STORE_PASSWORD: ${S}\n` })} broken: [\n` }, 'STORE_PASSWORD'],
      [{ 'eas.json': JSON.stringify({ build: { p: { env: { AUTH_TOKEN: S } } } }, null, 2) }, 'AUTH_TOKEN'],
      [{ 'fastlane/Fastfile': `lane :a do\n  match(password: "${S}")\nend\n` }, 'password'],
    ];
    for (const [texts, name] of cases) {
      const r = look(texts);
      const [file] = Object.keys(texts);
      const line = texts[file].split('\n').findIndex((l) => l.includes(S)) + 1;
      assert.deepEqual(r.secrets, [{ file, line, name }], `${file} ${name}`);
      assert.ok(!everything(r).includes(S), `${file} ${name}`);
    }
  });
  test('a secret in a name, a group or a pattern does not get out either', () => {
    const r = codemagic(usual({ tags: `"${gh}*"` }).replace('Release both', `Release ${gh}`).replace('store_keys', gh).replace('  release:', `  ${gh}:`).replace('PACKAGE_NAME: com', `${S}: com`));
    assert.ok(![gh, S].some((x) => everything(r).includes(x)));
    assert.ok(asked(r).includes('checkName'));
    assert.ok(r.secrets.length > 0);
    assert.ok(!everything(codemagic(usual({ tags: gh, events: `[${gh}]`, machine: gh, flutter: gh, xcode: gh }))).includes(gh));
    assert.ok(!everything(look({ 'eas.json': JSON.stringify({ build: { [gh]: { extends: gh, environment: gh }, [S]: { env: { [S]: S } } } }) })).includes(gh));
  });
  test('a reference is not a value', () => {
    for (const l of ['API_KEY: $API_KEY', 'PASSWORD: Encrypted(abcdef123456)', 'api_key_path: keys/a.json', 'TOKEN: ""', 'echo "storePassword=$CM_KEYSTORE_PASSWORD"', '# the password: see the wiki', 'cancel_token: true', 'export TOKEN="$(cat x)"', 'KEY_ALIAS: upload']) assert.deepEqual(writtenSecrets(l), [], l);
    for (const l of ['password: ENV["P"]', 'api_key: api_key', 'token: options[:token]', 'password: "#{ENV[\'P\']}"']) assert.deepEqual(writtenSecrets(l, { code: true }), [], l);
  });
  test('hostile lines end quickly', () => {
    const t0 = performance.now();
    for (const x of ['a: '.repeat(90_000), 'token= '.repeat(40_000), 'a='.repeat(140_000), `${'&a '.repeat(90_000)}`, `${' '.repeat(290_000)}x`]) { writtenSecrets(x); look({ 'codemagic.yaml': x, 'fastlane/Fastfile': x, 'eas.json': x }); }
    look({ 'fastlane/Fastfile': `lane :a do\n${'  deliver(\n'.repeat(20_000)}end\n` });
    assert.ok(performance.now() - t0 < 5000, `${performance.now() - t0} ms`);
  });
});

test('the words for a person: every key exists in all languages, control characters do not reach the terminal', () => {
  resetMissing();
  const samples = [{}, { 'codemagic.yaml': usual({ events: '[push, pull_request, x]', apple: '        submit_to_app_store: true\n', extra: '      other: 1\n', flutter: 'beta', xcode: '"25.1"' }) }, { 'eas.json': JSON.stringify(EAS) }, { 'fastlane/Fastfile': FASTFILE },
    { 'codemagic.yaml': usual({ environment: `        A_TOKEN: ${secret('y')}\n` }), 'eas.json': '{' }, { 'codemagic.yaml': 'workflows:\n  a:\n    name: "x\\r"\n    when: x\n    scripts: [flutter build ipa]\n    triggering: { events: [tag] }\n' }, { 'a\u001b[31m/eas.json': '{' }];
  for (const l of LANGUAGES) {
    for (const s of samples) for (const line of mobileLines(look(s, new Date('2027-03-01')), l)) assert.doesNotMatch(line, /[\p{Cc}\p{Cf}]|undefined|mobile\.|\{(?!version|n\})\w+\}/u, line);
  }
  assert.deepEqual(missingKeys(), []);
  assert.match(mobileLines(codemagic(usual()), 'cs').join('\n'), /interní test v Google Play \(jako koncept, vydá ho člověk\); iPhone: TestFlight \(neposílá se ke kontrole Applu\)/);
});
