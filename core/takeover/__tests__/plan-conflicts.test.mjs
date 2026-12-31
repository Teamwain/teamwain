// T94f1 (#920), review of PR #928: names that differ only in letter case, a file in the place of a folder, damaged files, unknown commands and settings that are not whole.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { parseProjectConfig } from '#core/config/index.mjs';
import { LANGUAGES, missingKeys, resetMissing } from '#core/i18n/index.mjs';
import { inspectFolder } from '../disk.mjs';
import { takeoverPlan } from '../plan.mjs';
import { planFolder } from '../plan-disk.mjs';
import { planLines } from '../plan-report.mjs';

const dirs = [];
process.on('exit', () => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const fresh = (files = {}) => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), 't94f1c-')));
  dirs.push(d);
  for (const [rel, data] of Object.entries(files)) {
    mkdirSync(dirname(join(d, rel)), { recursive: true });
    writeFileSync(join(d, rel), typeof data === 'string' ? data : JSON.stringify(data));
  }
  return d;
};
const WEB = { 'package.json': { name: 'w', dependencies: { react: '1' }, scripts: { build: 'vite build', lint: 'eslint', test: 'vitest' } }, 'package-lock.json': '{}' };
const SAID = { repo: 'acme/app', owner: 'jo', defaultBranch: 'main', timezone: 'Europe/Prague' };
const COMMANDS = { install: 'true', build: 'make', check: 'make check', checkFull: 'make test' };
const COMPARE = '.github/workflows/takeover-compare.yml';
const added = (p) => p.add.map((f) => f.path);
const conflict = (p, path) => p.conflicts.find((c) => c.path === path);
const text = (p, lang = 'en') => planLines(p, lang).join('\n');
const lower = (list) => list.map((x) => x.toLowerCase());

describe('letter case does not make a name free', () => {
  test('files and folders in other letters are conflicts under their real names', () => {
    const files = { ...WEB, 'claude.md': 'mine', 'Deploy/Risk.json': '{}', 'deploy/TEAMWAIN-risk.json': '{}', '.Claude/Rules/Brana-Git.md': 'mine', '.GitHub/Workflows/Takeover-Compare.yml': 'on: push\n', '.github/Dependabot.yml': 'mine', 'Teamwain.Templates.json': '{}' };
    const p = planFolder(fresh(files));
    assert.equal(conflict(p, 'claude.md').way, 'question', 'no rules to connect through until .Claude/Rules is renamed');
    assert.deepEqual(conflict(p, 'Deploy/Risk.json'), { path: 'Deploy/Risk.json', way: 'beside', to: ['deploy/teamwain-2-risk.json'] });
    assert.equal(p.config.files.risk, 'deploy/teamwain-2-risk.json');
    for (const path of ['.Claude/Rules/Brana-Git.md', '.GitHub/Workflows/Takeover-Compare.yml', 'Teamwain.Templates.json']) assert.deepEqual(conflict(p, path), { path, way: 'question', to: [] });
    const own = lower(Object.keys(files));
    for (const path of lower([...added(p), ...p.later])) assert.ok(!own.includes(path), `${path} is a file of the project`);
    for (const c of p.conflicts) assert.ok(p.stays.some((s) => s.path === c.path) && text(p).includes(c.path), c.path);
  });

  test('settings in other letters are never proposed again', () => {
    const p = planFolder(fresh({ ...WEB, 'Teamwain.Config.json': '{}' }));
    assert.equal(conflict(p, 'Teamwain.Config.json').way, 'question');
    assert.deepEqual([p.config, p.configComplete, added(p).includes('teamwain.config.json')], [null, false, false]);
  });

  test('instructions in other letters count as instructions', () => {
    for (const path of ['agents.md', '.claude/claude.md']) assert.ok(!added(planFolder(fresh({ ...WEB, [path]: 'mine' }))).includes('CLAUDE.md'), path);
    const linked = fresh(WEB);
    symlinkSync('nowhere', join(linked, 'claude.md'));
    const p = planFolder(linked);
    assert.equal(conflict(p, 'claude.md').way, 'attach');
    assert.ok(!added(p).includes('CLAUDE.md'));
  });
});

