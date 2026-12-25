// T95f1 (#923), review round 5: blocks that run around every lane, calls that are not alone on their line, a call of `after_all` that is too deep to follow.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { asked, look, workClock } from './helpers.mjs';

const fast = (text) => look({ 'fastlane/Fastfile': text });
const flow = (r, name) => r.recipes[0].workflows.find((w) => w.name === name);
/** Where a lane goes, and how sure the warning "without a person" is ([] = none). */
const seen = (r, name = 'release') => [flow(r, name).deliveries.map((d) => d.to), r.warnings.filter((w) => w.workflow === name && w.code === 'noPerson').map((w) => w.certain)];
const UNSURE = [['unknown'], [false]];
const NOTHING = [[], []];
const PUBLIC = [['production'], [true]];
const UPLOAD = 'upload_to_play_store(track: "production", release_status: "completed")';
const BUILD = 'lane :release do\n  gym\nend\n';

describe('fastlane: blocks around the lanes', () => {
  for (const kind of ['before_all', 'before_each', 'after_each']) {
    test(`${kind}: when it may send the app, a lane that only builds does not look harmless`, () => {
      for (const block of [`${kind} do |lane, options|\n  ${UPLOAD}\nend\n`, `${kind} { |lane| ${UPLOAD} }\n`, `${kind} do\n  ship\nend\nprivate_lane :ship do\n  deliver\nend\n`, `${kind} do\n  ship_it\nend\n`, `${kind}(&STORE)\n`]) {
        for (const text of [BUILD + block, block + BUILD]) {
          const r = fast(text);
          assert.deepEqual(seen(r), UNSURE, text);
          assert.ok(asked(r).includes('delivery'), text);
        }
      }
    });
    test(`${kind}: when it sends nothing, nothing is added`, () => {
      for (const body of ['  slack(message: "go")\n', '  ensure_git_status_clean\n  setup_ci\n', '']) assert.deepEqual(seen(fast(`${kind} do |lane|\n${body}end\n${BUILD}`)), NOTHING, body);
    });
    test(`${kind}: inside a platform it counts only for the lanes of that platform`, () => {
      const r = fast(`platform :android do\n  ${kind} do\n    ${UPLOAD}\n  end\n  lane :droid do\n    gradle(task: "bundleRelease")\n  end\nend\nplatform :ios do\n  lane :phone do\n    gym\n  end\nend\n`);
      assert.deepEqual([seen(r, 'droid'), seen(r, 'phone')], [UNSURE, NOTHING]);
    });
  }
  test('tests count only in `before_all`', () => {
    const unit = (kind) => flow(fast(`${kind} do\n  run_tests\nend\n${BUILD}`), 'release').tests.unit;
    assert.deepEqual(['before_all', 'before_each', 'after_each', 'after_all'].map(unit), [true, null, null, null]);
  });
  test('a call of `after_all` that is too deep to follow is not known', () => {
    const chain = Array.from({ length: 60 }, (_, i) => `private_lane :h${i} do\n  ${i < 59 ? `h${i + 1}` : UPLOAD}\nend\n`).join('');
    assert.deepEqual(seen(fast(`${BUILD}after_all do\n  h0\nend\n${chain}`)), UNSURE);
  });
});

describe('fastlane: a call that is not alone on its line', () => {
  const lane = (line, more = '') => fast(`private_lane :ship do |o|\n  ${UPLOAD}\nend\nlane :release do\n  ${line}\nend\n${more}`);
  test('a lane of the file is followed', () => {
    for (const line of ['gym; ship', 'gym && ship', 'gym || ship', 'ship; gym', 'ship() && gym', 'gym(scheme: "a; b") && ship', 'gym(\n    scheme: "A"\n  ) && ship', 'ok = gym && ship', 'if ready; ship; end', 'gym if a && b; ship', 'gym if a; gym && ship']) assert.deepEqual(seen(lane(line)), PUBLIC, line);
  });
  test('what stands next to the call is not lost', () => {
    assert.deepEqual(seen(lane('ship(x: 1) && pilot(distribute_external: false)')), [['production', 'testflight'], [true]]);
  });
  test('a helper we do not know = not known', () => {
    for (const line of ['gym; ship_it', 'gym && ship_it', 'gym || ship_it(1)', 'gym(scheme: "A") && ship_it', 'ship_it && gym', 'ok = gym && ship_it', 'gym if a || b; ship_it']) {
      assert.deepEqual(seen(lane(line)), UNSURE, line);
      assert.ok(asked(lane(line)).includes('delivery'), line);
    }
  });
  test('in a text, brackets, a condition or as a value it is no command', () => {
    for (const line of ['UI.message("a; ship && ship_it || x")', "slack(message: 'a && ship_it')", 'gym(scheme: name || fallback)', 'gym(options[:s] && pick(1))', 'gym if first && second', 'if first || second\n    gym\n  end', 'v = options[:v] || fallback', 'v ||= options[:v] || fallback', 'gym(\n    scheme: options[:s] || fallback\n  )', 'v = 1; gym && v']) assert.deepEqual(seen(lane(line)), NOTHING, line);
  });
  test('options of an action below such a line are still read', () => {
    const r = lane('supply track: options[:t] || "beta",\n    release_status: "draft"');
    assert.deepEqual(flow(r, 'release').deliveries.map((d) => [d.to, d.draft]), [['unknown', true]]);
  });
  test('a long file full of such lines ends quickly', () => {
    const spent = workClock();
    fast(`lane :release do\n${`  ${'gym && x("'.repeat(400)}\n`.repeat(60)}end\n`);
    fast(`lane :release do\n${`  ${'gym;'.repeat(1000)}\n`.repeat(60)}end\n`);
    assert.ok(spent() < 4000, `${spent()} ms`);
  });
});
