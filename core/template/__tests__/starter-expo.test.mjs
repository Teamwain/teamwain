// T14h1 (#345): the Expo starter (profile expo): the checks of scripts/check-starter.mjs, tests of src/core green, texts in en + cs + de, README in three languages,
// and the agreement between the starter and the job `preview` of app-preview.yml (trigger paths, export command, artifact folder). Expo itself runs only in that job (no install here, no network).
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parse } from 'yaml';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
// Path built from segments: the coupling gate reads a literal web directory name followed by a slash as a path of the upstream project.
const DIR = join(ROOT, 'templates', 'starter-app', 'expo');
const { LIMITS, appProblems, checkDir, coreProblems, isPinned, lockProblems, packageProblems, readmeProblems, secretProblems } = await import(pathToFileURL(join(DIR, 'scripts', 'check-starter.mjs')).href);
const read = (p) => readFileSync(join(DIR, p), 'utf8');
const json = (p) => JSON.parse(read(p));
const codes = (l) => l.map((p) => p.code);
// A child `node --test` started from inside a test run stays silent when it inherits the parent's test context.
const childEnv = () => { const { NODE_TEST_CONTEXT, ...rest } = process.env; return { ...rest, NODE_NO_WARNINGS: '1' }; };
const preview = () => parse(readFileSync(join(ROOT, 'templates', 'workflows', 'app-preview.yml'), 'utf8'));
const exists = (p) => p === 'index.ts';

