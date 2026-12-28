// Tests for the generalisation (c1) of the queue: project root param, no hard-coded default branch / actor / project names, risk and config as parameters.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { loadReleaseLabels, loadWorkQueue, parseMeta, priorityClass, validateWorkQueue } from '#core/queue/prompt-issue.mjs';
import { pickNightClaim, sensitiveTouches } from '#core/queue/night-claim.mjs';
import { copyProject, FIXTURE_PROJECT } from '#core/fixtures/project.mjs';
import { loadProjectConfig } from '#core/config/index.mjs';
import { base, cfg, NIGHT, nightBody, ready, releaseLabels, riskConfig } from './parity-helpers.mjs';

const editQueue = (root, fn) => {
  const file = join(root, 'deploy', 'work-queue.json');
  writeFileSync(file, JSON.stringify(fn(JSON.parse(readFileSync(file, 'utf8')))));
};

test('c1: root param — loadWorkQueue(root) / loadReleaseLabels(root) read the given project, not the working directory', () => {
  const root = copyProject();
  editQueue(root, (c) => ({ ...c, startPhrase: 'Run #{n} please' }));
  assert.equal(loadWorkQueue(root).startPhrase, 'Run #{n} please');
  assert.equal(loadWorkQueue(FIXTURE_PROJECT).startPhrase, 'Execute issue #{n} in acme/demo');
  const rt = join(root, 'deploy', 'release-train.json');
  writeFileSync(rt, JSON.stringify({ ...JSON.parse(readFileSync(rt, 'utf8')), labels: { ready: 'r', blocked: 'b', hotfix: 'urgent' } }));
  assert.equal(loadReleaseLabels(root).hotfix, 'urgent');
  assert.equal(priorityClass({ label: 'X' }, base, ['urgent'], loadReleaseLabels(root)), 'oprava-produkce');
  assert.equal(priorityClass({ label: 'X' }, base, ['urgent'], releaseLabels), 'ostatni');
});

test('c1: root param — an invalid project work-queue.json is rejected at load time', () => {
  const root = copyProject();
  editQueue(root, (c) => ({ ...c, startPhrase: 'no number' }));
  assert.throws(() => loadWorkQueue(root), /startPhrase/);
});

test('c1: defaults resolve via TEAMWAIN_PROJECT_ROOT (night start of another project)', () => {
  const root = copyProject();
  editQueue(root, (c) => ({ ...c, timezone: 'Asia/Tokyo' }));
  const code = `import { loadWorkQueue } from '#core/queue/prompt-issue.mjs'; import { nightStart } from '#core/queue/night-claim.mjs'; console.log(loadWorkQueue().timezone, nightStart(new Date('2026-10-21T14:00:00Z')).toISOString());`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { cwd: new URL('../../..', import.meta.url).pathname, encoding: 'utf8', env: { ...process.env, TEAMWAIN_PROJECT_ROOT: root } });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), 'Asia/Tokyo 2026-10-21T13:00:00.000Z'); // 22:00 Tokyo = 13:00Z
});

test('c1: default branch is not master — fixture uses main and the commit pattern follows the project', () => {
  assert.equal(loadProjectConfig(FIXTURE_PROJECT).project.defaultBranch, 'main');
  const re = new RegExp(base.repoCheck.masterCommitPattern, 'i');
  assert.equal(re.exec('- main must contain **3a2b357** or newer')?.[1], '3a2b357');
  assert.equal(re.test('- master must contain 3a2b357'), false);
  assert.throws(() => validateWorkQueue({ ...base, repoCheck: { ...base.repoCheck, masterCommitPattern: undefined } }), /masterCommitPattern/);
});

test('c1: no upstream project identity or default branch hard-coded in core/queue code', () => {
  const dir = join(import.meta.dirname, '..');
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.mjs'))) {
    const src = readFileSync(join(dir, f), 'utf8').split('\n').filter((l) => !l.startsWith('//')).join('\n');
    assert.doesNotMatch(src, new RegExp(`${['partner', 'mood'].join('-')}|${['Fil', 'Her'].join('')}|origin/master`, 'i'), f);
    assert.doesNotMatch(src, /['"`]master['"`]/, f);
  }
});

test('c1: trust — only the configured author associations may claim at night; empty list = nobody (invalid config)', () => {
  const now = new Date(NIGHT);
  const issues = [{ number: 1, state: 'open', ...ready({}, nightBody()) }];
  const withOwner = pickNightClaim(issues, { now }, cfg, releaseLabels, riskConfig);
  assert.equal(withOwner.number, 1);
  const memberOnly = { ...cfg, nightShift: { ...cfg.nightShift, authorAssociations: ['MEMBER'] } };
  const r = pickNightClaim(issues, { now }, memberOnly, releaseLabels, riskConfig);
  assert.equal(r.number, null);
  assert.match(r.rows[0].reasons.join(), /autor issue není MEMBER/);
  assert.throws(() => validateWorkQueue({ ...cfg, nightShift: { ...cfg.nightShift, authorAssociations: [] } }), /nightShift/);
  // trust.actors of the project config is a separate list used by merge/train; the queue never falls back to it
  assert.deepEqual(loadProjectConfig(FIXTURE_PROJECT).trust.actors, ['acme-owner']);
});

test('c1: risk config is a parameter — sensitiveTouches and pickNightClaim use the given config, not a built-in list', () => {
  const custom = { ...riskConfig, b: { ...riskConfig.b, paths: ['vault/**'], contentScope: undefined, contentPatterns: undefined } };
  assert.deepEqual(sensitiveTouches(['core/train/x.mjs'], custom), []);
  assert.ok(sensitiveTouches(['vault/key.txt'], custom).length > 0);
  const now = new Date(NIGHT);
  const issue = { number: 1, state: 'open', ...ready({}, nightBody({ meta: { touches: 'vault/' } })) };
  const plain = { ...riskConfig, b: { ...riskConfig.b, paths: riskConfig.b.paths.filter((p) => !p.startsWith('**/')) } }; // without the "anywhere" glob
  assert.equal(pickNightClaim([issue], { now }, cfg, releaseLabels, plain).number, 1);
  assert.equal(pickNightClaim([issue], { now }, cfg, releaseLabels, custom).number, null);
});

test('c1: touches marker for new files comes from repoCheck.newFileMarker', () => {
  const marked = nightBody({ meta: { touches: 'console/src/a.ts, +console/src/new.ts' } });
  assert.deepEqual(parseMeta(marked, cfg).meta.newFiles, ['console/src/new.ts']);
  const other = { ...cfg, repoCheck: { ...cfg.repoCheck, newFileMarker: '!' } };
  assert.deepEqual(parseMeta(marked, other).meta.newFiles, []);
  assert.deepEqual(parseMeta(marked, other).meta.touches, ['console/src/a.ts', '+console/src/new.ts']);
});
