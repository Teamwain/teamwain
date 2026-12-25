// T95f1 (#923), review round 1: values of secrets written in a recipe are found, references are not, and none gets out. Sample values are put together at run time.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { LANGUAGES } from '#core/i18n/index.mjs';
import { mobileLines } from '../index.mjs';
import { writtenSecrets } from '../words.mjs';
import { FASTFILE, codemagic, look, secret, usual } from './helpers.mjs';

const weak = ['hunter', 'two', '9'].join('');
const base64 = ['/u3+7QAAAAIAAAAB', 'AAAAAQAGdXBsb2Fk/AAABi+x', 'Qw=='].join('');
const names = (text, o) => writtenSecrets(text, o).map((f) => [f.line, f.name]);

test('a tag or a branch written as plain text goes out only when it is no secret', () => {
  const S = secret('Zz');
  const gh = ['gh', 'p_', 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8'].join('');
  for (const v of [S, gh, `${S}*`]) for (const key of ['tag_patterns', 'branch_patterns']) for (const shape of [`["${v}"]`, `[{pattern: "${v}"}]`]) {
    const r = codemagic(`workflows:\n  a:\n    name: A\n    triggering:\n      events: [tag]\n      ${key}: ${shape}\n    scripts: [flutter build ipa]\n`);
    assert.ok(![JSON.stringify(r), ...LANGUAGES.map((l) => mobileLines(r, l).join('\n'))].join('\n').includes(v), `${key} ${shape.slice(0, 4)}`);
  }
  const plain = codemagic('workflows:\n  a:\n    triggering:\n      events: [tag]\n      tag_patterns: ["v*"]\n');
  assert.deepEqual(plain.recipes[0].workflows[0].trigger.tags, [{ pattern: 'v*', include: true }]);
});

describe('values that are written in the file', () => {
  test('names and values', () => {
    for (const [name, value] of [['STORE_PASS', weak], ['storePass', weak], ['KEY_PASS', weak], ['PASSWORD_PROD', weak], ['KEYSTORE_B64', base64], ['KEYSTORE_BASE64', base64], ['SLACK_WEBHOOK', ['https://hooks.slack', 'com/services/T0/B0/x'].join('.')], ['SLACK_WEBHOOK_URL', 'https://example.com/hook'],
      ['PASSWORD', `"$${weak}!"`], ['PASSWORD', `'{${weak}}def'`], ['API_KEY_PROD', weak]]) assert.deepEqual(names(`x: 1\n  ${name}: ${value}\n`), [[2, name]], name);
  });
  test('on the lines below', () => {
    assert.deepEqual(names(`a:\n  API_TOKEN:\n    ${weak}\n`), [[3, 'API_TOKEN']]);
    assert.deepEqual(names(`a:\n  API_TOKEN: # note\n\n    "${weak}"\n`), [[4, 'API_TOKEN']]);
    for (const head of ['|', '>-', '|2', '|2-', '|+']) assert.deepEqual(names(`a:\n  API_TOKEN: ${head}\n    ${weak}\n`), [[3, 'API_TOKEN']], head);
    for (const text of ['a:\n  API_TOKEN:\n    $X\n', 'a:\n  API_TOKEN:\n  OTHER: abcdef\n', 'keystore:\n  path: abcdef\n', 'a:\n  API_TOKEN:\n    - item\n']) assert.deepEqual(names(text), [], text);
  });
  test('switches and headers', () => {
    for (const [line, name] of [[`tool --password ${weak}`, 'password'], [`keytool -storepass ${weak} -v`, 'storepass'], [`tool --api-key=${weak}`, 'api_key'], [`curl -H "Authorization: Bearer ${weak}"`, 'Authorization'], [`Authorization: Bearer ${weak}`, 'Authorization']]) assert.deepEqual(names(line), [[1, name]], name);
  });
  test('Ruby', () => {
    for (const [line, name] of [[`key_content: "${weak}"`, 'key_content'], [`git_basic_authorization: "${weak}"`, 'git_basic_authorization'], [`ENV["MATCH_PASSWORD"] ||= "${weak}"`, 'MATCH_PASSWORD'], [`ENV['MATCH_PASSWORD'] = '${weak}'`, 'MATCH_PASSWORD'], [`x = ENV.fetch("API_TOKEN", "${weak}")`, 'API_TOKEN'], [`sh("tool --password ${weak}")`, 'password']]) assert.deepEqual(names(`  ${line}`, { code: true }), [[1, name]], name);
  });
});

test('references, paths and properties of a secret are not values', () => {
  for (const l of ['STORE_PASS: $STORE_PASS', 'STORE_PASS: "$CM_STORE_PASS"', 'STORE_PASS: "${CM_STORE_PASS}"', "KEY_PASS: 'Encrypted(abcdefgh)'", 'KEYSTORE: android/release.jks', 'KEYSTORE: /tmp/keystore', 'KEYSTORE_PATH: abcdefgh', 'tool --password $PASS', 'tool --password "$PASS" -v', 'tool --password-stdin abcd', 'tool --token-file abcdef', 'tool --password --verbose',
    'keytool -storepass "$(cat x)"', 'curl -H "Authorization: Bearer $TOKEN"', 'Authorization: Bearer ${TOKEN}', 'SLACK_WEBHOOK: $HOOK', '"credentialsSource": "remote"', 'PASSWORD: "<your password>"', 'max_tokens: 4096', 'PASSENGER: abcdef', 'api_key: "@env:API_KEY"']) assert.deepEqual(writtenSecrets(l), [], l);
  for (const l of ['key_content: ENV["K"]', 'ENV["MATCH_PASSWORD"] ||= ENV["P"]', 'ENV["MATCH_PASSWORD"] = options[:p]', 'sh("tool --password #{pass}")', 'sh("tool --password $PASS")', '"Authorization" => "Bearer #{token}"', 'json_key: "keys/play.json"', 'if ENV["API_TOKEN"] == "none"']) assert.deepEqual(writtenSecrets(l, { code: true }), [], l);
});

test('a usual Fastfile has no finding: a name without quotes is no value in Ruby', () => {
  const text = `${FASTFILE}lane :x do\n  api_key = app_store_connect_api_key\n  upload_to_testflight(api_key: api_key)\n  slack(token: slack_token)\nend\n`;
  assert.deepEqual(look({ 'fastlane/Fastfile': text }).secrets, []);
  assert.ok(writtenSecrets(text).length > 0, 'read as YAML it would have some');
});

test('the usual recipe has no finding; hostile lines end quickly', () => {
  assert.deepEqual(codemagic(usual()).secrets, []);
  const t0 = performance.now();
  for (const x of ['--password ', 'ENV["A"] ||= ', 'Authorization: Bearer ', '"$A', 'PASSWORD:\n', ';a=', 'a/', 'sh ', '| ']) {
    const long = x.repeat(Math.floor(290_000 / x.length));
    for (const o of [{}, { code: true }]) writtenSecrets(long, o);
    look({ 'codemagic.yaml': `workflows:\n  a:\n    scripts:\n      - |\n        ${long.slice(0, 280_000).replaceAll('\n', '\n        ')}\n`, 'fastlane/Fastfile': `lane :a do\n${long.replace(/(.{4000})/g, '$1\n').slice(0, 280_000)}\nend\n` });
  }
  assert.ok(performance.now() - t0 < 10_000, `${performance.now() - t0} ms`);
});
