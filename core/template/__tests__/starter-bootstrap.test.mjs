// T14l (#341): the bootstrap writes the web starter into the NEW repository (never over a file that is there), the comment says what was kept, the dashboard card points at the advisor.
// OFFLINE: the lockfile maker is a fake (the real one runs `npm install --package-lock-only`).
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stagedInit } from '#core/setup/ci.mjs';
import { STARTER_PACKAGE, STARTER_LOCK, planStarterWrites, starterWebFiles } from '../starter-web.mjs';
import { starterLines } from '../advisor.mjs';
import { ADVISOR_REPO, advisorOf } from '#core/ui/extras.mjs';
import { validateStatus } from '#core/ui/status.mjs';
import { sampleStatus } from '#core/ui/__tests__/fixture.mjs';
import { render } from '#core/ui/render.mjs';

const BASE = { repo: 'acme/demo', ref: 'v1.2.3', sessions: 'claude-routines', packageJson: 'create', deploy: 'pages' };
const fakeLock = (text) => `{"lockfileVersion":3,"fake":${JSON.stringify(JSON.parse(text).name)}}\n`;
const dirs = [];
const fresh = () => { const d = mkdtempSync(join(tmpdir(), 't14l-')); dirs.push(d); return d; };
const read = (d, rel) => readFileSync(join(d, rel), 'utf8');
const run = (dir, extra = {}) => stagedInit({ ...BASE, dir, lockfile: fakeLock, ...extra });
process.on('exit', () => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

describe('starter in the bootstrap', () => {
  test('(a) web-pwa (and a missing app section / unsure) -> the starter files are in the repository, with its own package.json + lockfile instead of the placeholders', () => {
    for (const app of [{ profile: 'web-pwa' }, undefined, { profile: 'web-pwa', undecided: true }]) {
      const d = fresh();
      const r = run(d, { app, appName: 'Nákupy' });
      assert.equal(r.code, 0, r.lines.join('\n'));
      assert.equal(r.starter.status, 'written');
      for (const rel of ['index.html', 'vite.config.ts', 'public/manifest.webmanifest', 'public/sw.js', 'src/main.tsx']) assert.ok(existsSync(join(d, rel)), rel);
      assert.equal(JSON.parse(read(d, 'public/manifest.webmanifest')).name, 'Nákupy');
      const pkg = JSON.parse(read(d, STARTER_PACKAGE));
      assert.match(pkg.scripts.build, /vite build/);
      assert.ok(pkg.scripts.check && pkg.scripts['check:full'], 'the scripts the factory commands call exist');
      assert.match(read(d, STARTER_LOCK), /"fake":"app"|"fake":"nakupy"/);
      assert.ok(r.files.includes(STARTER_PACKAGE) && r.files.includes('public/sw.js'));
      assert.equal(r.files.filter((f) => f === STARTER_PACKAGE).length, 1);
    }
  });

  test('(a2) T96c: every file a starter README names is in the installed project (or is a link), and so are the tokens the app imports', () => {
    const d = fresh();
    assert.equal(run(d, { app: { profile: 'web-pwa' }, design: { choice: 'none', lang: 'en' } }).code, 0);
    assert.ok(existsSync(join(d, 'design/tokens.json')), 'src/ui/tokens.ts imports it');
    for (const lang of ['cs', 'en', 'de']) {
      const text = read(d, `README.${lang}.md`);
      const named = [...text.matchAll(/`((?:[\w.-]+\/)+[\w.-]*)`/g)].map((m) => m[1]);
      assert.ok(named.includes('src/ui/config.ts'), lang);
      for (const rel of named) assert.ok(existsSync(join(d, rel)), `README.${lang}.md names ${rel}`);
      const guide = /\]\(https:\/\/github\.com\/teamwain\/teamwain\/blob\/main\/(docs\/platby\.md)#([^)]+)\)/.exec(text);
      assert.ok(guide, `${lang}: the payments guide is a link`);
      const headings = readFileSync(join(import.meta.dirname, '..', '..', '..', guide[1]), 'utf8').match(/^## .+$/gm).map((h) => h.slice(3).toLowerCase());
      assert.ok(headings.includes(guide[2]), `${lang}: #${guide[2]}`);
    }
  });

  test('(b) an existing index.html is not overwritten and is named in the comment', () => {
    const d = fresh();
    writeFileSync(join(d, 'index.html'), '<p>mine</p>');
    const r = run(d, { app: { profile: 'web-pwa' } });
    assert.equal(r.code, 0);
    assert.equal(read(d, 'index.html'), '<p>mine</p>');
    assert.deepEqual(r.starter.skipped, ['index.html']);
    assert.ok(existsSync(join(d, 'public/sw.js')));
    assert.ok(starterLines(r.starter, 'en').join('\n').includes('`index.html`'));
  });

  test('(b2) an existing package.json is kept; the starter then writes no half pair (no lockfile of ours either)', () => {
    const d = fresh();
    writeFileSync(join(d, 'package.json'), '{"name":"own","scripts":{"build":"x","check":"x","check:full":"x"}}\n');
    const r = run(d, { app: { profile: 'web-pwa' } });
    assert.equal(r.code, 0);
    assert.equal(JSON.parse(read(d, 'package.json')).name, 'own');
    assert.ok(!existsSync(join(d, STARTER_LOCK)));
    assert.ok(r.starter.skipped.includes('package.json'));
  });

  test('(c) a second run changes nothing and reports nothing as skipped', () => {
    const d = fresh();
    assert.equal(run(d, { app: { profile: 'web-pwa' }, appName: 'Nákupy' }).code, 0);
    assert.match(read(d, 'src/core/storage.ts'), /APP = 'demo'/, 'the name of the repository reaches the app');
    const before = new Map([...starterWebFiles({ appName: 'Nákupy', repo: BASE.repo }).keys(), STARTER_LOCK].map((rel) => [rel, readFileSync(join(d, rel))]));
    const plan = planStarterWrites({ root: d, appName: 'Nákupy', repo: BASE.repo, lockfile: () => { throw new Error('must not be asked'); } });
    assert.equal(plan.status, 'nothing');
    assert.equal(plan.files.size, 0);
    assert.deepEqual(plan.skipped, []);
    for (const [rel, buf] of before) assert.ok(readFileSync(join(d, rel)).equals(buf), rel);
  });

  test('(d) python-data has its own starter since T17d (#435): it is not the web one (no sw.js, no index.html); the "other-profile" status still has one human sentence in en, cs, de (T14m #355 / T14g6 #384: see starter-native-bootstrap.test.mjs, starter-web-auth.test.mjs)', () => {
    const d = fresh();
    const r = run(d, { app: { profile: 'python-data' } });
    assert.equal(r.code, 0);
    assert.equal(r.starter.status, 'written');
    assert.ok(!existsSync(join(d, 'public/sw.js')) && !existsSync(join(d, 'index.html')));
    assert.ok(existsSync(join(d, 'src/app/dashboard.py')), 'the Python starter, not the web one');
    for (const lang of ['en', 'cs', 'de']) {
      assert.ok(starterLines(r.starter, lang).join('').length > 30, lang);
      assert.ok(starterLines({ status: 'other-profile' }, lang).join('').length > 30, `${lang}: other-profile`);
    }
  });

  test('(e) a hostile app name never reaches HTML / JSON unescaped', () => {
    const name = `"><script>alert(1)</script> \${x} ' \\`;
    const files = starterWebFiles({ appName: name });
    const html = files.get('index.html').data;
    assert.ok(!html.includes('<script>alert'), 'no raw script from the name');
    assert.ok(html.includes('&lt;script&gt;'));
    for (const rel of ['public/manifest.webmanifest', 'package.json']) assert.doesNotThrow(() => JSON.parse(files.get(rel).data), rel);
    assert.equal(JSON.parse(files.get('public/manifest.webmanifest').data).name, name.replace(/\s+/g, ' '));
    assert.match(JSON.parse(files.get('package.json').data).name, /^[a-z0-9-]+$/);
  });

  test('(g) no lockfile can be made -> the starter stays unwritten (the placeholders of init stay), the comment says so', () => {
    const d = fresh();
    const r = run(d, { app: { profile: 'web-pwa' }, lockfile: () => { throw new Error('npm offline'); } });
    assert.equal(r.code, 0);
    assert.equal(r.starter.status, 'failed');
    assert.ok(!existsSync(join(d, 'public/sw.js')));
    assert.ok(starterLines(r.starter, 'cs').join('').includes('nezapsala'));
  });

  test('mutation guard: the "never overwrite" protection is what test (b) relies on', () => {
    const d = fresh();
    mkdirSync(join(d, 'src'), { recursive: true });
    writeFileSync(join(d, 'src/main.tsx'), 'mine');
    const plan = planStarterWrites({ root: d, lockfile: fakeLock });
    assert.ok(!plan.files.has('src/main.tsx'));
    assert.deepEqual(plan.skipped, ['src/main.tsx']);
  });
});

describe('dashboard: card of the advisor', () => {
  const withAdvisor = (url) => ({ ...sampleStatus(), advisor: { url } });
  const URL_OK = `https://github.com/${ADVISOR_REPO}/blob/v0.2.0/templates/advisor/prompt.cs.md`;

  test('(f) status with the link and without it validates; an unknown field or a foreign link does not', () => {
    assert.deepEqual(validateStatus(sampleStatus()), []);
    assert.deepEqual(validateStatus(withAdvisor(URL_OK)), []);
    assert.deepEqual(validateStatus({ ...sampleStatus(), advisor: null }), []);
    assert.ok(validateStatus({ ...sampleStatus(), advisor: { url: URL_OK, extra: 1 } }).length);
    assert.ok(validateStatus({ ...sampleStatus(), advisor: { url: 'https://evil.example/templates/advisor/prompt.cs.md' } }).length);
    assert.ok(validateStatus({ ...sampleStatus(), advisor: { url: 'https://github.com/someone/else/blob/main/templates/advisor/prompt.cs.md' } }).length);
    assert.ok(validateStatus({ ...sampleStatus(), advisor: { url: URL_OK.replace('blob/v0.2.0', 'blob/v0.2.0%0A') } }).length);
    assert.ok(validateStatus({ ...sampleStatus(), advisorx: 1 }).length);
  });

  test('the field exists only while the profile is undecided or the `app` section is missing', () => {
    assert.match(advisorOf({ config: {}, lang: 'cs', ref: 'v1' }).url, /prompt\.cs\.md$/);
    assert.ok(advisorOf({ config: { app: { profile: 'web-pwa', undecided: true } }, lang: 'en', ref: 'v1' }));
    assert.equal(advisorOf({ config: { app: { profile: 'web-pwa' } }, lang: 'en', ref: 'v1' }), null);
    assert.equal(advisorOf({ config: { app: { profile: 'expo' } }, lang: 'de', ref: 'v1' }), null);
  });

  test('the page shows the card only with the field, in every language', () => {
    assert.ok(!render(sampleStatus(), 'en').includes('id="advisor"'));
    for (const lang of ['en', 'cs', 'de']) {
      const html = render(withAdvisor(URL_OK), lang);
      assert.ok(html.includes('id="advisor"'), lang);
      assert.ok(html.includes(URL_OK), lang);
    }
    assert.ok(render(withAdvisor(URL_OK), 'cs').includes('Nevíte, co postavit?'));
  });
});
