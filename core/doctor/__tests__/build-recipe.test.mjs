// T95c3 (#927): doctor `build-recipe`: a loose version, a build on every change, both platforms together, a store date that is near.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkBuildRecipe } from '../checks-build-recipe.mjs';
import { CHECKS } from '../run.mjs';
import { translator } from '#core/i18n/index.mjs';
import { baseFacts, ids, tmp, writeFile } from './helpers.mjs';

const SHIPPED = readFileSync(new URL('../../../templates/starter-app/flutter/codemagic.yaml', import.meta.url), 'utf8');
const EARLY = new Date('2026-01-01T00:00:00Z'); // no date of a store is near
function look(text, { now = EARLY, profile = 'flutter', lang } = {}) {
  const root = tmp();
  if (text !== null) writeFile(root, 'codemagic.yaml', text);
  return checkBuildRecipe({ ...baseFacts({}, (c) => ({ ...c, app: { profile } })), root, now, ...(lang ? { tr: translator(lang) } : {}) });
}
const wf = (body) => `workflows:\n  one:\n    environment:\n      flutter: 3.50.3\n      xcode: "26.4"\n${body}`;

describe('doctor build-recipe', () => {
  test('it is wired in; the shipped recipe is clean; another profile, no file and an empty file say nothing', () => {
    assert.ok(CHECKS.some(([id, fn]) => id === 'build-recipe' && fn === checkBuildRecipe));
    assert.deepEqual(look(SHIPPED), []);
    assert.deepEqual(look('workflows:\n  a:\n    environment:\n      flutter: stable\n', { profile: 'expo' }), []);
    for (const t of [null, '', 'workflows: {}\n', 'x: [']) assert.deepEqual(look(t), []);
  });

  test('a version that is not exact: words, a range, a major only, none at all, through an anchor; a comment does not count', () => {
    for (const v of ['latest', 'stable', '3.x', '"^3.50.3"', '3']) assert.match(look(`workflows:\n  one:\n    environment:\n      flutter: ${v}\n`)[0]?.message ?? '', /not exact \(flutter: /, v);
    assert.match(look('workflows:\n  one:\n    scripts:\n      - flutter build ipa\n')[0].message, /flutter, xcode/);
    assert.match(look('definitions:\n  env: &env\n    flutter: 3.50.3\n    xcode: latest\nworkflows:\n  one:\n    environment:\n      <<: *env\n')[0].message, /xcode: latest/);
    for (const v of ['3.50.3 # not latest', 'v3.50.3', 'fvm', "'3.50.3'"]) assert.deepEqual(look(`workflows:\n  one:\n    environment:\n      flutter: ${v}\n`), [], v);
  });

  test('a build on every change: push and pull requests, as a list, in brackets, through an anchor; a tag is fine', () => {
    for (const t of ['    triggering:\n      events:\n        - tag\n        - push\n', '    triggering:\n      events: [tag, pull_request]\n']) assert.match(look(wf(t))[0].message, /every change/);
    assert.match(look(`definitions:\n  t: &t\n    events:\n      - push\n${wf('    triggering: *t\n')}`)[0].message, /every change \(push\)/);
    assert.deepEqual(look(wf('    triggering:\n      events:\n        - tag\n')), []);
  });

  test('Android and iPhone in one workflow; the warning names the workflow and is only a warning', () => {
    const f = look(wf('    scripts:\n      - flutter build appbundle\n      - flutter build ipa\n'));
    assert.deepEqual(ids(f), ['warn:build-recipe']);
    assert.match(f[0].message, /workflow one: it builds Android and iPhone together/);
  });

  test('dates of the stores: a note for Android while the date is ahead, a warning for an iPhone build with an older Xcode, silence when Xcode is new enough', () => {
    const old = wf('    scripts:\n      - flutter build ipa\n');
    const now = new Date('2027-01-15T00:00:00Z');
    assert.deepEqual(ids(look(old, { now })).sort(), ['info:build-recipe', 'warn:build-recipe']);
    assert.match(look(old, { now }).find((f) => f.level === 'warn').message, /2027-04.*Xcode 26/);
    assert.deepEqual(ids(look(SHIPPED, { now })), ['info:build-recipe'], 'Xcode 27 carries the iOS 27 SDK');
    const later = new Date('2027-06-01T00:00:00Z');
    assert.deepEqual(ids(look(old, { now: later })), ['warn:build-recipe'], 'an Android date in the past is no note for ever');
    assert.deepEqual(look(SHIPPED, { now: later }), []);
  });

  test('cs and de: the same findings in other words', () => {
    const bad = wf('    triggering:\n      events: [push]\n    scripts:\n      - flutter build apk\n      - flutter build ipa\n').replace('3.50.3', 'latest');
    const now = new Date('2027-01-15T00:00:00Z');
    const en = look(bad, { now });
    assert.equal(en.length, 5);
    for (const lang of ['cs', 'de']) {
      const f = look(bad, { now, lang });
      assert.deepEqual(ids(f), ids(en));
      f.forEach((x, i) => assert.notEqual(x.message, en[i].message));
    }
  });
});
