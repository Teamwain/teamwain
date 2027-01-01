// T95f1 (#923), review round 2: nothing that sends the app is lost, files within the size limit end quickly, and usual recipes raise no false alarm. Sample values are put together at run time.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mobileLines } from '../index.mjs';
import { safeName, writtenSecrets } from '../words.mjs';
import { EAS, asked, codemagic, codes, look, secret, usual, workClock } from './helpers.mjs';

const words = (r) => mobileLines(r, 'cs').join('\n');
const eas = (x) => look({ 'eas.json': JSON.stringify(x) });
const lane = (body, more = {}) => look({ 'fastlane/Fastfile': `lane :go do\n${body}\nend\n`, ...more });
const step = (cmd) => codemagic(`workflows:\n  a:\n    name: A\n    scripts:\n      - flutter build appbundle\n      - script: |\n${cmd.split('\n').map((l) => `          ${l}`).join('\n')}\n`);
const flows = (r) => r.recipes[0].workflows;
const android = (r) => flows(r)[0].deliveries.filter((d) => d.platform === 'android').map((d) => [d.to, d.draft]);
const isUnsure = (r) => asked(r).includes('delivery') && codes(r, false).includes('noPerson');

describe('eas: a profile in `submit` without a build of the same name', () => {
  const DRAFT = { android: { track: 'internal', releaseStatus: 'draft' } };
  test('is said with its target and its warning', () => {
    const r = eas({ build: { production: {} }, submit: { production: DRAFT, store: { android: { track: 'production', releaseStatus: 'completed' } } } });
    assert.deepEqual(flows(r).map((w) => [w.id, w.deliveries.map((d) => [d.to, d.draft])]), [['production', [['internal', true]]], ['store', [['production', false]]]]);
    assert.deepEqual(r.warnings.filter((w) => w.code === 'noPerson').map((w) => [w.workflow, w.certain]), [['store', true]]);
    assert.match(words(r), /store: .*Google Play pro všechny/);
  });
  test('also when it is empty, or when the build of its name cannot be read', () => {
    assert.ok(isUnsure(eas({ build: { production: {} }, submit: { production: DRAFT, store: {} } })));
    const broken = eas({ build: { production: { extends: 'none' } }, submit: { production: { android: { track: 'production', releaseStatus: 'completed' } } } });
    assert.ok(asked(broken).includes('incomplete') && codes(broken, true).includes('noPerson'));
  });
  test('a broken `extends` in `submit` = we do not know; `inProgress` is no draft', () => {
    for (const id of ['production', 'store']) {
      const r = eas({ build: { production: {} }, submit: { production: DRAFT, [id]: { extends: 'none', ...DRAFT } } });
      assert.deepEqual(flows(r).find((w) => w.id === id).deliveries.map((d) => d.to), ['unknown'], id);
      assert.ok(isUnsure(r), id);
    }
    const link = eas({ build: { a: { distribution: 'internal' } }, submit: { a: { extends: 'none' } } });
    assert.deepEqual(flows(link)[0].deliveries.map((d) => d.to), ['link', 'unknown'], 'a known target does not hide it');
    const x = structuredClone(EAS);
    x.submit.production.android.releaseStatus = 'inProgress';
    assert.ok(codes(eas(x), true).includes('noPerson'));
  });
});

describe('fastlane: what is a draft', () => {
  test('the target of a promotion has a status of its own', () => {
    const promote = (more) => lane(`  supply(track: "beta", track_promote_to: "production", release_status: "draft"${more})`);
    const done = promote(', track_promote_release_status: "completed"');
    assert.deepEqual(android(done), [['open', true], ['production', false]]);
    assert.ok(codes(done, true).includes('noPerson'));
    assert.deepEqual(android(promote('')), [['open', true], ['production', null]]);
    assert.ok(codes(promote(''), false).includes('noPerson'));
    assert.deepEqual(android(promote(', track_promote_release_status: "draft"')), [['open', true], ['production', true]]);
  });
  test('`inProgress` is no draft', () => assert.ok(codes(lane('  supply(track: "production", release_status: "inProgress")'), true).includes('noPerson')));
  test('a note with quotes is no code', () => {
    for (const note of ['# was release_status: "draft"', '# don\'t: release_status: "draft"', '# "a" release_status: "draft"']) {
      assert.deepEqual(android(lane(`  supply(track: "production", ${note}\n    release_status: "completed")`)), [['production', false]], note);
    }
  });
  test('`#` inside a text and `#{…}` stay', () => {
    for (const text of ['"a # b"', '"a #{ENV["#"]} b"', "'a # b'", '"a #{ENV["X"]} # b"', '"a \\" # b"', '"#{x}"']) {
      assert.deepEqual(android(lane(`  supply(version_name: ${text}, track: "production", release_status: "draft")`)), [['production', true]], text);
    }
    assert.ok(isUnsure(lane('  sh("echo a # b; ci/go.sh")')));
  });
});

