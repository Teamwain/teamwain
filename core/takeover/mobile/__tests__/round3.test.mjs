// T95f1 (#923), review round 3: testers outside the team, tests run by something else, runners of scripts, lanes on one line, public keys, ignored failures, many files. Sample values are put together at run time.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { LANGUAGES } from '#core/i18n/index.mjs';
import { mobileLines, takeoverMobile } from '../index.mjs';
import { writtenSecrets } from '../words.mjs';
import { EAS, FASTFILE, asked, codemagic, codes, look, usual, workClock } from './helpers.mjs';

const words = (r, lang = 'cs') => mobileLines(r, lang).join('\n');
const fast = (text) => look({ 'fastlane/Fastfile': text });
const lane = (body) => fast(`lane :go do\n${body}\nend\n`);
const step = (cmd) => codemagic(`workflows:\n  a:\n    name: A\n    scripts:\n      - flutter build appbundle\n      - script: |\n          ${cmd.replaceAll('\n', '\n          ')}\n`);
const flows = (r) => r.recipes[0].workflows;
const sureOf = (r, code) => r.warnings.filter((w) => w.code === code).map((w) => w.certain);
const isUnsure = (r) => asked(r).includes('delivery') && codes(r, false).includes('noPerson');

describe('TestFlight for people outside of the team', () => {
  const beta = (v) => codemagic(usual().replace('submit_to_testflight: false', `submit_to_testflight: ${v}\n        beta_groups: [Public]`));
  test('codemagic: true = sure, a variable = please check, false = nothing', () => {
    assert.deepEqual(['true', '$X', 'false'].map((v) => sureOf(beta(v), 'testersAlone')), [[true], [false], []]);
    assert.deepEqual(['true', '$X', 'false'].map((v) => flows(beta(v))[0].deliveries[1].review), [true, null, false]);
    assert.match(words(beta('true')), /⚠️ release: appka se může poslat ke kontrole Applu a pak testerům mimo tým/);
    assert.match(words(beta('$X')), /⚠️ Prosím ověřte: release: appka se může poslat ke kontrole Applu a pak testerům mimo tým/);
  });
  test('fastlane: the same, a missing option is not known', () => {
    for (const [more, sure] of [['distribute_external: true, groups: "Public"', [true]], ['groups: "Public"', [false]], ['distribute_external: x', [false]], ['distribute_external: false', []]]) assert.deepEqual(sureOf(lane(`  pilot(${more})`), 'testersAlone'), sure, more);
  });
});

describe('fastlane: what runs outside of the lane', () => {
  const at = (text, name = 'beta') => { const r = fast(text); const w = flows(r).find((x) => x.name === name); return { tests: w.tests, warned: r.warnings.filter((x) => x.workflow === name).map((x) => [x.code, x.certain]) }; };
  const BETA = 'lane :beta do\n  pilot(distribute_external: false)\nend\n';
  const has = (x, code) => x.warned.some(([c]) => c === code);
  test('tests in `before_all` count', () => {
    for (const first of ['before_all do\n  run_tests\nend\n', 'before_all do |lane|\n  check\nend\nprivate_lane :check do\n  run_tests\nend\n', 'before_all { run_tests }\n', 'before_all do run_tests end\n']) assert.ok(!has(at(first + BETA), 'noTests'), first);
    assert.ok(!has(at('before_all do\n  sh("maestro test x")\nend\n' + BETA), 'noTrial'));
  });
  test('those of a platform count only for its lanes', () => {
    const text = `platform :ios do\n  before_all do\n    run_tests\n  end\n  lane :beta do\n    pilot\n  end\nend\nplatform :android do\n  lane :other do\n    supply\n  end\nend\n`;
    assert.ok(!has(at(text), 'noTests'));
    assert.ok(has(at(text, 'other'), 'noTests'));
  });
  test('none in the lane is "please check", never sure', () => {
    for (const text of [BETA, `lane :test do\n  run_tests\nend\n${BETA}`]) {
      assert.deepEqual(at(text).warned.filter(([c]) => /^no(?:Tests|Trial)$/.test(c)), [['noTrial', false], ['noTests', false]], text);
      assert.match(words(fast(text)), /Prosím ověřte: beta: před nahráním neběží/);
    }
  });
  test('an upload in `before_all` is still "not whole"', () => assert.ok(asked(fast(`before_all do\n  deliver\nend\n${BETA}`)).includes('incomplete')));
  test('"built apart" is only a look of the lanes; in EAS it is sure', () => {
    assert.match(words(fast(FASTFILE)), /^Prosím ověřte: Android a iPhone se staví zvlášť\.$/m);
    assert.match(words(look({ 'eas.json': JSON.stringify(EAS) })), /^Android a iPhone se staví zvlášť\.$/m);
  });
});

