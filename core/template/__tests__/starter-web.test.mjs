// T14f (#320): the web starter (profiles web-pwa / unsure): valid manifest, working service worker, src/core free of the UI, its own tests green, texts in en + cs + de.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { scanText } from '#core/security/secrets.mjs';
import vm from 'node:vm';
import { STARTER_WEB_DIR, shortName, slugify, starterWebFiles } from '../starter-web.mjs';
// Loaded by absolute URL, not by a relative import across areas (coupling gate).
const { checkDir, coreProblems, htmlProblems, manifestProblems, pngSize, swProblems } = await import(pathToFileURL(join(STARTER_WEB_DIR, 'scripts', 'check-starter.mjs')).href);

function render(opts) {
  const dir = mkdtempSync(join(tmpdir(), 'teamwain-t14f-'));
  for (const [rel, f] of starterWebFiles(opts)) { mkdirSync(dirname(join(dir, rel)), { recursive: true }); writeFileSync(join(dir, rel), f.data); }
  return dir;
}
// A child `node --test` started from inside a test run stays silent when it inherits the parent's test context.
const childEnv = () => { const { NODE_TEST_CONTEXT, ...rest } = process.env; return { ...rest, NODE_NO_WARNINGS: '1' }; };
const codes = (list) => list.map((p) => p.code);
const manifest = () => JSON.parse(readFileSync(join(STARTER_WEB_DIR, 'public/manifest.webmanifest'), 'utf8').replaceAll('__APP_NAME__', 'App').replaceAll('__APP_SHORT_NAME__', 'App'));
const icons = { exists: () => true, png: () => ({ width: 192, height: 192 }) };
const fixedIcons = (sizes) => ({ exists: (p) => p in sizes, png: (p) => (sizes[p] ? { width: sizes[p], height: sizes[p] } : null) });