describe('a file within the size limit ends in 2 s', () => {
  const quick = (name, texts, check) => test(name, () => {
    const spent = workClock();
    const r = look(texts);
    words(r);
    assert.ok(spent() < 2000, `${spent()} ms`);
    check?.(r);
  });
  const blank = '\n'.repeat(290_000);
  const cut = (r) => assert.ok(asked(r).includes('incomplete'));
  quick('a lane of blank lines', { 'fastlane/Fastfile': `lane :a do\n  gym${blank}end\n` });
  quick('blank lines outside of the lanes', { 'fastlane/Fastfile': `lane :a do\n  gym\nend${blank}` });
  quick('a Deliverfile of blank lines', { 'fastlane/Fastfile': 'lane :a do\n  deliver\nend\n', 'fastlane/Deliverfile': blank });
  const vars = Array.from({ length: 4000 }, (_, i) => `  A${i}: x\n`).join('');
  const repeat = (line) => Array.from({ length: 1500 }, (_, i) => `  w${i}:\n${line}`).join('');
  quick('one mapping of variables in every workflow', { 'codemagic.yaml': `v: &v\n${vars}workflows:\n${repeat('    environment: { vars: *v }\n')}` }, cut);
  quick('one list of scripts in every workflow', { 'codemagic.yaml': `v: &v\n${Array.from({ length: 4000 }, () => '  - flutter build ipa --release\n').join('')}workflows:\n${repeat('    scripts: *v\n')}` }, cut);
  quick('lists of aliases of lists', { 'codemagic.yaml': `a0: &a0 [x, x]\n${Array.from({ length: 3000 }, (_, i) => `a${i + 1}: &a${i + 1} [*a${i}, *a${i}]\n`).join('')}workflows:\n  w:\n    scripts: *a3000\n` }, cut);
  const env = Object.fromEntries(Array.from({ length: 5000 }, (_, i) => [`A${i}`, 'x']));
  const many = (of) => Object.fromEntries(Array.from({ length: 4000 }, (_, i) => [`p${i}`, of]));
  quick('one `env` in every profile', { 'eas.json': JSON.stringify({ build: { base: { env }, ...many({ extends: 'base', env: { B: 'y' } }) } }) }, cut);
  quick('the same in `submit`', { 'eas.json': JSON.stringify({ build: {}, submit: { base: { android: env }, ...many({ extends: 'base', android: { B: 'y' } }) } }) }, cut);
  quick('JSON deeper than the stack', { 'eas.json': `{"build":{"a":${'['.repeat(100_000)}${']'.repeat(100_000)}}}` });
  test('a usual recipe is whole', () => assert.ok(!asked(codemagic(usual())).includes('incomplete') && !asked(eas(EAS)).includes('incomplete')));
});

describe('a usual recipe does not say "we do not know where"', () => {
  test('commands', () => {
    for (const c of ['flutter build appbundle --build-number=$(($LATEST + 1))', 'N=$(($(google-play get-latest-build-number --package-name "$P") + 1))', 'cd ./android && ./gradlew assembleRelease', 'cp -r ./assets ./build', '/usr/libexec/PlistBuddy -c "Set :CFBundleVersion 1" ios/Info.plist', '$PLIST_BUDDY -c "Print :X" a.plist', '"$PLIST_BUDDY" -c "Print :X" a.plist',
      'echo "make sure it works"', 'echo make sure', 'brew install make', 'gem install fastlane\nflutter pub get', 'source ~/.bashrc', '. "$HOME/.zshrc"']) {
      assert.ok(!asked(step(c)).includes('delivery') && !codes(step(c)).includes('noPerson'), c);
    }
  });
  test('actions of fastlane', () => {
    for (const c of ['update_fastlane', 'ensure_env_vars(env_vars: ["A"])', 'badge(dark: true)', 'increment_version_code', 'x = prompt(text: "Go?")', 'install_plugins', 'produce(app_name: "A")', 'UI.success("make it")', 'UI.message "make #{x}"']) assert.ok(!asked(lane(`  ${c}`)).includes('delivery'), c);
  });
  test('what may send the app is still seen next to them', () => {
    for (const c of ['npm run build', 'xcodebuild -exportArchive -archivePath a', 'echo "a" && make store', 'echo "$(bash ci/go.sh)"', 'echo `ci/go.sh`', 'echo "make store" | bash', 'brew install make; make store', 'gem install fastlane && fastlane release', 'source ~/.bashrc && ci/go.sh', 'source ./env.sh', 'cd ./x && ./go', 'sudo -E ./go', 'timeout 600 ./go', 'if ./go; then echo x; fi', '! ./go', 'bash -c "./go"', 'N=$(($(./count) + 1))', '$PLIST_BUDDY_X go', '/usr/local/PlistBuddyX/go',
      'curl -Ffile=@a.apk https://example.com', 'curl -sF file=@a.apk https://example.com', 'curl -sT a.apk https://example.com', 'rsync -a a.apk host:x', 'sftp host']) assert.ok(isUnsure(step(c)), c);
    for (const c of ['sh("./go")', 'sh(command: "./go")', 'sh(["./go"])', 'sh("./go", "x")', 'UI.success("#{sh("make store")}")', 'UI.success("ok"); sh("make store")', 'sh "rsync -a a host:x"']) assert.ok(isUnsure(lane(`  ${c}`)), c);
    assert.ok(!isUnsure(step('curl -sSLo flutter.zip https://example.com')) && !isUnsure(step('curl -oFlutter.zip https://example.com')), 'a download is no upload');
  });
});