describe('the Expo starter as shipped', () => {
  test('the raw template passes every check with `{ template: true }` (the title placeholder is still there)', () => {
    assert.deepEqual(checkDir(DIR, { template: true }), []);
  });

  test('the starter has its own green tests (npm test of the generated project)', () => {
    const out = execFileSync(process.execPath, ['--test', '--experimental-strip-types', 'src/core/items.test.ts'], { cwd: DIR, encoding: 'utf8', env: childEnv() });
    assert.match(out, /# pass 3/);
    assert.match(out, /# fail 0/);
  });

  test('the UI texts exist in en, cs and de with the same keys; the language picker falls back to en', () => {
    const script = "import('./src/ui/texts.ts').then((m) => console.log(JSON.stringify({ keys: Object.fromEntries(Object.entries(m.TEXTS).map(([k, v]) => [k, Object.keys(v).sort()])), picked: [m.pickLang(['cs-CZ']), m.pickLang(['fr', 'de-AT']), m.pickLang([])] })))";
    const out = JSON.parse(execFileSync(process.execPath, ['--experimental-strip-types', '-e', script], { cwd: DIR, encoding: 'utf8', env: childEnv() }));
    assert.deepEqual(Object.keys(out.keys).sort(), ['cs', 'de', 'en']);
    assert.ok(out.keys.en.length >= 6);
    assert.deepEqual(out.keys.cs, out.keys.en);
    assert.deepEqual(out.keys.de, out.keys.en);
    assert.deepEqual(out.picked, ['cs', 'de', 'en']);
  });

  test('T96e: the guide to payments is a link to the public repository, it is not in the project', () => {
    const LINK = 'https://github.com/teamwain/teamwain/blob/main/docs/platby.md';
    const guide = readFileSync(join(DIR, '..', '..', '..', 'docs', 'platby.md'), 'utf8');
    for (const [l, heading] of Object.entries({ en: 'English', cs: 'Česky', de: 'Deutsch' })) {
      assert.ok(read(`README.${l}.md`).includes(`[docs/platby.md](${LINK}#${heading.toLowerCase()})`), l);
      assert.match(guide, new RegExp(`^## ${heading}$`, 'm'));
    }
    for (const f of ['src/ui/config.ts', 'src/ui/App.tsx', 'README.en.md', 'README.cs.md', 'README.de.md']) {
      assert.doesNotMatch(read(f).replaceAll(LINK, '').replaceAll('[docs/platby.md]', ''), /platby\.md/, f);
    }
  });

  test('the READMEs exist in en + cs + de, name the same things (the artifact, Expo Go, the decision document) and the only placeholder is __APP_NAME__', () => {
    for (const l of LIMITS.readmeLangs) {
      const t = read(`README.${l}.md`);
      assert.match(t, /^# __APP_NAME__$/m, l);
      assert.match(t, /web-preview/, l);
      assert.match(t, /Expo Go/, l);
      assert.match(t, /npm ci/, l);
      assert.match(t, /docs\/rozhodnuti\/2026-12-13-mobilni-appky\.md/, `${l}: levels 2 and 3 only point to the decision document`);
      assert.doesNotMatch(t, /\$\d|USD|EUR|€/, `${l}: no price in the starter (the document keeps the numbers current)`);
    }
    const found = new Set();
    for (const f of readdirSync(DIR, { recursive: true })) {
      if (!/\.(ts|tsx|json|md|mjs)$/.test(f) || f.includes('package-lock')) continue;
      for (const m of read(f).matchAll(/__[A-Z][A-Z_]*__/g)) found.add(m[0]);
    }
    assert.deepEqual([...found], ['__APP_NAME__']);
  });

  test('all files have at most 350 lines (the lock file is generated)', () => {
    for (const f of readdirSync(DIR, { recursive: true }).filter((p) => /\.(m?js|tsx?|json|md)$/.test(p) && !p.includes('node_modules') && p !== 'package-lock.json')) assert.ok(read(f).split('\n').length <= 350, f);
  });

  test('versions are pinned and the lock file matches (npm ci works), nothing is installed on the way', () => {
    const pkg = json('package.json');
    for (const group of ['dependencies', 'devDependencies']) for (const [name, v] of Object.entries(pkg[group])) assert.ok(isPinned(v), `${name} ${v}`);
    assert.deepEqual(lockProblems(json('package-lock.json'), pkg), []);
    assert.equal(pkg.scripts.test, 'node --test --experimental-strip-types "src/core/*.test.ts"');
  });

  test('no Expo token, no account binding, no environment: level 1 needs none', () => {
    const app = json('app.json');
    assert.equal(app.expo.extra, undefined);
    assert.equal(app.expo.owner, undefined);
    assert.deepEqual(secretProblems(readdirSync(DIR, { recursive: true }).filter((f) => /\.(ts|tsx|json|md|mjs)$/.test(f) && !f.includes('package-lock')).map((f) => ({ path: f, text: read(f) }))), []);
  });
});

describe('agreement with the job `preview` of app-preview.yml', () => {
  test('the trigger paths name files the starter has (app.json, src/**), the export command and the artifact folder match the app', () => {
    const wf = preview();
    assert.deepEqual(wf.on.pull_request.paths, ['app.json', 'src/**', 'pubspec.yaml', 'lib/**'], 'T16b: the Flutter paths come after the Expo ones');
    assert.ok(readdirSync(DIR).includes('app.json'));
    assert.ok(readdirSync(join(DIR, 'src')).length > 0);
    const steps = wf.jobs.preview.steps;
    assert.ok(steps.some((s) => /^npx --no-install expo export -p web$/m.test(s.run ?? '')), 'the export step');
    assert.ok(steps.some((s) => /^npm ci --ignore-scripts$/m.test(s.run ?? '')), 'the install step');
    assert.equal(json('app.json').expo.web.output, 'single', 'a static site');
    assert.ok(readdirSync(DIR).includes('package-lock.json'), 'npm ci needs the lock file');
    assert.match(read('.gitignore'), /^dist$/m, 'the export folder is not committed');
    assert.equal(steps.find((s) => s.uses?.startsWith('actions/upload-artifact@')).with.path, 'dist');
  });
});

describe('the checks catch what they claim', () => {
  const app = () => json('app.json');
  const pkg = () => json('package.json');

  test('app.json: name, slug, web platform, static output, no account binding', () => {
    assert.deepEqual(appProblems(app()), []);
    assert.deepEqual(codes(appProblems(null)), ['app-shape']);
    const bad = (patch) => codes(appProblems({ expo: { ...app().expo, ...patch } }));
    assert.deepEqual(bad({ name: ' ' }), ['app-name']);
    assert.deepEqual(bad({ slug: 'My App' }), ['app-slug']);
    assert.deepEqual(bad({ platforms: ['ios', 'android'] }), ['app-platform-web']);
    assert.deepEqual(bad({ web: { output: 'server' } }), ['app-web-output']);
    assert.deepEqual(bad({ extra: { eas: { projectId: 'x' } } }), ['app-account-bound']);
    assert.deepEqual(bad({ owner: 'someone' }), ['app-account-bound']);
  });

  test('package.json: exact versions, entry file, no install script, a test script', () => {
    assert.deepEqual(packageProblems(pkg(), exists), []);
    for (const v of ['^1.2.3', '~1.2.3', '*', 'latest', '1.2', 'github:a/b', '1.2.3-beta.1']) assert.equal(isPinned(v), false, v);
    assert.ok(codes(packageProblems({ ...pkg(), dependencies: { ...pkg().dependencies, expo: '^58.1.3' } }, exists)).includes('package-unpinned'));
    assert.ok(codes(packageProblems({ ...pkg(), dependencies: { expo: '58.1.3', react: '19.3.0' } }, exists)).includes('package-dependency'));
    assert.ok(codes(packageProblems({ ...pkg(), main: 'nope.ts' }, exists)).includes('package-main'));
    assert.ok(codes(packageProblems({ ...pkg(), scripts: { ...pkg().scripts, postinstall: 'node x.js' } }, exists)).includes('package-install-script'));
    assert.ok(codes(packageProblems({ ...pkg(), scripts: {} }, exists)).includes('package-test'));
  });

  test('package-lock.json: present, in step with package.json, only from the npm registry, with integrity hashes', () => {
    const lock = () => structuredClone(json('package-lock.json'));
    assert.deepEqual(codes(lockProblems(null, pkg())), ['lock-missing']);
    const stale = lock(); stale.packages[''].dependencies.expo = '57.0.0';
    assert.deepEqual(codes(lockProblems(stale, pkg())), ['lock-stale']);
    const foreign = lock(); foreign.packages['node_modules/react'].resolved = 'https://evil.example/react.tgz';
    assert.deepEqual(codes(lockProblems(foreign, pkg())), ['lock-host']);
    const noHash = lock(); delete noHash.packages['node_modules/react'].integrity;
    assert.deepEqual(codes(lockProblems(noHash, pkg())), ['lock-integrity']);
  });

  test('src/core: no React, React Native, Expo, browser global or UI import; comments may mention them', () => {
    const f = (text) => [{ path: 'src/core/a.ts', text }];
    for (const bad of ["import { View } from 'react-native';", "import React from 'react';", "import { x } from 'expo-file-system';", "import { a } from '../ui/texts';", "import A from './A.tsx';", 'const v = window.innerWidth;', "const m = await import('expo');"]) assert.deepEqual(codes(coreProblems(f(bad))), ['core-purity'], bad);
    assert.deepEqual(coreProblems(f("// import { View } from 'react-native';\n/* window.x */\nexport const a = 1;")), []);
    assert.deepEqual(coreProblems(f("import { b } from './items.ts';")), []);
  });

  test('T96e: a path with accents or a space, `require` and `vi.mock` are no use of a browser global; `document?.title` is', () => {
    const f = (text) => [{ path: 'src/core/a.ts', text }];
    const paths = ['./document.ts', './můj/document.ts', './my files/document.ts', '../\u010d/window.test.ts'];
    for (const path of paths) for (const text of [`import { a } from '${path}';`, `const m = await import("${path}");`, `const m = require('${path}');`, `vi.mock('${path}');`, `vi.mock( "${path}", () => ({}));`, `const m = await vi.importActual('${path}');`]) {
      assert.deepEqual(coreProblems(f(text)), [], text);
      assert.equal(coreProblems(f(`${text}\nexport const t = window.name;`)).length, 1, `${text} + real use`);
    }
    for (const text of ['const t = document?.title;', "const t = window?.['name'];", 'const t = document ?.title;', "const s = 'Sent from ' + document.title + ' app';", "const s = 'you require ' + document.title + ' app';", "const s = ['from ', document.title, 'x'];", "const s = 'from ' / document.title / 'x';", 'require(document.title);', "vi.mock('./x' + location.hash);", 'const s = `from "${document.title}"`;']) assert.equal(coreProblems(f(text)).length, 1, text);
    assert.deepEqual(coreProblems(f('const n = location ?.5 : 1;')), [], 'a number after a question mark');
  });

  test('a token or password value in a file is found; the bare name of a variable is not', () => {
    const f = (text) => [{ path: 'x.md', text }];
    assert.deepEqual(codes(secretProblems(f('EXPO_TOKEN=abcdEFGH1234567890'))), ['secret']);
    assert.deepEqual(codes(secretProblems(f('"PASSWORD": "hunter2hunter2hunter2"'))), ['secret']);
    assert.deepEqual(codes(secretProblems(f(`${'-'.repeat(5)}${['BEGIN', 'PRIVATE', 'KEY'].join(' ')}${'-'.repeat(5)}\nMIIE`))), ['secret']);
    assert.deepEqual(secretProblems(f('Put the token into the GitHub secret EXPO_TOKEN, never into a file.')), []);
  });

  test('README: all three languages with the artifact name and Expo Go; the raw template also with the title placeholder', () => {
    const all = Object.fromEntries(LIMITS.readmeLangs.map((l) => [l, read(`README.${l}.md`)]));
    assert.deepEqual(readmeProblems(all, { template: true }), []);
    const filled = Object.fromEntries(Object.entries(all).map(([l, t]) => [l, t.replaceAll('__APP_NAME__', 'Moje Appka')]));
    assert.deepEqual(readmeProblems(filled), [], 'a finished project has the name, not the placeholder');
    assert.deepEqual(codes(readmeProblems(filled, { template: true })).filter((c) => c === 'readme-content').length, 3, 'mutation: the template mode still demands the placeholder');
    assert.deepEqual(codes(readmeProblems({ ...all, de: undefined })), ['readme-missing']);
    assert.deepEqual(codes(readmeProblems({ ...all, cs: all.cs.replace(/web-preview/g, 'x') })), ['readme-content']);
  });
});

// T18a (#359): the same report as in the web starter; the file is a copy, a test keeps both identical.
describe('error report (T18a)', () => {
  const WEB = join(ROOT, 'templates', 'starter-app', 'web', 'src', 'core');
  test('error-report.ts and its test are identical to the web starter and green here', () => {
    for (const f of ['error-report.ts', 'error-report.test.ts']) assert.equal(read(`src/core/${f}`), readFileSync(join(WEB, f), 'utf8'), f);
    const out = execFileSync(process.execPath, ['--test', '--experimental-strip-types', 'src/core/error-report.test.ts'], { cwd: DIR, encoding: 'utf8', env: childEnv() });
    assert.match(out, /# fail 0/);
  });

  test('ErrorGate wraps the app in index.ts, uses a boundary and the global handler, opens the form with Linking, sends nothing itself, the repo setting is empty', () => {
    assert.match(read('index.ts'), /createElement\(ErrorGate, null, createElement\(App\)\)/);
    const gate = read('src/ui/ErrorGate.tsx');
    for (const re of [/getDerivedStateFromError/, /setGlobalHandler/, /Linking\.openURL/]) assert.match(gate, re);
    assert.doesNotMatch(gate, /fetch\(|XMLHttpRequest/);
    assert.match(read('src/ui/config.ts'), /REPORT_REPO = ''/);
    assert.equal(json('app.json').expo.version, '0.1.0', 'the version in the report comes from app.json');
  });
});

// T18b (#369): the same link check as in the web starter (a copy; a test keeps both identical), and the secret check of this starter knows Stripe keys.
describe('payments (T18b)', () => {
  const WEB = join(ROOT, 'templates', 'starter-app', 'web', 'src', 'core');
  test('payments.ts and its test are identical to the web starter and green here', () => {
    for (const f of ['payments.ts', 'payments.test.ts']) assert.equal(read(`src/core/${f}`), readFileSync(join(WEB, f), 'utf8'), f);
    const out = execFileSync(process.execPath, ['--test', '--experimental-strip-types', 'src/core/payments.test.ts'], { cwd: DIR, encoding: 'utf8', env: childEnv() });
    assert.match(out, /# fail 0/);
  });

  test('PayButton validates before it shows and opens the link with Linking; the link is empty by default; App wires the button and the thank-you; texts exist (parity above)', () => {
    assert.match(read('src/ui/config.ts'), /PAYMENT_LINK = ''/);
    const button = read('src/ui/PayButton.tsx');
    for (const re of [/paymentLink\(PAYMENT_LINK\)/, /if \(href === ''\) return null/, /Linking\.openURL\(href\)/]) assert.match(button, re);
    assert.doesNotMatch(button, /fetch\(|XMLHttpRequest/);
    const app = read('src/ui/App.tsx');
    for (const re of [/<PayButton label=\{t\.pay\} \/>/, /isPaidReturn\(/, /Linking\.getInitialURL/]) assert.match(app, re);
    assert.match(read('src/ui/texts.ts'), /pay: 'Pay'.*pay: 'Zaplatit'.*pay: 'Bezahlen'/s);
  });

  test('a Stripe secret key, restricted key or webhook secret in a file is found; a publishable key and a Payment Link are not', () => {
    const f = (text) => [{ path: 'x.ts', text }];
    for (const k of [['sk', '_live_'], ['sk', '_test_'], ['rk', '_live_'], ['whsec', '_']]) assert.deepEqual(codes(secretProblems(f(`const k = '${k.join('')}a1B2c3D4e5F6g7H8i9J0';`))), ['secret'], k.join(''));
    assert.deepEqual(secretProblems(f(`const pk = '${['pk', '_live_'].join('')}a1B2c3D4e5F6g7H8i9J0'; const l = 'https://buy.stripe.com/abc123';`)), []);
  });
});