describe('the starter as shipped', () => {
  test('a rendered starter passes every check (manifest, index.html, service worker, src/core)', () => {
    const dir = render({ appName: 'Nákupy' });
    try { assert.deepEqual(checkDir(dir), []); } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test('the raw template passes the checks too (placeholders are accepted by the standalone script)', () => {
    assert.deepEqual(checkDir(STARTER_WEB_DIR), []);
  });

  test('the starter has its own green tests (npm test of the generated project) and the icons are real PNGs of the declared sizes', () => {
    const dir = render({});
    try {
      const out = execFileSync(process.execPath, ['--test', '--experimental-strip-types', 'src/core/items.test.ts'], { cwd: dir, encoding: 'utf8', env: childEnv() });
      assert.match(out, /# fail 0/);
      for (const [file, size] of [['icon-192', 192], ['icon-512', 512], ['icon-maskable-512', 512], ['apple-touch-icon', 180]]) {
        assert.deepEqual(pngSize(readFileSync(join(dir, `public/icons/${file}.png`))), { width: size, height: size });
      }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test('the UI texts exist in en, cs and de with the same keys; the language picker falls back to en', () => {
    const script = "import('./src/ui/texts.ts').then((m) => console.log(JSON.stringify({ keys: Object.fromEntries(Object.entries(m.TEXTS).map(([k, v]) => [k, Object.keys(v).sort()])), picked: [m.pickLang(['cs-CZ']), m.pickLang(['fr', 'de-AT']), m.pickLang([])] })))";
    const out = JSON.parse(execFileSync(process.execPath, ['--experimental-strip-types', '-e', script], { cwd: STARTER_WEB_DIR, encoding: 'utf8', env: childEnv() }));
    assert.deepEqual(Object.keys(out.keys).sort(), ['cs', 'de', 'en']);
    assert.ok(out.keys.en.length >= 6);
    assert.deepEqual(out.keys.cs, out.keys.en);
    assert.deepEqual(out.keys.de, out.keys.en);
    assert.deepEqual(out.picked, ['cs', 'de', 'en']);
  });

  test('all files have at most 350 lines', () => {
    const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]));
    for (const f of walk(STARTER_WEB_DIR).filter((p) => /\.(m?js|tsx?|json|html|css|webmanifest)$/.test(p))) assert.ok(readFileSync(f, 'utf8').split('\n').length <= 350, f);
  });
});

describe('rendering', () => {
  test('hostile app names land as data: valid JSON, escaped HTML, a safe package name', () => {
    const name = '"><script>alert(1)</script> & \\ \'x\'';
    const files = starterWebFiles({ appName: name });
    assert.equal(JSON.parse(files.get('public/manifest.webmanifest').data).name, name.replace(/\s+/g, ' '));
    const html = files.get('index.html').data;
    assert.ok(!html.includes('<script>alert'), 'no raw tag from the name');
    assert.match(html, /<title>&quot;&gt;&lt;script&gt;/);
    assert.match(JSON.parse(files.get('package.json').data).name, /^[a-z0-9]+(-[a-z0-9]+)*$/);
  });

  test('the data of the app are kept under the name of the repository: two projects of one owner never share a list', () => {
    const app = (o) => /export const APP = '(.*)';/.exec(starterWebFiles(o).get('src/core/storage.ts').data)[1];
    assert.deepEqual([app({ repo: 'acme/Shop.v2', appName: 'Můj' }), app({ repo: 'acme/wages', appName: 'Můj' })], ['Shop.v2', 'wages']);
    assert.deepEqual([app({ appName: 'Nákupy' }), app({ appName: 'Nákupy', repo: "acme/x'y" })], ['nakupy', 'nakupy'], 'no usable name = the slug');
    for (const profile of ['web-pwa', 'web-auth']) {
      const src = [...starterWebFiles({ repo: 'acme/shop', profile })].filter(([f]) => /^src\/.*\.tsx?$/.test(f) && !/\.test\./.test(f)).map(([, f]) => String(f.data)).join('\n');
      assert.doesNotMatch(src, /(?:get|set)Item\(\s*['"`]/, 'no key without the name of the app');
      assert.doesNotMatch(src, /_KEY = ['"`]/);
    }
  });

  test('slugify and shortName', () => {
    assert.equal(slugify('Nákupy rodiny'), 'nakupy-rodiny');
    assert.equal(slugify('!!!'), 'app');
    assert.equal(slugify('a'.repeat(100)).length, 40);
    assert.equal(shortName('Nákupy'), 'Nákupy');
    assert.equal(shortName('Nákupy rodiny Novákových'), 'Nákupy');
    assert.equal(shortName('Superdlouhéjménobezmezer'), 'Superdlouhéj');
  });

  test('no name or a blank name uses the fallback; binaries are copied verbatim', () => {
    for (const appName of [undefined, '   ', 42]) assert.equal(JSON.parse(starterWebFiles({ appName }).get('public/manifest.webmanifest').data).name, 'My app');
    const icon = starterWebFiles({}).get('public/icons/icon-192.png').data;
    assert.ok(Buffer.isBuffer(icon));
    assert.deepEqual(icon, readFileSync(join(STARTER_WEB_DIR, 'public/icons/icon-192.png')));
  });
});

describe('manifest check', () => {
  test('the starter manifest is fine; every defect is reported with its own code', () => {
    const ok = fixedIcons({ 'icons/icon-192.png': 192, 'icons/icon-512.png': 512, 'icons/icon-maskable-512.png': 512 });
    assert.deepEqual(manifestProblems(manifest(), ok), []);
    const bad = (patch, files = ok) => codes(manifestProblems({ ...manifest(), ...patch }, files));
    assert.ok(bad({ name: '' }).includes('manifest-name'));
    assert.ok(bad({ short_name: 'x'.repeat(13) }).includes('manifest-short_name-long'));
    assert.ok(bad({ start_url: '/' }).includes('manifest-start_url'));
    assert.ok(bad({ scope: 'https://evil.example/' }).includes('manifest-scope'));
    assert.ok(bad({ start_url: '../up' }).includes('manifest-start_url'));
    assert.ok(bad({ display: 'browser' }).includes('manifest-display'));
    assert.ok(bad({ theme_color: 'blue' }).includes('manifest-theme_color'));
    assert.ok(bad({ icons: [] }).includes('manifest-icons'));
    assert.ok(bad({ icons: [{ src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' }] }).includes('icon-required'), 'no 512 icon');
    assert.ok(bad({ icons: manifest().icons.map((i) => ({ ...i, sizes: '96x96' })) }).includes('icon-size'));
    assert.ok(bad({ icons: [{ src: 'nope.png', sizes: '192x192' }] }).includes('icon-missing'));
    assert.ok(bad({ icons: [{ src: '/abs.png', sizes: '192x192' }] }).includes('icon-src'));
    assert.ok(bad({ icons: manifest().icons.filter((i) => i.purpose !== 'maskable') }).includes('icon-maskable'));
    assert.deepEqual(codes(manifestProblems(null, icons)), ['manifest-shape']);
    assert.deepEqual(codes(manifestProblems([], icons)), ['manifest-shape']);
  });

  test('an icon that is not a PNG is refused', () => {
    assert.ok(codes(manifestProblems(manifest(), { exists: () => true, png: () => null })).includes('icon-not-png'));
    assert.equal(pngSize(Buffer.from('GIF89a................................')), null);
  });

  test('index.html: manifest link, viewport, theme colour, apple icon', () => {
    const html = readFileSync(join(STARTER_WEB_DIR, 'index.html'), 'utf8');
    const exists = (p) => p === 'manifest.webmanifest';
    assert.deepEqual(htmlProblems(html, exists), []);
    assert.deepEqual(codes(htmlProblems(html.replace(/<link rel="manifest"[^>]*>/, ''), exists)), ['html-manifest-link']);
    assert.deepEqual(codes(htmlProblems(html, () => false)), ['html-manifest-target']);
    assert.deepEqual(codes(htmlProblems('<html></html>', exists)), ['html-manifest-link', 'html-viewport', 'html-theme-color', 'html-apple-icon']);
  });
});

describe('service worker', () => {
  const sw = readFileSync(join(STARTER_WEB_DIR, 'public/sw.js'), 'utf8');

  test('static check: handlers, precache list, offline fallback', () => {
    assert.deepEqual(swProblems(sw, () => true), []);
    assert.ok(codes(swProblems(sw.replace(/addEventListener\(\s*'fetch'/, "addEventListener('other'"), () => true)).includes('sw-fetch'));
    assert.ok(codes(swProblems(sw, (p) => p !== 'icons/icon-512.png')).includes('sw-shell-missing'));
    assert.ok(codes(swProblems(sw.replace('const SHELL', 'const OTHER'), () => true)).includes('sw-shell'));
    assert.ok(codes(swProblems(sw.replace("caches.match('./index.html')", 'null'), () => true)).includes('sw-offline-fallback'));
  });

  test('behaviour: precaches on install, serves the shell for an offline navigation, drops old caches on activate', async () => {
    const stores = new Map([['app-shell-old', new Map()]]);
    const handlers = {};
    const cachesApi = {
      open: async (name) => { if (!stores.has(name)) stores.set(name, new Map()); const s = stores.get(name); return { addAll: async (urls) => urls.forEach((u) => s.set(u, `body:${u}`)), match: async (r) => s.get(typeof r === 'string' ? r : r.url), put: async (r, res) => s.set(r.url, res) }; },
      match: async (r) => { for (const s of stores.values()) if (s.has(r)) return s.get(r); return undefined; },
      keys: async () => [...stores.keys()],
      delete: async (k) => stores.delete(k),
    };
    const self = { location: { origin: 'https://x.github.io' }, addEventListener: (t, h) => { handlers[t] = h; }, skipWaiting: async () => {}, clients: { claim: async () => {} } };
    vm.runInNewContext(sw, { self, caches: cachesApi, fetch: async () => { throw new Error('offline'); }, URL });
    const run = async (type, event) => { let p; handlers[type]({ ...event, waitUntil: (x) => { p = x; }, respondWith: (x) => { p = x; } }); return p; };
    await run('install', {});
    assert.ok(stores.get('app-shell-v1').has('./index.html'));
    await run('activate', {});
    assert.ok(!stores.has('app-shell-old'), 'old cache removed');
    assert.equal(await run('fetch', { request: { method: 'GET', mode: 'navigate', url: 'https://x.github.io/repo/' } }), 'body:./index.html');
    let touched = false;
    handlers.fetch({ request: { method: 'POST', url: 'https://x.github.io/a' }, respondWith: () => { touched = true; } });
    handlers.fetch({ request: { method: 'GET', url: 'https://other.example/a' }, respondWith: () => { touched = true; } });
    assert.equal(touched, false, 'non-GET and cross-origin requests are left alone');
  });
});

describe('src/core stays free of the UI', () => {
  const file = (text, path = 'src/core/x.ts') => [{ path, text }];
  test('browser globals, framework and UI imports are reported; comments and the word in a string-free context are not', () => {
    assert.deepEqual(coreProblems(file('export const a = 1;\n// uses document.title in a comment only\n/* window.x */')), []);
    assert.ok(coreProblems(file('const t = document.title;')).length);
    assert.ok(coreProblems(file('localStorage.setItem("a", "b");')).length);
    assert.ok(coreProblems(file("import { h } from 'preact';")).length);
    assert.ok(coreProblems(file("import { App } from '../ui/App.tsx';")).length);
    assert.ok(coreProblems(file("import './x.css';")).length);
  });
  test('T96c: a file of the project may be named like a browser global; real use next to such an import is still reported', () => {
    for (const name of ['document', 'window', 'location', 'history']) {
      for (const text of [`import { a } from './${name}.ts';`, `export * from "../core/${name}.ts";`, `import './${name}.ts';`, `const m = await import('./${name}.ts');`]) {
        assert.deepEqual(coreProblems(file(text)), [], text);
        assert.equal(coreProblems(file(`${text}\nexport const t = ${name}.title;`)).length, 1, `${text} + real use`);
      }
    }
    for (const text of ["const s = 'Sent from ' + document.title + ' app';", "const s = 'from'+document.title+'x';", "import(document.title);", "import('./x' + location.hash);"]) assert.equal(coreProblems(file(text)).length, 1, text);
    assert.equal(coreProblems(file("import { h } from 'preact';")).length, 1, 'the path still counts for the framework check');
  });
  test('T96e: a path with accents or a space, `require` and `vi.mock` are no use of a browser global; `document?.title` is', () => {
    const paths = ['./document.ts', './můj/document.ts', './my files/document.ts', '../\u010d/window.test.ts'];
    for (const path of paths) for (const text of [`import { a } from '${path}';`, `const m = await import("${path}");`, `const m = require('${path}');`, `vi.mock('${path}');`, `vi.mock( "${path}", () => ({}));`, `const m = await vi.importActual('${path}');`]) {
      assert.deepEqual(coreProblems(file(text)), [], text);
      assert.equal(coreProblems(file(`${text}\nexport const t = window.name;`)).length, 1, `${text} + real use`);
    }
    for (const text of ['const t = document?.title;', "const t = window?.['name'];", 'const t = document ?.title;', "const s = 'Sent from ' + document.title + ' app';", "const s = 'you require ' + document.title + ' app';", "const s = ['from ', document.title, 'x'];", "const s = 'from ' / document.title / 'x';", 'require(document.title);', "vi.mock('./x' + location.hash);", 'const s = `from "${document.title}"`;']) assert.equal(coreProblems(file(text)).length, 1, text);
    assert.deepEqual(coreProblems(file('const n = location ?.5 : 1;')), [], 'a number after a question mark');
  });
  test('a polluted core in a rendered starter makes the check fail', () => {
    const dir = render({});
    try {
      writeFileSync(join(dir, 'src/core/bad.ts'), 'export const w = window.innerWidth;\n');
      assert.deepEqual(codes(checkDir(dir)), ['core-purity']);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

// T18a (#359): "Report the error" — the app holds no token; a caught error becomes a prefilled issue form of the app repository.
describe('error report (T18a)', () => {
  const CORE = join(STARTER_WEB_DIR, 'src', 'core');
  const FORM = join(STARTER_WEB_DIR, '..', '..', 'issue-forms', 'app-error.yml');
  const runTests = (dir) => execFileSync(process.execPath, ['--test', '--experimental-strip-types', 'src/core/error-report.test.ts'], { cwd: dir, encoding: 'utf8', env: childEnv() });

  test('the starter has its own tests of the report and they are green', () => {
    assert.match(runTests(STARTER_WEB_DIR), /# fail 0/);
  });

  test('mutation: switching the redaction off makes the starter test fail (the test really guards the protection)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'teamwain-t18a-'));
    try {
      mkdirSync(join(dir, 'src', 'core'), { recursive: true });
      const src = readFileSync(join(CORE, 'error-report.ts'), 'utf8');
      writeFileSync(join(dir, 'src/core/error-report.test.ts'), readFileSync(join(CORE, 'error-report.test.ts'), 'utf8'));
      const mutants = {
        'no redaction': src.replace('for (const re of SENSITIVE) out = out.replace(re, REDACTED);', ''),
        'query and hash kept': src.replace("([^?#]*)/i);", "([^]*)/i);"),
        'no length limit': src.replace('return out.length > max ?', 'return false ?'),
        'fingerprint depends on numbers': src.replace(".replace(/\\d+/g, '#')", ''),
        'any repository accepted': src.replace('/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\\/[A-Za-z0-9._-]{1,100}$/.test(repo.trim())', 'true'),
      };
      for (const [name, mutated] of Object.entries(mutants)) {
        assert.notEqual(mutated, src, `${name}: the mutation did not change the file`);
        writeFileSync(join(dir, 'src/core/error-report.ts'), mutated);
        assert.throws(() => runTests(dir), undefined, `${name}: the starter test stayed green`);
      }
      writeFileSync(join(dir, 'src/core/error-report.ts'), src);
      assert.match(runTests(dir), /# fail 0/, 'the unmodified file is green in the same setup');
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test('the issue form has the labels, the field the app fills and no secret; the bootstrap writes it into the new repository', () => {
    const form = readFileSync(FORM, 'utf8');
    assert.match(form, /labels: \["teamwain:bug", "app-error"\]/);
    assert.match(form, /id: report\b/);
    assert.ok(readFileSync(join(CORE, 'error-report.ts'), 'utf8').includes("template: 'app-error.yml'"));
    assert.match(form, /Do not paste passwords or keys/);
    const files = starterWebFiles({ appName: 'Nákupy' });
    assert.equal(Buffer.from(files.get('.github/ISSUE_TEMPLATE/app-error.yml').data).toString('utf8'), form);
  });

  test('the UI wires it: ErrorGate wraps the app, handles error + unhandledrejection, texts exist (parity is checked above), the repo setting is empty by default, no token', () => {
    const main = readFileSync(join(STARTER_WEB_DIR, 'src/main.tsx'), 'utf8');
    assert.match(main, /<ErrorGate><App \/><\/ErrorGate>/);
    const gate = readFileSync(join(STARTER_WEB_DIR, 'src/ui/ErrorGate.tsx'), 'utf8');
    for (const re of [/addEventListener\('error'/, /addEventListener\('unhandledrejection'/, /useErrorBoundary/, /rel="noopener noreferrer"/]) assert.match(gate, re);
    assert.doesNotMatch(gate, /fetch\(|XMLHttpRequest|sendBeacon/, 'nothing is sent by the app itself');
    assert.match(readFileSync(join(STARTER_WEB_DIR, 'src/ui/config.ts'), 'utf8'), /REPORT_REPO = ''/);
    assert.doesNotMatch(readFileSync(join(STARTER_WEB_DIR, 'src/ui/config.ts'), 'utf8'), /gh[pousr]_|github_pat_|token['"]?\s*[:=]\s*['"]\w/i);
  });
});

// T18b (#369): "Pay" button = a Stripe Payment Link, no server, no secret key. The app only holds a public link that is validated before it is shown.
describe('payments (T18b)', () => {
  const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
  const CORE = join(STARTER_WEB_DIR, 'src', 'core');
  const runTests = (dir) => execFileSync(process.execPath, ['--test', '--experimental-strip-types', 'src/core/payments.test.ts'], { cwd: dir, encoding: 'utf8', env: childEnv() });

  test('the starter has its own tests of the link check and they are green', () => {
    assert.match(runTests(STARTER_WEB_DIR), /# fail 0/);
  });

  test('mutation: switching a protection off makes the starter test fail (the test really guards it)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'teamwain-t18b-'));
    try {
      mkdirSync(join(dir, 'src', 'core'), { recursive: true });
      const src = readFileSync(join(CORE, 'payments.ts'), 'utf8');
      writeFileSync(join(dir, 'src/core/payments.test.ts'), readFileSync(join(CORE, 'payments.test.ts'), 'utf8'));
      const mutants = {
        'any host accepted': src.replace('if (!PAYMENT_LIMITS.hosts.includes(host)) return \'\';', ''),
        'http accepted': src.replace('^https:', '^https?:'),
        'host matched by prefix': src.replace('!PAYMENT_LIMITS.hosts.includes(host)', '!PAYMENT_LIMITS.hosts.some((h) => host.startsWith(h))'),
        'no length limit': src.replace('if (path.length > PAYMENT_LIMITS.pathMax || query.length > PAYMENT_LIMITS.queryMax) return \'\';', ''),
        'empty link accepted': src.replace("/([A-Za-z0-9_\\-./]+)", "/([A-Za-z0-9_\\-./]*)"),
        'paid=0 counts as paid': src.replace('p === `${PAYMENT_LIMITS.returnParam}=${PAYMENT_LIMITS.returnValue}`', 'p.startsWith(PAYMENT_LIMITS.returnParam)'),
      };
      for (const [name, mutated] of Object.entries(mutants)) {
        assert.notEqual(mutated, src, `${name}: the mutation did not change the file`);
        writeFileSync(join(dir, 'src/core/payments.ts'), mutated);
        assert.throws(() => runTests(dir), undefined, `${name}: the starter test stayed green`);
      }
      writeFileSync(join(dir, 'src/core/payments.ts'), src);
      assert.match(runTests(dir), /# fail 0/, 'the unmodified file is green in the same setup');
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test('the UI wires it: the link is empty by default (no button), PayButton validates before it shows, nothing is sent, no Stripe key anywhere, texts have pay + thanks', () => {
    const config = readFileSync(join(STARTER_WEB_DIR, 'src/ui/config.ts'), 'utf8');
    assert.match(config, /PAYMENT_LINK = ''/);
    const button = readFileSync(join(STARTER_WEB_DIR, 'src/ui/PayButton.tsx'), 'utf8');
    assert.match(button, /paymentLink\(PAYMENT_LINK\)/);
    assert.match(button, /if \(href === ''\) return null/);
    assert.match(button, /rel="noopener noreferrer"/);
    assert.doesNotMatch(button, /fetch\(|XMLHttpRequest|sendBeacon/);
    const app = readFileSync(join(STARTER_WEB_DIR, 'src/ui/App.tsx'), 'utf8');
    assert.match(app, /isPaidReturn\(location\.search\)/);
    assert.match(app, /<PayButton label=\{t\.pay\} \/>/);
    for (const f of ['src/core/payments.ts', 'src/ui/config.ts', 'src/ui/PayButton.tsx', 'src/ui/App.tsx']) {
      assert.deepEqual(scanText(readFileSync(join(STARTER_WEB_DIR, f), 'utf8')), [], `${f}: a secret in the app`);
    }
    const script = "import('./src/ui/texts.ts').then((m) => console.log(JSON.stringify(Object.fromEntries(Object.entries(m.TEXTS).map(([k, v]) => [k, [v.pay, v.thanks, v.thanksHint].every((x) => typeof x === 'string' && x.length > 0)])))))";
    const ok = JSON.parse(execFileSync(process.execPath, ['--experimental-strip-types', '-e', script], { cwd: STARTER_WEB_DIR, encoding: 'utf8', env: childEnv() }));
    assert.deepEqual(ok, { en: true, cs: true, de: true });
  });

  test('T96e: the comment by the setting links the guide in the public repository, it is not in the project', () => {
    const config = readFileSync(join(STARTER_WEB_DIR, 'src', 'ui', 'config.ts'), 'utf8');
    assert.equal(config.split('platby.md').length, 2);
    assert.ok(config.includes('(https://github.com/teamwain/teamwain/blob/main/docs/platby.md)'));
  });

  test('the docs explain it in en, cs and de and name the public link, the redirect and the limits; no secret value', () => {
    const doc = readFileSync(join(ROOT, 'docs', 'platby.md'), 'utf8');
    for (const re of [/## English/, /## Česky/, /## Deutsch/, /https:\/\/buy\.stripe\.com\//, /\?paid=1/, /PAYMENT_LINK/, /docs\.stripe\.com\/payment-links/]) assert.match(doc, re);
    assert.equal((doc.match(/PAYMENT_LINK/g) ?? []).length >= 3, true, 'each language mentions the setting');
    assert.deepEqual(scanText(doc), []);
  });
});