describe('secrets: no alarm on usual values', () => {
  const NAMES = ['MyCompany-Production-iOS17', 'Android-Release-Build-V2-Internal'];
  test('names and settings', () => {
    for (const l of [`scheme: ${NAMES[0]}`, `name: ${NAMES[1]}`, 'CACHE_KEY: gradle-v1', 'PUBLIC_KEY: abcdef', 'PARTITION_KEY: tenant', 'TOKENIZER: bert', 'PASS_THROUGH: enabled', 'SECRETS_MANAGER_REGION: eu-west-1', 'echo "Missing token: please set"', 'keystore: release_keystore']) assert.deepEqual(writtenSecrets(l), [], l);
    for (const n of NAMES) assert.equal(safeName(n), n);
    const r = codemagic(usual().replace('Release both', NAMES[1]));
    assert.ok(!asked(r).includes('checkName') && r.proposal.service.checks.ios.name === NAMES[1]);
  });
  test('real ones next to them are still found', () => {
    const weak = ['hunter', 'two', '9'].join('');
    for (const l of [`SECRETS_MANAGER_TOKEN: ${weak}`, `PUBLIC_API_KEY: ${weak}`, `CACHE_KEY: ${secret('Zz')}`, `keystore: ${secret('Zz')}`, `echo "token: ${weak} x"`, `echo "password: abcdef" > a`, `TOKEN: abcdef`, `x: { a: b, token: abcdef }`]) assert.equal(writtenSecrets(l).length, 1, l);
  });
  test('random texts are not taken for words', () => {
    let seed = 7;
    const next = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
    const ABC = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    let missed = 0;
    let all = 0;
    for (let i = 0; i < 5000; i += 1) {
      const v = Array.from({ length: 32 }, () => ABC[next(64)]).join('');
      if (!/\d/.test(v) || /^-/.test(v)) continue;
      all += 1;
      if (safeName(v) !== null) missed += 1;
    }
    assert.ok(all > 4000 && missed / all < 0.005, `${missed} of ${all}`);
  });
  test('a password in an address and in `curl -u`', () => {
    const weak = ['hunter', 'two', '9'].join('');
    for (const l of [`git clone https://user:${weak}@example.com/x`, `curl -u user:${weak} https://example.com`, `curl -su "user:${weak}" https://example.com`, `curl --user user:${weak} https://example.com`]) {
      assert.deepEqual(writtenSecrets(l), [{ line: 1, name: null }], l);
      assert.equal(writtenSecrets(`sh('${l}')`, { code: true }).length, 1, l);
    }
    assert.deepEqual(writtenSecrets(`curl \\\n  -u user:${weak} \\\n  https://example.com`).map((f) => f.line), [2]);
    for (const l of ['git clone https://user:$TOKEN@example.com/x', 'https://user:${TOKEN}@example.com', 'https://example.com:8080/a@b', 'curl -u "$USER:$PASS" https://example.com', 'curl -u $USER:${PASS} x', 'docker run -u 1000:1000 x']) assert.deepEqual(writtenSecrets(l), [], l);
  });
});

test('an unsure warning is said to a person as "please check", a sure one is not', () => {
  const line = (r) => words(r).split('\n').find((l) => l.includes('aniž by to někdo schválil'));
  assert.match(line(lane('  supply(track: "production")')), /⚠️ Prosím ověřte: /);
  assert.doesNotMatch(line(lane('  supply(track: "production", release_status: "completed")')), /Prosím ověř/);
});

test('codemagic: a store in a shape we do not read is not known', () => {
  for (const [key, phone] of [['app_store_connect', 'ios'], ['google_play', 'android'], ['firebase', null]]) for (const v of ['[a]', 'x', 'true', '']) {
    const r = codemagic(`workflows:\n  a:\n    scripts: [flutter build ipa]\n    publishing:\n      ${key}: ${v}\n`);
    assert.deepEqual(flows(r)[0].deliveries, [{ platform: phone, to: 'unknown', draft: null, review: null }], `${key} ${v}`);
    assert.ok(isUnsure(r), key);
  }
});
