// T95f1 (#923), review round 4: what `after_all` may send, `publishing` in another shape, a name that is itself a secret. Sample values are put together at run time.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { LANGUAGES } from '#core/i18n/index.mjs';
import { mobileLines } from '../index.mjs';
import { writtenSecrets } from '../words.mjs';
import { asked, codemagic, look, secret } from './helpers.mjs';

const fast = (text) => look({ 'fastlane/Fastfile': text });
const flow = (r, name) => r.recipes[0].workflows.find((w) => w.name === name);
/** Where a lane goes, and how sure the warning "without a person" is ([] = none). */
const seen = (r, name) => [flow(r, name).deliveries.map((d) => d.to), r.warnings.filter((w) => w.workflow === name && w.code === 'noPerson').map((w) => w.certain)];
const UNSURE = [['unknown'], [false]];
const NOTHING = [[], []];

describe('fastlane: `after_all`', () => {
  const BUILD = 'lane :release do\n  gym\nend\n';
  const UPLOAD = 'upload_to_play_store(track: "production", release_status: "completed")';
  test('when it may send the app, a lane that only builds does not look harmless', () => {
    for (const last of [`after_all do |lane|\n  ${UPLOAD}\nend\n`, `after_all do |lane| ${UPLOAD} end\n`, `after_all { |lane| ${UPLOAD} }\n`, `after_all do |lane|\n  if lane == :other\n    ${UPLOAD}\n  end\nend\n`, 'after_all do\n  ship\nend\nprivate_lane :ship do\n  deliver\nend\n', 'after_all do\n  sh("bash ci/go.sh")\nend\n', 'after_all do\n  ship_it\nend\n', 'after_all(&STORE)\n']) {
      for (const text of [BUILD + last, last + BUILD]) {
        const r = fast(text);
        assert.deepEqual(seen(r, 'release'), UNSURE, text);
        assert.ok(asked(r).includes('delivery'), text);
      }
    }
  });
  test('when it sends nothing, nothing is added', () => {
    for (const last of ['after_all do |lane|\n  slack(message: "done #{lane}")\nend\n', 'after_all do\n  supply(validate_only: true)\nend\n', 'after_all do\nend\n', 'after_all do\n  tell\nend\nprivate_lane :tell do\n  slack(message: "done")\nend\n']) assert.deepEqual(seen(fast(BUILD + last), 'release'), NOTHING, last);
  });
  test('what the lane itself sends stays, the unknown comes once', () => {
    const r = fast(`lane :release do\n  pilot(distribute_external: false)\n  ship_it\nend\nafter_all do\n  ${UPLOAD}\nend\n`);
    assert.deepEqual(seen(r, 'release'), [['testflight', 'unknown'], [false]]);
  });
  test('inside a platform it counts only for the lanes of that platform', () => {
    const r = fast(`platform :android do\n  lane :droid do\n    gradle(task: "bundleRelease")\n  end\n  after_all do\n    ${UPLOAD}\n  end\nend\nplatform :ios do\n  lane :phone do\n    gym\n  end\nend\n`);
    assert.deepEqual([seen(r, 'droid'), seen(r, 'phone')], [UNSURE, NOTHING]);
  });
  test('tests in it run after the upload, so they do not count', () => {
    const r = fast('lane :release do\n  pilot\nend\nafter_all do\n  run_tests\nend\n');
    assert.equal(flow(r, 'release').tests.unit, null);
  });
});

test('codemagic: `publishing` in another shape is not known; an empty one sends nothing', () => {
  const at = (v) => codemagic(`workflows:\n  a:\n    name: a\n    scripts:\n      - flutter build appbundle\n    publishing: ${v}\n`);
  for (const v of ['$STORES', '[google_play]', 'true']) {
    assert.deepEqual(seen(at(v), 'a'), UNSURE, v);
    assert.ok(asked(at(v)).includes('delivery'), v);
  }
  for (const v of ['', '{}']) assert.deepEqual(seen(at(v), 'a'), NOTHING, v);
});

test('a name that looks like a secret stays inside; only its place goes out', () => {
  const [name, value] = [secret('Zx3'), secret('Lm5')];
  const text = `workflows:\n  a:\n    environment:\n      vars:\n        ${name}: ${value}\n`;
  assert.deepEqual(writtenSecrets(text), [{ line: 5, name: null }]);
  const r = codemagic(text);
  assert.deepEqual(r.secrets, [{ file: 'codemagic.yaml', line: 5, name: null }]);
  for (const out of [JSON.stringify(r), ...LANGUAGES.map((l) => mobileLines(r, l).join('\n'))]) assert.ok(!out.includes(name) && !out.includes(value));
});