describe('a folder in other letters', () => {
  const inside = (p, folder) => [...added(p), ...p.conflicts.flatMap((c) => c.to), ...p.questions.flatMap((q) => q.files ?? [])].filter((f) => f.startsWith(folder));

  test('has to be renamed first: a blocker under its real name, nothing is planned there', () => {
    const p = planFolder(fresh({ ...WEB, 'Deploy/notes.txt': 'x', '.GitHub/Workflows/ci.yml': 'on: push\n' }), SAID);
    const b = p.blockers.find((x) => x.code === 'folderCase');
    assert.deepEqual([b.level, [...b.items].sort()], ['stop', ['.GitHub/Workflows', 'Deploy']]);
    for (const folder of ['deploy/', '.github/']) assert.deepEqual(inside(p, folder), []);
    assert.ok(inside(p, '.claude/rules/').length, 'the other folders are planned');
    assert.deepEqual([p.configComplete, p.configMissing], [false, []]);
    resetMissing();
    for (const l of LANGUAGES) assert.ok(text(p, l).split('\n').some((line) => b.items.every((x) => line.includes(x))), l);
    assert.deepEqual(missingKeys(), []);
    for (const [path, folder] of [['.Teamwain/x', '.teamwain/'], ['.claude/Rules/x.md', '.claude/rules/']]) {
      const one = planFolder(fresh({ ...WEB, [path]: 'x' }), SAID);
      assert.deepEqual([one.blockers.find((x) => x.code === 'folderCase').items, inside(one, folder)], [[dirname(path)], []]);
    }
  });

  test('a taken name in it is a conflict without a file next to it; unknown checks are not promised there', () => {
    const p = planFolder(fresh({ 'index.html': '', 'Deploy/Risk.json': '{}', '.GitHub/x': '' }), SAID);
    assert.deepEqual(conflict(p, 'Deploy/Risk.json'), { path: 'Deploy/Risk.json', way: 'question', to: [] });
    for (const folder of ['deploy/', '.github/']) assert.deepEqual(inside(p, folder), []);
  });

  test('the right folder next to it is enough, and both files of one name are shown', () => {
    const d = fresh({ ...WEB, 'deploy/risk.json': '{}' });
    try { mkdirSync(join(d, 'Deploy')); } catch { return; } // a disk that ignores the letter case cannot hold both
    writeFileSync(join(d, 'Deploy/Risk.json'), '{}');
    const p = planFolder(d, SAID);
    assert.ok(!p.blockers.some((x) => x.code === 'folderCase'));
    for (const path of ['deploy/risk.json', 'Deploy/Risk.json']) {
      assert.deepEqual(conflict(p, path), { path, way: 'beside', to: ['deploy/teamwain-risk.json'] });
      assert.ok(p.stays.some((s) => s.path === path), path);
    }
  });
});

describe('what stands in the way is named', () => {
  test('a folder or a link in the place of a file of Teamwain, and a linked folder itself', () => {
    const named = (make) => { const d = fresh({ ...WEB, 'else/x': '' }); make(d); const [b] = planFolder(d).blockers; return [b.code, b.items]; };
    for (const file of ['.teamwain/manifest.json', 'teamwain.config.json', 'teamwain.templates.json']) {
      assert.deepEqual(named((d) => mkdirSync(join(d, file), { recursive: true })), ['cannotPlan', [file]]);
      assert.deepEqual(named((d) => { mkdirSync(dirname(join(d, file)), { recursive: true }); symlinkSync('nowhere', join(d, file)); }), ['cannotPlan', [file]]);
    }
    for (const folder of ['deploy', '.teamwain', '.github']) assert.deepEqual(named((d) => symlinkSync('else', join(d, folder))), ['cannotPlan', [folder]]);
  });

  test('a file where a folder has to be stops the plan', () => {
    const p = planFolder(fresh({ ...WEB, deploy: 'x', '.Claude': 'x' }));
    assert.deepEqual([p.add, p.config, p.configComplete, p.configMissing], [[], null, false, []]);
    assert.deepEqual([p.blockers[0].code, p.blockers[0].level, [...p.blockers[0].items].sort()], ['cannotPlan', 'stop', ['.Claude', 'deploy']]);
    assert.match(text(p), /: (?:\.Claude, deploy|deploy, \.Claude)\n/);
    for (const path of ['.github', '.teamwain']) assert.deepEqual(planFolder(fresh({ ...WEB, [path]: 'x' })).blockers[0].items, [path]);
  });

  test('a file next to a folder of the same name in other letters ends the planning too', () => {
    const data = Object.fromEntries(['dispatch', 'work-queue', 'release-train', 'risk', 'gate-risk', 'pr-repair', 'approval-tiers', 'local-checks', 'ruleset'].map((n) => [`deploy/${n}.json`, '{}']));
    const d = fresh({ ...WEB, ...data });
    try { writeFileSync(join(d, 'Deploy'), 'x', { flag: 'wx' }); } catch { return; } // a disk that ignores the letter case cannot hold both
    assert.deepEqual(planFolder(d).blockers[0].items, ['Deploy']);
  });

  test('a damaged or foreign file of Teamwain is named, nothing is counted', () => {
    const cases = [
      [{ '.teamwain/manifest.json': 'no' }, '.teamwain/manifest.json'],
      [{ '.teamwain/manifest.json': { schemaVersion: 9 } }, '.teamwain/manifest.json'],
      [{ 'teamwain.templates.json': 'no' }, 'teamwain.templates.json'],
      [{ 'teamwain.config.json': 'no' }, 'teamwain.config.json'],
      [{ 'teamwain.config.json': { schemaVersion: 1, project: { repo: 'acme/app' }, odd: 1 } }, 'teamwain.config.json'],
      [{ 'teamwain.config.json': { schemaVersion: 1, project: { repo: 'acme/other' } } }, 'teamwain.config.json'],
    ];
    for (const [files, path] of cases) {
      const p = planFolder(fresh({ ...WEB, ...files }), SAID);
      assert.deepEqual([p.blockers[0].code, p.blockers[0].items], ['cannotPlan', [path]]);
      assert.doesNotMatch(text(p), /left out/);
    }
    assert.match(text(planFolder(fresh(WEB))), /left out for now: [1-9]/);
  });

  test('an unknown reason has a sentence of its own', () => {
    resetMissing();
    const report = inspectFolder(fresh(WEB));
    const p = takeoverPlan({ report, adoption: { error: true }, occupant: () => undefined });
    assert.deepEqual([p.blockers[0].code, p.blockers[0].items], ['cannotPlanUnknown', []]);
    for (const l of LANGUAGES) assert.ok(!text(p, l).split('\n').some((line) => line.startsWith('- ') && /: *$/.test(line)), l);
    assert.deepEqual(missingKeys(), []);
  });
});