describe('runners of scripts', () => {
  test('what they do is not known', () => {
    for (const c of ['pnpm deploy:ios', 'yarn deploy:ios', 'pnpm -C app deploy', 'pnpm --filter=app ship', 'yarn --cwd app ship', 'pnpm --silent ship', 'pnpm store', 'pnpm exec some-tool', 'task release', 'task', 'cd x && task release', 'turbo run ship', 'turbo ship', 'nx run app:deploy', 'nx deploy app', 'bash <(curl -s https://example.com/x)', 'pwsh x.ps1', 'pwsh -File x.ps1', './x.ps1']) assert.ok(isUnsure(step(c)), c);
    assert.ok(isUnsure(lane('  sh("task release")')) && isUnsure(lane('  sh "pnpm deploy:ios"')));
  });
  test('usual commands next to them raise no question', () => {
    for (const c of ['pnpm install --frozen-lockfile', 'pnpm i', 'pnpm -C app install', 'pnpm test', 'pnpm -C app run test', 'pnpm lint ./src/a.js', 'pnpm store path', 'pnpm exec jest', 'yarn --cwd app install', 'npm install -g pnpm\nflutter pub get', 'npm i -g pnpm eas-cli', 'corepack enable pnpm\npnpm install', 'task --version', 'nx test app', 'echo task release', 'bash --version']) assert.ok(!asked(step(c)).includes('delivery'), c);
    assert.ok(!asked(lane('  gradle(\n    task: "bundleRelease"\n  )')).includes('delivery'));
  });
  test('tests behind an option of the manager are tests', () => assert.deepEqual(['pnpm -C app test', 'yarn --cwd app run test'].map((c) => flows(step(c))[0].tests.unit), [true, true]));
  test('nothing seen is not said as "nowhere"', () => {
    const said = { cs: /v předpisu není vidět, že by se appka někam posílala/, en: /the recipe does not show the app being sent anywhere/, de: /im Rezept ist nicht zu sehen, dass die App irgendwohin geschickt wird/ };
    for (const [lang, text] of Object.entries(said)) { assert.match(words(step('flutter pub get'), lang), text); assert.doesNotMatch(words(step('flutter pub get'), lang), /nikam|nowhere|nirgendwohin/); }
  });
});

describe('fastlane: a lane on one line', () => {
  const to = (r) => flows(r).map((w) => [w.name, w.deliveries.map((d) => [d.to, d.review])]);
  test('its code is read', () => {
    for (const text of ['lane(:release) { upload_to_app_store(submit_for_review: true) }\n', 'lane :release do upload_to_app_store(submit_for_review: true) end\n', 'lane :release do |o| gym; upload_to_app_store(submit_for_review: true) end\n', 'lane(:release) {\n  upload_to_app_store(submit_for_review: true)\n}\n', 'lane :release do gym\n  upload_to_app_store(submit_for_review: true)\nend\n', 'lane :release do upload_to_app_store(submit_for_review: true)\nend\n']) {
      const r = fast(`${text}lane :next do\n  gym\nend\n`);
      assert.deepEqual(to(r), [['release', [['app-store', true]]], ['next', []]], text);
      assert.ok(codes(r, true).includes('reviewAlone') && codes(r, false).includes('noPerson'), text);
      assert.ok(!asked(r).includes('incomplete'), text);
    }
  });
  test('called lanes and helpers on it are followed', () => {
    assert.deepEqual(to(fast('private_lane(:up) { pilot(distribute_external: false) }\nlane(:go) { gym; up }\n')), [['go', [['testflight', false]]]]);
    assert.ok(isUnsure(fast('lane(:go) { gym; ship_it }\n')));
    assert.deepEqual(to(fast('lane(:go) { UI.message("a; ship_it now") }\n')), [['go', []]], '`;` inside a text');
  });
  test('a block we cannot read is not known', () => {
    const r = fast('lane :release, &STORE\n');
    assert.ok(isUnsure(r) && asked(r).includes('incomplete'));
  });
});

