// T95f2 (#955): the size of the result has a ceiling, what was left out is counted and what matters most stays; the same place is said once; usual housekeeping in the blocks around the lanes is not suspicious.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { LANGUAGES } from '#core/i18n/index.mjs';
import { mobileLines } from '../index.mjs';
import { LIMITS, best } from '../limits.mjs';
import { codemagic, codes, look, secret, usual } from './helpers.mjs';

const fast = (text) => look({ 'fastlane/Fastfile': text });
const many = (n, make) => Array.from({ length: n }, (_, i) => make(i)).join('');
const words = (r, lang = 'cs') => mobileLines(r, lang).join('\n');
const PUBLIC = 'upload_to_play_store(track: "production", release_status: "completed")';
const goesTo = (r, i = 0) => r.recipes[0].workflows[i].deliveries.map((d) => d.to);

describe('usual actions around the lanes', () => {
  const HARMLESS = ['ensure_bundle_exec', 'opt_out_crash_reporting', 'setup_jenkins', 'setup_jenkins(force: true)', 'xcode_install(version: "27.2")', 'ensure_no_debug_code(text: "// TODO", path: "./lib")', 'data = load_json(json_path: "./config/a.json")', 'Dotenv.load', 'Dotenv.load("../.env")', "Dotenv.load '../.env', '../.env.local'", 'Dotenv.overload("../.env", "../.env.release")'];
  for (const kind of ['before_all', 'before_each']) {
    test(`${kind}: they send nothing, so the lane is not "we do not know"`, () => {
      for (const line of HARMLESS) {
        const r = fast(`${kind} do\n  ${line}\nend\nlane :release do\n  gym\nend\n`);
        assert.deepEqual([goesTo(r), codes(r).includes('noPerson'), r.recipes[0].incomplete], [[], false, false], line);
      }
    });
    test(`${kind}: what may send the app next to them is still seen`, () => {
      for (const line of ['Dotenv.load; ship_it', 'Dotenv.load(`./ship.sh`)', 'Dotenv.load("#{sh("./ship.sh")}")', 'xcode_install(version: sh("./ship.sh"))', 'ensure_bundle_exec\n  ship_it', 'load_json_and_ship']) {
        const r = fast(`${kind} do\n  ${line}\nend\nlane :release do\n  gym\nend\n`);
        assert.deepEqual([goesTo(r), codes(r, false).includes('noPerson')], [['unknown'], true], line);
      }
    });
  }
});

describe('the same place is said once', () => {
  test('fastlane: the same upload again, also written in another way; another place stays', () => {
    const r = fast(`lane :release do\n  ${`${PUBLIC}\n  `.repeat(5)}supply(release_status: "completed", track: "production")\n  supply(track: "internal", release_status: "draft")\nend\n`);
    assert.deepEqual(goesTo(r), ['production', 'internal']);
    assert.equal(words(r).split('Google Play pro všechny').length, 2);
  });
  test('codemagic: two unknown places are one', () => {
    assert.deepEqual(goesTo(codemagic('workflows:\n  a:\n    scripts: [./ship.sh]\n    publishing:\n      scripts: [./more.sh]\n')), ['unknown']);
  });
  test('places that differ only in what is not said are one text', () => {
    const r = fast(`lane :release do\n  ${PUBLIC}\nend\n`);
    const [w] = r.recipes[0].workflows;
    w.deliveries.push({ ...w.deliveries[0], review: false });
    assert.equal(words(r).split('Google Play pro všechny').length, 2);
  });
  test('the same warning of more workflows is one line, a sure one apart from an unsure one', () => {
    const r = fast(`lane :a do\n  ${PUBLIC}\nend\nlane :b do\n  ${PUBLIC}\nend\nlane :c do\n  supply\nend\n`);
    const lines = mobileLines(r, 'cs').filter((l) => l.includes('odejít do obchodu'));
    assert.equal(lines.length, 2);
    assert.match(lines[0], /⚠️ a, b: /);
    assert.match(lines[1], /Prosím ověřte: c: /);
  });
});

