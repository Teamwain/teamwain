// T95f2 (#955): the part about the mobile app in `teamwain inspect` and `teamwain takeover plan`, over projects made in temporary folders. No network.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { loadSchema, parseProjectConfig } from '#core/config/index.mjs';
import { LANGUAGES, missingKeys, resetMissing } from '#core/i18n/index.mjs';
import { isReleaseOn } from '#core/mobile/settings.mjs';
import { listFiles } from '#core/template/adopt.mjs';
import { run } from '#bin/teamwain.mjs';
import { inspectFolder } from '../disk.mjs';
import { inspectProject } from '../inspect.mjs';
import { EAS, FASTFILE, NOW, codemagic, secret, usual } from '../mobile/__tests__/helpers.mjs';
import { planFolder } from '../plan-disk.mjs';
import { planLines } from '../plan-report.mjs';
import { reportLines } from '../report.mjs';

const dirs = [];
process.on('exit', () => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const fresh = (files = {}) => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), 't95f2-')));
  dirs.push(d);
  for (const [rel, data] of Object.entries(files)) {
    mkdirSync(dirname(join(d, rel)), { recursive: true });
    writeFileSync(join(d, rel), typeof data === 'string' ? data : JSON.stringify(data));
  }
  return d;
};
const PUBSPEC = 'name: a\ndependencies:\n  flutter:\n    sdk: flutter\n';
const FLUTTER = { 'pubspec.yaml': PUBSPEC, 'codemagic.yaml': usual() };
const WEB = { 'package.json': { name: 'w', dependencies: { react: '1' }, scripts: { build: 'vite build' } }, 'vercel.json': '{}' };
const SAID = { repo: 'a/b', owner: 'jo', timezone: 'UTC', defaultBranch: 'main', commands: { install: 'x', build: 'x', check: 'x', checkFull: 'x' } };
const HEADING = { cs: 'Mobilní appka:', en: 'Mobile app:', de: 'Mobile App:' };
const stateOf = (d) => listFiles(d).map((f) => [f, readFileSync(join(d, f), 'utf8')]);

describe('only a project with a recipe has the part', () => {
  for (const [name, files] of Object.entries({ codemagic: { 'codemagic.yaml': usual() }, eas: { 'eas.json': EAS }, fastlane: { 'fastlane/Fastfile': FASTFILE } })) {
    test(`${name}: in the inspection and in the plan`, () => {
      const d = fresh(files);
      const [r, p] = [inspectFolder(d, { now: NOW }), planFolder(d)];
      assert.deepEqual([r, p].map((x) => x.mobile.recipes.map((y) => y.service)), [[name], [name]]);
      for (const l of LANGUAGES) for (const lines of [reportLines(r, l), planLines(p, l)]) assert.equal(lines.filter((x) => x === HEADING[l]).length, 1, l);
    });
  }
  test('without one there is no key, no text and no setting', () => {
    const d = fresh(WEB);
    const [r, p] = [inspectFolder(d), planFolder(d)];
    assert.ok(!('mobile' in r) && !('mobile' in p) && !('mobile' in p.config));
    for (const l of LANGUAGES) for (const lines of [reportLines(r, l), planLines(p, l)]) assert.ok(!lines.includes(HEADING[l]));
  });
  test('a recipe in installed packages is not the one of the project', () => {
    assert.ok(!('mobile' in inspectFolder(fresh({ ...WEB, 'node_modules/x/eas.json': EAS }))));
  });
});

test('the inspection says the same as the reader of recipes; without the day no deadline is compared', () => {
  const d = fresh({ 'codemagic.yaml': usual() });
  assert.deepEqual(inspectFolder(d, { now: NOW }).mobile, codemagic(usual()));
  const deadlines = (r) => r.mobile.warnings.filter((w) => w.code === 'deadline').length;
  const texts = { 'codemagic.yaml': usual() };
  assert.equal(deadlines(inspectProject({ files: Object.keys(texts), complete: true, read: (p) => texts[p], size: (p) => texts[p]?.length })), 0);
  assert.ok(deadlines(inspectFolder(d)) > 0);
});