describe('keys that are part of the app on purpose', () => {
  const plain = ['eyJhbGciOi', 'JIUzI1NiIs', 'InR5cCI6IkpXVCJ9x7'].join('');
  const jwt = (role) => [{ alg: 'HS256', typ: 'JWT' }, { role, iss: 'supabase' }, { s: 'signature' }].map((x) => Buffer.from(JSON.stringify(x)).toString('base64url')).join('.');
  const eas = (name, value) => look({ 'eas.json': JSON.stringify({ build: { p: { env: { [name]: value } } } }, null, 2) }).secrets.map((s) => s.line);
  test('are no finding by their name', () => {
    for (const name of ['EXPO_PUBLIC_SUPABASE_ANON_KEY', 'NEXT_PUBLIC_API_KEY', 'VITE_API_TOKEN', 'REACT_APP_API_KEY']) for (const v of [plain, jwt('anon')]) assert.deepEqual(eas(name, v), [], name);
    for (const name of ['SUPABASE_ANON_KEY', 'MY_VITE_API_KEY']) assert.deepEqual(eas(name, plain), [5], name);
  });
  test('a key that is really secret is still found', () => {
    for (const v of [jwt('service_role'), ['sb_sec', 'ret_', 'A1b2C3d4E5f6G7h8I9j0K1'].join('')]) assert.deepEqual(eas('EXPO_PUBLIC_SUPABASE_ANON_KEY', v), [5]);
  });
  test('a text that stands for a value is none', () => {
    for (const v of ['your_api_key_here', 'YOUR-API-KEY', 'insert_your_token_here', 'replace_me', 'xxxxxxxx']) assert.deepEqual(writtenSecrets(`API_KEY: ${v}`), [], v);
    for (const v of [['hunter', 'two', '9'].join(''), 'yourself99', 'x_your_key']) assert.equal(writtenSecrets(`API_KEY: ${v}`).length, 1, v);
  });
});

test('codemagic: tests whose failure is ignored do run, they only stop nothing', () => {
  const run = (cmd, ignore) => codemagic(usual().replace('- flutter test', `- name: T\n        script: ${cmd}\n        ignore_failure: ${ignore}`));
  const found = (r) => r.warnings.filter((w) => /^(?:noTests|testsIgnored|noTrial|trialIgnored)$/.test(w.code)).map((w) => [w.code, w.certain]);
  assert.deepEqual(found(run('flutter test', 'true')), [['noTrial', true], ['testsIgnored', true]]);
  assert.deepEqual(found(run('maestro test x', 'true')), [['trialIgnored', true], ['noTests', true]]);
  assert.deepEqual(found(run('flutter test', 'false')), [['noTrial', true]]);
  assert.deepEqual(found(run('flutter test', '$X')), [['noTrial', true], ['testsIgnored', false]], 'a value we do not know');
  assert.deepEqual(found(run('bash ci/go.sh', 'true')), [['noTrial', false], ['noTests', false]], 'a script of the project may be the tests');
  const both = codemagic(usual({ scripts: '      - script: flutter test\n        ignore_failure: true\n' }));
  assert.deepEqual([found(both), flows(both)[0].tests], [[['noTrial', true]], { unit: true, trial: false, ignored: [] }], 'the same tests also in a step that counts');
  const said = { cs: /zkoušky před nahráním běží, ale když spadnou, nahrání to nezastaví/, en: /tests run before the upload, but when they fail/, de: /laufen Tests, aber wenn sie scheitern/ };
  assert.deepEqual(Object.keys(said).sort(), [...LANGUAGES].sort());
  for (const l of LANGUAGES) { assert.match(words(run('flutter test', 'true'), l), said[l]); assert.doesNotMatch(words(run('maestro test x', 'true'), l), /takeover\./); }
});