describe('unknown commands and settings', () => {
  test('a plain page: unknown commands are a question, the comparison does not need them', () => {
    const p = planFolder(fresh({ 'index.html': '<p>' }), SAID);
    assert.deepEqual(p.config.commands, {});
    assert.deepEqual(p.questions.find((x) => x.code === 'commands').items, ['install', 'build', 'check', 'checkFull']);
    assert.ok(added(p).includes(COMPARE));
    assert.equal(p.configComplete, false);
    assert.equal(planFolder(fresh({ 'index.html': '<p>' }), { ...SAID, commands: COMMANDS }).configComplete, true);
  });

  test('a file of the project with the name of the comparison: it stays and the comparison is off', () => {
    const p = planFolder(fresh({ ...WEB, [COMPARE]: 'on: push\n' }), SAID);
    assert.deepEqual([conflict(p, COMPARE).way, added(p).includes(COMPARE), p.config.takeover.compare], ['question', false, 'off']);
  });

  test('settings that are not whole say so; whole ones load and nothing is filled in for the person', () => {
    const none = planFolder(fresh({ 'index.html': '' }));
    assert.equal(none.configComplete, false);
    assert.deepEqual(none.configMissing, ['project.repo', 'project.defaultBranch', 'project.timezone', 'trust.actors', 'commands.install', 'commands.build', 'commands.check', 'commands.checkFull']);
    assert.throws(() => parseProjectConfig(structuredClone(none.config)), /project\.repo/);
    const { timezone: _, ...noZone } = SAID;
    const partial = planFolder(fresh(WEB), noZone);
    assert.deepEqual([partial.configComplete, partial.configMissing], [false, ['project.timezone']]);
    const whole = planFolder(fresh(WEB), SAID);
    assert.deepEqual([whole.configComplete, whole.configMissing], [true, []]);
    const loaded = parseProjectConfig(structuredClone(whole.config));
    assert.deepEqual([loaded.project.repo, loaded.project.timezone, loaded.commands.check], ['acme/app', 'Europe/Prague', 'npm run lint']);
  });

  test('an answer that differs from the project stays valid and the difference is shown', () => {
    const d = fresh({ ...WEB, '.git/config': '[remote "origin"]\n\turl = https://github.com/acme/old\n' });
    const p = planFolder(d, SAID);
    assert.equal(p.config.project.repo, 'acme/app');
    assert.deepEqual(p.facts.find((f) => f.key === 'project.repo'), { key: 'project.repo', value: 'acme/app', source: 'answer', found: 'acme/old', foundIn: '.git/config' });
    for (const l of LANGUAGES) assert.ok(text(p, l).split('\n').some((line) => ['acme/app', 'acme/old', '.git/config'].every((x) => line.includes(x))), l);
    assert.equal(planFolder(d, { ...SAID, repo: 'Acme/Old' }).facts.find((f) => f.key === 'project.repo').found, undefined, 'GitHub ignores the letter case');
  });

  test('the comparison says that it only reads', () => {
    const words = { en: /It only reads/, cs: /Jen čte/, de: /Er liest nur/ };
    const p = planFolder(fresh(WEB), SAID);
    for (const l of LANGUAGES) assert.match(text(p, l).split('\n').find((x) => x.includes(COMPARE)), words[l]);
  });
});