describe('the size has a ceiling', () => {
  const HUGE = {
    lanes: { 'fastlane/Fastfile': many(4000, (i) => `lane :l${i} do\n  supply(track: "production")\nend\n`) },
    uploads: { 'fastlane/Fastfile': `private_lane :s do\n${'  supply\n'.repeat(12_000)}end\n${many(4000, (i) => `lane :l${i} do\n  s\nend\n`)}` },
    profiles: { 'eas.json': JSON.stringify({ build: Object.fromEntries(Array.from({ length: 8000 }, (_, i) => [`p${i}`, {}])) }) },
    names: { 'codemagic.yaml': `workflows:\n  a:\n    triggering:\n      events: [tag]\n      tag_patterns:\n${many(900, (i) => `        - pattern: v${i}*\n`)}      branch_patterns:\n${many(900, (i) => `        - pattern: b${i}\n`)}    environment:\n      groups: [${many(900, (i) => `g${i}, `)}x]\n      vars:\n${many(2000, (i) => `        VAR_${i}: x\n`)}` },
    secrets: { 'codemagic.yaml': `workflows:\n  a:\n    environment:\n      vars:\n${many(3000, (i) => `        A_${i}_TOKEN: ${secret(`q${i}`)}\n`)}` },
    recipes: Object.fromEntries(Array.from({ length: 20 }, (_, n) => [`a${n}/fastlane/Fastfile`, many(300, (i) => `lane :l${i} do\n  ${PUBLIC}\nend\n`)])),
  };
  for (const [name, files] of Object.entries(HUGE)) {
    test(`${name}: neither the data nor the text grow with the file`, () => {
      const r = look(files);
      assert.ok(r.recipes.every((x) => x.problem === null) && r.recipes.some((x) => x.workflows.length), 'the file is read');
      assert.ok(JSON.stringify(r, null, 2).length < 120_000, `${JSON.stringify(r, null, 2).length}`);
      for (const l of LANGUAGES) assert.ok(words(r, l).length < 30_000, `${words(r, l).length}`);
    });
  }
  test('what was left out is counted, in the data and in the text', () => {
    const lanes = look(HUGE.lanes);
    assert.deepEqual([lanes.recipes[0].workflows.length, lanes.recipes[0].more], [LIMITS.workflows, 4000 - LIMITS.workflows]);
    assert.equal(lanes.warnings.length, LIMITS.warnings);
    assert.ok(lanes.more.warnings > 4000);
    assert.deepEqual(lanes.questions.find((q) => q.code === 'trigger').more, 4000 - LIMITS.items);
    assert.match(words(lanes), /- a další \(3990\)\n/); // ten workflows are shown
    assert.match(words(lanes), new RegExp(`spouští\\? .*a další \\(${4000 - 6}\\)`));
    assert.match(words(lanes), new RegExp(`- a další \\(${lanes.more.warnings}\\)`));
    const names = look(HUGE.names).recipes[0].workflows[0];
    assert.deepEqual(names.more, { tags: 900 - LIMITS.names, branches: 900 - LIMITS.names, groups: 901 - LIMITS.names, variables: 2000 - LIMITS.names });
    for (const list of [names.trigger.tags, names.trigger.branches, names.groups, names.variables]) assert.equal(list.length, LIMITS.names);
    const secrets = look(HUGE.secrets);
    assert.deepEqual([secrets.secrets.length, secrets.more.secrets], [LIMITS.secrets, 3000 - LIMITS.secrets]);
    assert.match(words(secrets), new RegExp(`- a další \\(${3000 - LIMITS.secrets}\\)`));
  });
  test('the one lane that goes to everybody is kept among hundreds, with its warning', () => {
    const r = fast(`${many(500, (i) => `lane :l${i} do\n  pilot\nend\n`)}lane :live do\n  ${PUBLIC}\nend\n`);
    assert.ok(r.recipes[0].workflows.some((w) => w.name === 'live'));
    assert.ok(r.warnings.some((w) => w.workflow === 'live' && w.code === 'noPerson' && w.certain));
    assert.match(words(r), /- live: .*Google Play pro všechny/);
  });
  test('a known place is kept before the ones we do not know', () => {
    const r = fast(`${many(100, (i) => `lane :l${i} do\n  ship_it\nend\n`)}lane :beta do\n  pilot\nend\n`);
    assert.ok(r.recipes[0].workflows.some((w) => w.name === 'beta'));
  });
  test('the place for everybody is kept among many places of one lane', () => {
    const targets = ['internal', 'alpha'].flatMap((t) => ['draft', 'completed', undefined].flatMap((s) => [true, false].map((h) => `supply(track: "${t}"${s ? `, release_status: "${s}"` : ''}, changes_not_sent_for_review: ${h})`)));
    const r = fast(`lane :release do\n  ${targets.join('\n  ')}\n  pilot\n  ${PUBLIC}\nend\n`);
    const [w] = r.recipes[0].workflows;
    assert.deepEqual([w.deliveries.length, w.more], [LIMITS.deliveries, { deliveries: 2 }]);
    assert.ok(goesTo(r).includes('production'));
    assert.match(words(r), /Google Play pro všechny a další \(8\)/);
  });
  test('the proposal and the questions come from the whole recipe, not from the shortened one', () => {
    const r = codemagic(`workflows:\n${many(60, (i) => `  w${i}:\n    name: N ${i}\n    triggering: { events: [tag], tag_patterns: [{ pattern: "v*" }] }\n    scripts: [flutter build ipa]\n    publishing: { app_store_connect: { api_key: $K } }\n`)}`);
    const which = r.questions.find((q) => q.code === 'whichWorkflow');
    assert.equal(which.items.length + which.more, 60);
    assert.deepEqual(r.proposal.service.checks, {});
  });
  test('a usual recipe is whole: nothing is counted as left out', () => {
    assert.ok(!JSON.stringify(codemagic(usual())).includes('"more"'));
    assert.doesNotMatch(words(codemagic(usual())), /a další/);
  });
  test('`best` keeps the order and does not touch a short list', () => {
    const list = [3, 1, 2, 1];
    assert.equal(best(list, 4), list);
    assert.deepEqual(best(list, 2, (x) => x), [1, 1]);
    assert.deepEqual(best(list, 3, (x) => x), [1, 2, 1]);
  });
});