describe('many recipes in one project', () => {
  const project = (n, name, text) => {
    let reads = 0;
    const files = Array.from({ length: n }, (_, i) => `p${i}/${name}`);
    const r = takeoverMobile({ files, size: () => text.length, read: (p) => { if (!p.endsWith(name)) return undefined; reads += 1; return text; } });
    return { r, reads, files };
  };
  const left = (r) => r.questions.filter((q) => q.code === 'incomplete').flatMap((q) => q.items);
  const vars = Array.from({ length: 4000 }, (_, i) => `  A${i}: x\n`).join('');
  const HOSTILE = {
    'aliases': ['codemagic.yaml', `v: &v\n${vars}workflows:\n${Array.from({ length: 1500 }, (_, i) => `  w${i}:\n    environment: { vars: *v }\n`).join('')}`],
    'open brackets': ['fastlane/Fastfile', `lane :a do\n${'  deliver(\n'.repeat(26_000)}end\n`],
    'lanes that call each other': ['fastlane/Fastfile', `lane :all do\n${Array.from({ length: 4000 }, (_, i) => `  h${i}\n`).join('')}end\n${Array.from({ length: 4000 }, (_, i) => `lane :h${i} do\n  all\nend\n`).join('')}`],
  };
  for (const [name, [file, text]] of Object.entries(HOSTILE)) {
    test(`20 hostile files end quickly: ${name}`, () => {
      const spent = workClock();
      const { r } = project(20, file, text);
      assert.ok(spent() < 4000, `${spent()} ms`);
      assert.ok(left(r).length >= 15, 'what does not fit is said');
      assert.ok(r.recipes.every((x) => x.problem === null));
    });
  }
  test('files that are short but stand for a lot share one budget', () => {
    const list = (n, f) => Array.from({ length: n }, (_, i) => f(i));
    const env = Object.fromEntries(list(100, (i) => [`A${i}`, 'x']));
    const SHORT = {
      'codemagic.yaml': `v: &v { ${list(100, (i) => `A${i}: x`).join(', ')} }\nworkflows:\n${list(200, (i) => `  w${i}: { environment: { vars: *v } }\n`).join('')}`,
      'eas.json': JSON.stringify({ build: { base: { env }, ...Object.fromEntries(list(200, (i) => [`p${i}`, { extends: 'base' }])) } }),
      'fastlane/Fastfile': `private_lane :b do\n${'  gym\n'.repeat(1000)}end\n${list(60, (i) => `lane :l${i} do\n  b\nend\n`).join('')}`,
    };
    for (const [file, text] of Object.entries(SHORT)) {
      assert.deepEqual(left(project(1, file, text).r), [], `${file} alone fits`);
      const { r, files } = project(20, file, text);
      assert.ok(text.length * 20 < 600_000 && left(r).length > 0 && left(r).length < 20 && left(r).at(-1) === files.at(-1), file);
    }
  });
  test('20 usual files all fit', () => assert.deepEqual(left(project(20, 'codemagic.yaml', usual()).r), []));
  test('a Deliverfile counts too', () => {
    const files = Array.from({ length: 5 }, (_, i) => `p${i}/fastlane/Fastfile`);
    const r = takeoverMobile({ files, size: () => 100, read: (p) => (p.endsWith('Fastfile') ? 'lane :a do\n  deliver\nend\n' : `submit_for_review false\n${'\n'.repeat(250_000)}`) });
    assert.deepEqual(left(r), files.slice(2));
    assert.deepEqual(r.recipes.map((x) => x.workflows[0].deliveries[0].review), [false, false, null, null, null]);
  });
  test('only 20 are read, the others are named', () => {
    const { r, reads, files } = project(25, 'codemagic.yaml', usual());
    assert.deepEqual([r.recipes.length, reads, left(r)], [20, 20, files.slice(20)]);
  });
});
