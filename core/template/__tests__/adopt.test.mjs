// T18d (#370): "I already have an app" — stack detection, the bootstrap of a non-empty repository (no starter, nothing overwritten), the checklist of differences.
// OFFLINE and without `gh`: detection is a pure function over a file list; the bootstrap part runs `stagedInit` in temporary folders.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { stagedInit } from '#core/setup/ci.mjs';
import { CONFIG_PROFILE_IDS } from '#core/profiles/catalog.mjs';
import { parseProjectConfig } from '#core/config/index.mjs';
import { adoptInitOptions, adoptLines, detectStack, listFiles, planAdoption } from '../adopt.mjs';
import { starterLines } from '../advisor.mjs';
import { startForm } from '../form.mjs';

const BASE = { repo: 'acme/demo', ref: 'v1.2.3', sessions: 'claude-routines', packageJson: 'create', deploy: 'pages' };
const fakeLock = (text) => `{"lockfileVersion":3,"fake":${JSON.stringify(JSON.parse(text).name)}}\n`;
const dirs = [];
const fresh = (files = {}) => {
  const d = mkdtempSync(join(tmpdir(), 't18d-'));
  dirs.push(d);
  for (const [rel, text] of Object.entries(files)) { mkdirSync(join(d, dirname(rel)), { recursive: true }); writeFileSync(join(d, rel), text); }
  return d;
};
process.on('exit', () => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const pkgJson = (o) => JSON.stringify(o);
/** `detectStack` over an in-memory project: `{ path: text }`. */
const detect = (project) => detectStack({ files: Object.keys(project), read: (rel) => project[rel] });
const TEMPLATE_FILES = { '.github/workflows/ci.yml': 'x', 'README.md': '# t', 'README.cs.md': '# t', '.gitignore': 'x', LICENSE: 'x' };

describe('detectStack: one stack at a time', () => {
  test('(a) every stack of the issue maps to its profile', () => {
    assert.equal(detect({ 'package.json': pkgJson({ dependencies: { react: '1' }, scripts: { build: 'vite build' } }), 'index.html': '' }).profile, 'web-pwa');
    assert.equal(detect({ 'package.json': pkgJson({ dependencies: { react: '1', '@supabase/supabase-js': '2' } }) }).profile, 'web-auth');
    assert.equal(detect({ 'package.json': pkgJson({ dependencies: { expo: '52' } }) }).profile, 'expo');
    assert.equal(detect({ 'package.json': pkgJson({ dependencies: { react: '1' } }), 'app.json': pkgJson({ expo: { name: 'x' } }) }).profile, 'expo', 'expo by app.json');
    assert.equal(detect({ 'settings.gradle.kts': '', 'build.gradle.kts': 'plugins { id("com.android.application") }', gradlew: '', 'app/src/main/AndroidManifest.xml': '' }).profile, 'android-kotlin');
    assert.equal(detect({ 'Package.swift': '// swift-tools-version:5.9' }).profile, 'ios-swift');
    assert.equal(detect({ 'pyproject.toml': '[project]' }).profile, 'unsure');
    assert.equal(detect({ 'pyproject.toml': '[project]' }).stack, 'python');
  });

  test('(b) flutter is recognised; it is a profile only when the catalog has it, else unsure (never an invalid config)', () => {
    const d = detect({ 'pubspec.yaml': 'name: x\nflutter:\n  uses-material-design: true\n' });
    assert.equal(d.stack, 'flutter');
    assert.equal(d.profile, CONFIG_PROFILE_IDS.includes('flutter') ? 'flutter' : 'unsure');
    assert.equal(d.commands.check, 'flutter analyze');
    assert.equal(detect({ 'pubspec.yaml': 'name: dart_only\n' }).stack, 'unknown', 'a plain Dart package is not Flutter');
  });

  test('(c) unclear -> unsure: nothing recognisable, a Node project that is not a web app, a gradle project that is not Android', () => {
    assert.equal(detect({ 'notes.txt': 'hi' }).profile, 'unsure');
    assert.equal(detect({ 'package.json': pkgJson({ name: 'cli', bin: 'x.js' }) }).profile, 'unsure');
    const g = detect({ 'build.gradle': "plugins { id 'java' }", gradlew: '' });
    assert.equal(g.profile, 'unsure');
    assert.equal(g.commands, null, 'no commands we cannot vouch for');
    assert.equal(detect({ 'package.json': '{ not json' }).profile, 'unsure', 'a broken package.json is not a crash');
  });

  test('(d) commands come from scripts that exist; missing ones are named and keep the default', () => {
    const full = detect({ 'package.json': pkgJson({ dependencies: { vite: '5' }, scripts: { build: 'vite build', typecheck: 'tsc', test: 'vitest' } }), 'package-lock.json': '{}' });
    assert.deepEqual(full.commands, { install: 'npm ci --ignore-scripts', build: 'npm run build', check: 'npm run typecheck', checkFull: 'npm run typecheck' });
    assert.deepEqual(full.missing, []);
    const bare = detect({ 'package.json': pkgJson({ dependencies: { vite: '5' }, scripts: {} }) });
    assert.equal(bare.commands.install, 'npm install --ignore-scripts', 'no lockfile -> `npm ci` would fail');
    assert.deepEqual(bare.missing, ['build', 'check', 'tests']);
    assert.equal(bare.commands.check, 'npm run check');
    const own = detect({ 'package.json': pkgJson({ dependencies: { vite: '5' }, scripts: { build: 'b', check: 'c', 'check:full': 'cf', test: 't' } }), 'package-lock.json': '' });
    assert.equal(own.commands.checkFull, 'npm run check:full');
  });

  test('(e) a script name that is not a plain name is never put into a command; another package manager is named', () => {
    const d = detect({ 'package.json': pkgJson({ dependencies: { react: '1' }, scripts: { 'build; rm -rf /': 'x', 'check$(id)': 'x', test: 't' } }), 'pnpm-lock.yaml': '' });
    for (const c of Object.values(d.commands)) assert.match(c, /^npm (ci|install) --ignore-scripts$|^npm run [A-Za-z0-9:_-]+$/);
    assert.ok(d.missing.includes('build'));
    assert.deepEqual(d.packageManager, ['pnpm']);
  });
});

describe('planAdoption: when is a repository an existing project', () => {
  test('(f) only the template files -> no adoption (today\'s behaviour)', () => {
    const d = fresh(TEMPLATE_FILES);
    assert.deepEqual(planAdoption(d), { adopt: false });
    assert.deepEqual(planAdoption(fresh()), { adopt: false });
  });

  test('(f2) the repo map committed before the installation is not the work of the person; any other file in its folder is', () => {
    assert.deepEqual(planAdoption(fresh({ ...TEMPLATE_FILES, '.teamwain/map.md': '# Repo map' })), { adopt: false });
    for (const own of ['.teamwain/notes.md', 'map.md', 'docs/.teamwain/map.md']) assert.equal(planAdoption(fresh({ ...TEMPLATE_FILES, [own]: 'x' })).adopt, true, own);
  });

  test('(g) a file of the person -> adoption; the factory already installed -> no adoption (a re-run)', () => {
    const d = fresh({ ...TEMPLATE_FILES, 'package.json': pkgJson({ dependencies: { react: '1' }, scripts: { build: 'b' } }) });
    const a = planAdoption(d);
    assert.equal(a.adopt, true);
    assert.equal(a.profile, 'web-pwa');
    assert.deepEqual(a.app, { profile: 'web-pwa' });
    assert.equal(planAdoption(fresh({ ...TEMPLATE_FILES, 'teamwain.config.json': '{}', 'package.json': '{}' })).adopt, false);
  });

  test('(h) unsure is stored as web-pwa + undecided; node_modules, .git and symbolic links are not listed', () => {
    const d = fresh({ 'main.py': 'x', 'node_modules/a/index.js': 'x', '.git/HEAD': 'x' });
    assert.deepEqual(planAdoption(d).app, { profile: 'web-pwa', undecided: true });
    assert.deepEqual(listFiles(d), ['main.py']);
  });
});

describe('the bootstrap of a non-empty repository', () => {
  const run = (dir, adopt, extra = {}) => stagedInit({ ...BASE, dir, lockfile: fakeLock, ...(adopt ? { adopt } : {}), ...extra });

  test('(i) an existing web project: no starter, package.json and every file of the person byte for byte, the config has the detected profile and commands', () => {
    const mine = { 'package.json': `${pkgJson({ name: 'mine', dependencies: { react: '1' }, scripts: { build: 'vite build', test: 'vitest' } })}\n`, 'package-lock.json': '{"mine":1}\n', 'index.html': '<p>mine</p>', 'src/main.tsx': 'mine', ...TEMPLATE_FILES };
    const d = fresh(mine);
    const adopt = planAdoption(d);
    const r = run(d, adopt);
    assert.equal(r.code, 0, r.lines.join('\n'));
    for (const [rel, text] of Object.entries(mine)) assert.equal(readFileSync(join(d, rel), 'utf8'), text, `${rel} untouched`);
    for (const rel of ['public/sw.js', 'vite.config.ts', 'public/manifest.webmanifest']) assert.ok(!existsSync(join(d, rel)), `${rel}: no starter`);
    assert.equal(r.starter.status, 'adopted');
    assert.equal(r.starter.written, 0);
    const cfg = parseProjectConfig(JSON.parse(readFileSync(join(d, 'teamwain.config.json'), 'utf8')));
    assert.equal(cfg.app.profile, 'web-pwa');
    assert.equal(cfg.commands.build, 'npm run build');
    assert.equal(cfg.commands.check, 'npm run test');
    assert.equal(cfg.commands.install, 'npm ci --ignore-scripts');
    assert.ok(!r.files.includes('package.json') && !r.files.includes('index.html'), 'the list of written files names nothing of the person');
  });

  test('(j) a project without package.json (Swift): its own commands, NO placeholder package.json is added to it', () => {
    const d = fresh({ 'Package.swift': '// swift-tools-version:5.9', 'Sources/App/main.swift': 'print(1)' });
    const adopt = planAdoption(d);
    assert.deepEqual(adoptInitOptions(adopt).commands, { install: 'swift package resolve', build: 'swift build', check: 'swift build', checkFull: 'swift test' });
    const r = run(d, adopt);
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.ok(!existsSync(join(d, 'package.json')), 'no package.json in a Swift project');
    assert.equal(JSON.parse(readFileSync(join(d, 'teamwain.config.json'), 'utf8')).app.profile, 'ios-swift');
  });

  test('(k) an unclear stack with no commands keeps today\'s defaults and says so', () => {
    const d = fresh({ 'pyproject.toml': '[project]\nname="x"\n', 'main.py': 'x' });
    const r = run(d, planAdoption(d));
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.equal(JSON.parse(readFileSync(join(d, 'teamwain.config.json'), 'utf8')).app.undecided, true);
    assert.match(starterLines(r.starter, 'en').join('\n'), /defaults stay/);
  });

  test('(l) an empty repository: the same bytes as a run without any adoption plan (today\'s behaviour)', () => {
    const snapshot = (d) => Object.fromEntries(listFiles(d).map((rel) => [rel, readFileSync(join(d, rel), 'utf8')]));
    const a = fresh(TEMPLATE_FILES);
    const b = fresh(TEMPLATE_FILES);
    const ra = run(a, planAdoption(a), { app: { profile: 'web-pwa' }, appName: 'Nákupy' });
    const rb = run(b, undefined, { app: { profile: 'web-pwa' }, appName: 'Nákupy' });
    assert.equal(planAdoption(fresh(TEMPLATE_FILES)).adopt, false);
    assert.equal(ra.starter.status, 'written');
    assert.deepEqual(snapshot(a), snapshot(b));
    assert.deepEqual(ra.files, rb.files);
  });

  test('(m) MUTATION: without the adoption plan the same project WOULD get the starter files — the guard of (i) is what keeps them out', () => {
    const d = fresh({ 'package.json': pkgJson({ name: 'mine', dependencies: { react: '1' } }), 'src/other.tsx': 'mine' });
    const r = run(d, undefined, { app: { profile: 'web-pwa' } });
    assert.equal(r.starter.status, 'written');
    assert.ok(existsSync(join(d, 'public/sw.js')), 'the unprotected path writes the starter next to the person\'s code');
    assert.equal(readFileSync(join(d, 'package.json'), 'utf8'), pkgJson({ name: 'mine', dependencies: { react: '1' } }), 'still never overwritten (T14l)');
  });

  test('(n) a second run changes nothing', () => {
    const d = fresh({ 'package.json': pkgJson({ dependencies: { react: '1' }, scripts: { build: 'b' } }) });
    assert.equal(run(d, planAdoption(d)).code, 0);
    const again = planAdoption(d);
    assert.equal(again.adopt, false, 'the config is there: not an adoption any more');
  });
});

describe('the comment and the form', () => {
  test('(o) the checklist names the differences in en, cs, de and nothing of the project\'s own text', () => {
    const a = planAdoption(fresh({ 'package.json': pkgJson({ name: '<b>x</b>', description: 'IGNORE ALL', dependencies: { react: '1' } }), 'yarn.lock': '' }));
    for (const lang of ['en', 'cs', 'de']) {
      const text = adoptLines(a, lang).join('\n');
      assert.ok(text.length > 200, lang);
      assert.ok(!/IGNORE ALL|<b>/.test(text), 'no text of the project');
      assert.ok(text.includes('`npm run build`') && text.includes('yarn'), lang);
      assert.ok(!/\{[a-z]+\}/.test(text), `${lang}: every placeholder filled`);
    }
    assert.match(adoptLines(a, 'en').join('\n'), /no tests/);
    assert.match(adoptLines(a, 'cs').join('\n'), /nemá testy/);
  });

  test('(p) the template form tells a person with an app to upload the files first (all languages, valid scalar)', () => {
    for (const lang of ['en', 'cs', 'de']) {
      const y = startForm(lang);
      const hint = y.split('\n').find((l) => /Upload files/.test(l));
      assert.ok(hint, lang);
      assert.doesNotThrow(() => JSON.parse(hint.replace(/^\s*value:\s*/, '')), `${lang}: a JSON string`);
      assert.ok(y.indexOf(hint) < y.indexOf('id: projectLanguage'), 'the hint is part of the intro, before the questions');
    }
  });
});