describe('the plan proposes the release and switches nothing on', () => {
  const p = planFolder(fresh(FLUTTER), SAID);
  test('the proposal is in the settings, off, and the settings are valid', () => {
    assert.deepEqual(p.config.mobile, { release: p.mobile.proposal });
    assert.equal(p.config.mobile.release.enabled, false);
    assert.equal(p.config.mobile.release.service.checks.android.name, 'Release both');
    assert.equal(isReleaseOn(parseProjectConfig(structuredClone(p.config), loadSchema())), false);
    assert.ok(p.configComplete);
    assert.ok(!p.add.some((f) => f.path.includes('mobile')));
  });
  test('the person sees the proposal, what is missing and the questions, in every language', () => {
    resetMissing();
    const checks = { cs: /koncept a vydá ho člověk/, en: /a draft waits in the store/, de: /wartet im Store ein Entwurf/ };
    const others = [{ 'fastlane/Fastfile': FASTFILE }, { 'eas.json': EAS }, { 'eas.json': '{' }, { 'codemagic.yaml': usual({ play: '        x: 1\n' }).replace('submit_as_draft: true', 'submit_as_draft: $D') }].map((f) => planFolder(fresh(f)));
    for (const l of LANGUAGES) {
      const text = planLines(p, l).join('\n');
      assert.match(text, checks[l]);
      assert.ok(text.includes('v{version}-rc{n}') && text.includes('versionFiles'));
      for (const o of others) assert.doesNotMatch(planLines(o, l).join('\n').replaceAll('{version}', '').replaceAll('{n}', ''), /\{\w+\}|undefined|mobile\.takeover/);
    }
    assert.deepEqual(missingKeys(), []);
    assert.match(planLines(others[0], 'cs').join('\n'), /Čím se tohle sestavení spouští\?/);
  });
  test('the inspection does not talk about the proposal, only about today', () => {
    assert.doesNotMatch(reportLines(inspectFolder(fresh(FLUTTER)), 'cs').join('\n'), /Návrh nastavení/);
  });
  test('an own settings file: no settings are proposed there, the part stays', () => {
    const own = planFolder(fresh({ ...FLUTTER, 'Teamwain.config.json': '{}' }));
    assert.equal(own.config, null);
    assert.equal(own.mobile.proposal.enabled, false);
  });
  test('two recipes: no proposal, a question', () => {
    const two = planFolder(fresh({ 'codemagic.yaml': usual(), 'eas.json': EAS }));
    assert.ok(!('mobile' in two.config));
    assert.ok(two.mobile.questions.some((q) => q.code === 'severalRecipes'));
    assert.doesNotMatch(planLines(two, 'cs').join('\n'), /Návrh nastavení/);
  });
});

describe('nothing leaks, nothing is followed, nothing is run', () => {
  test('the value of a secret is never in the output, its place is', async () => {
    const value = secret('zq');
    const d = fresh({ ...FLUTTER, 'codemagic.yaml': usual({ environment: `        STORE_PASSWORD: ${value}\n` }) });
    const outs = [];
    for (const cmd of [['inspect'], ['takeover', 'plan']]) for (const more of [['--json'], ...LANGUAGES.map((l) => ['--language', l])]) outs.push((await run([...cmd, '--dir', d, ...more])).lines.join('\n'));
    assert.equal(outs.length, 8);
    for (const out of outs) {
      assert.ok(!out.includes(value));
      assert.match(out, /STORE_PASSWORD/);
    }
    assert.match(outs[1], /codemagic\.yaml:\d+ \(STORE_PASSWORD\)/);
  });
  test('a recipe or a Deliverfile that is a link out of the project is not read', () => {
    const outside = fresh({ 'codemagic.yaml': usual(), Deliverfile: 'submit_for_review true\n' });
    const d = fresh({ 'fastlane/Fastfile': 'lane :release do\n  deliver\nend\n' });
    symlinkSync(join(outside, 'codemagic.yaml'), join(d, 'codemagic.yaml'));
    symlinkSync(join(outside, 'Deliverfile'), join(d, 'fastlane/Deliverfile'));
    const { mobile } = inspectFolder(d);
    assert.deepEqual(mobile.recipes.map((r) => r.service), ['fastlane']);
    assert.equal(mobile.recipes[0].workflows[0].deliveries[0].review, null);
  });
  test('writing and starting processes forbidden by Node: both commands still work and the project stays as it was', () => {
    const d = fresh({ ...FLUTTER, 'fastlane/Fastfile': FASTFILE });
    const before = stateOf(d);
    for (const cmd of [['inspect'], ['takeover', 'plan']]) {
      const r = spawnSync(process.execPath, ['--permission', '--allow-fs-read=*', join(import.meta.dirname, '../../../bin/teamwain.mjs'), ...cmd, '--dir', d, '--json'], { encoding: 'utf8' });
      assert.equal(r.status, 0, r.stderr);
      assert.equal(JSON.parse(r.stdout).mobile.recipes.length, 2);
    }
    assert.deepEqual(stateOf(d), before);
  });
});
