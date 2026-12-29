// T50g: a `--ci` installation cannot write workflows (the token of the job has no `workflows` permission), so the template repository carries `ack.yml` and a gated
// `dispatch-tick.yml` for every mode and the config decides at run time. No network: the gate script runs against a fake `gh`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { templateFiles } from '../build.mjs';
import { buildPlan } from '#core/init/plan.mjs';
import { starterConfig } from '#core/init/init.mjs';
import { parseProjectConfig } from '#core/config/index.mjs';

const ACK = '.github/workflows/ack.yml';
const TICK = '.github/workflows/dispatch-tick.yml';
const STALL = '.github/workflows/ai-stall.yml';
const STALL_CRON_BLOCK = /^[ \t]*# STALL-CRON-BEGIN[^\n]*\n[\s\S]*?^[ \t]*# STALL-CRON-END[^\n]*\n/m;
const built = templateFiles({ lang: 'cs', ref: 'v1.2.3' });
const text = (p) => built.files.get(p)?.text;
/** the `run:` block of the gate step (everything after `run: |` up to the next job) */
const gateScript = (t) => t.match(/id: mode[\s\S]*?run: \|\n([\s\S]*?)$/)[1].split('\n').map((l) => l.replace(/^ {10}/, '')).join('\n');

test('the template carries ack.yml (gated) and the gated tick WITHOUT a schedule', () => {
  assert.deepEqual(built.varying, []);
  assert.ok(text(ACK), 'ack.yml is in the template');
  assert.match(text(ACK), /needs: gate\n[\s\S]*if: needs\.gate\.outputs\.chat_task == 'true'/);
  assert.doesNotMatch(text(TICK), /schedule:|cron:|TICK-CRON/, 'the template tick has no schedule (no empty runs paid by a beginner)');
  assert.match(text(TICK), /workflow_dispatch:/);
  assert.match(text(TICK), /if: needs\.gate\.outputs\.chat_task != 'true'/);
});

test('both gates are the same job, read only `contents`, take values through env (no expression inside run)', () => {
  assert.equal(gateScript(text(ACK)), gateScript(text(TICK)));
  for (const p of [ACK, TICK]) {
    const gate = text(p).match(/\n  gate:[\s\S]*$/)[0];
    assert.match(gate, /permissions:\n      contents: read\n/);
    assert.doesNotMatch(gateScript(text(p)), /\$\{\{/);
    assert.match(text(p), /^permissions: \{\}$/m, 'top level stays empty');
  }
});

test('the gate script: chat-task -> true; any other mode, no `ai`, an unreadable config -> false', () => {
  const run = (api) => {
    const dir = mkdtempSync(join(tmpdir(), 'teamwain-gate-'));
    writeFileSync(join(dir, 'gh'), `#!/bin/sh\n${api}\n`); chmodSync(join(dir, 'gh'), 0o755);
    const out = join(dir, 'out');
    const r = spawnSync('bash', ['-e', '-o', 'pipefail', '-c', gateScript(text(TICK))], { env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, GITHUB_OUTPUT: out, GITHUB_REPOSITORY: 'o/r', REF: 'main', GH_TOKEN: 'x' }, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return spawnSync('cat', [out], { encoding: 'utf8' }).stdout.trim();
  };
  assert.equal(run(`echo '{"ai":{"mode":"chat-task"}}'`), 'chat_task=true');
  assert.equal(run(`echo '{"ai":{"mode":"routines-api"}}'`), 'chat_task=false');
  assert.equal(run(`echo '{"project":{}}'`), 'chat_task=false');
  assert.equal(run('exit 1'), 'chat_task=false');
  assert.equal(run('echo not-json'), 'chat_task=false');
});

test('sync of a routines-api project puts the cron back (the tick differs from the template only by the schedule block)', () => {
  const cfg = parseProjectConfig({ ...starterConfig({ repo: 'o/r', owner: 'o', deploy: 'pages', sessions: 'claude-routines', dispatch: 'actions', repoRef: 'github.repository', aiMode: 'routines-api' }), files: { dispatch: 'deploy/dispatch.json' } });
  const plan = buildPlan(cfg, { vars: {}, ref: 'v1.2.3' });
  const tick = plan.files.find((f) => f.path === TICK)?.text;
  assert.match(tick, /schedule:\n\s+- cron: '\*\/15 \* \* \* \*'/);
  assert.equal(tick.replace(/^[ \t]*# TICK-CRON-BEGIN[^\n]*\n[\s\S]*?^[ \t]*# TICK-CRON-END[^\n]*\n/m, ''), text(TICK));
});

test('sync of a chat-task project renders the same ack.yml as the template (no drift); the tick differs only by the dropped schedule', () => {
  const cfg = parseProjectConfig({ ...starterConfig({ repo: 'o/r', owner: 'o', deploy: 'pages', sessions: 'claude-routines', dispatch: 'actions', repoRef: 'github.repository', aiMode: 'chat-task' }), files: { dispatch: 'deploy/dispatch.json' } });
  const plan = buildPlan(cfg, { vars: {}, ref: 'v1.2.3' });
  const file = (p) => plan.files.find((f) => f.path === p)?.text;
  assert.equal(file(ACK), text(ACK));
  assert.equal(file(TICK), text(TICK).replace(/^[ \t]*# TICK-CRON-BEGIN[^\n]*\n[\s\S]*?^[ \t]*# TICK-CRON-END[^\n]*\n/m, ''));
});

test('T53: the template carries the watcher ai-stall.yml as ONE job without a gate and WITHOUT a schedule (only workflow_dispatch)', () => {
  assert.ok(text(STALL), 'ai-stall.yml is in the template');
  assert.doesNotMatch(text(STALL), /schedule:|cron:|STALL-CRON|__STALL_CRON__/);
  assert.match(text(STALL), /workflow_dispatch:/);
  assert.doesNotMatch(text(STALL), /\bgate\b|needs:/);
  assert.equal((text(STALL).match(/^ {2}[a-z-]+:\n {4}(permissions|uses|runs-on):/gm) ?? []).length, 1, 'one job');
});

test('T53: sync of a chat-task project renders the watcher with a cron from ai.window + project.timezone (day window in Prague = 8 runs a day), the rest equals the template', () => {
  const make = (aiWindow) => parseProjectConfig({ ...starterConfig({ repo: 'o/r', owner: 'o', deploy: 'pages', sessions: 'claude-routines', dispatch: 'actions', repoRef: 'github.repository', aiMode: 'chat-task', aiWindow, timezone: 'Europe/Prague' }), files: { dispatch: 'deploy/dispatch.json' } });
  const file = (cfg) => buildPlan(cfg, { vars: {}, ref: 'v1.2.3' }).files.find((f) => f.path === STALL)?.text;
  const day = file(make('day'));
  assert.match(day, /schedule:\n\s+- cron: '41 6,8,10,12,14,16,18,20 \* \* \*'/);
  assert.equal(day.replace(STALL_CRON_BLOCK, ''), text(STALL));
  assert.match(file(make('20-6')), /- cron: '41 1,3,19,21,23 \* \* \*'/); // T50h: over midnight
  assert.match(file(make('always')), /- cron: '41 1,3,5,7,9,11,13,15,17,19,21,23 \* \* \*'/); // `always` = 12 runs
  assert.match(file(make(undefined)), /- cron: '41 1,3,5,7,9,11,13,15,17,19,21,23 \* \* \*'/); // no window = `always`
});

test('T53: a routines-api project gets no watcher at all (the Dispatcher watches the start)', () => {
  const cfg = parseProjectConfig({ ...starterConfig({ repo: 'o/r', owner: 'o', deploy: 'pages', sessions: 'claude-routines', dispatch: 'actions', repoRef: 'github.repository', aiMode: 'routines-api' }), files: { dispatch: 'deploy/dispatch.json' } });
  assert.equal(buildPlan(cfg, { vars: {}, ref: 'v1.2.3' }).files.find((f) => f.path === STALL), undefined);
});

test('T156: the template carries approve.yml, the same one a wizard project renders; no other project does; no job starts for a comment without the mark of an approval', () => {
  const APPROVE = '.github/workflows/approve.yml', of = (aiMode) => buildPlan(parseProjectConfig({ ...starterConfig({ repo: 'o/r', owner: 'o', deploy: 'pages', sessions: 'claude-routines', dispatch: 'actions', repoRef: 'github.repository', aiMode }), files: { dispatch: 'deploy/dispatch.json' } }), { vars: {}, ref: 'v1.2.3' }).files.find((f) => f.path === APPROVE)?.text;
  assert.ok(text(APPROVE)); assert.equal(of('chat-task'), text(APPROVE)); assert.equal(of('routines-api'), undefined); assert.equal(of(undefined), undefined);
  const lib = readFileSync(new URL('../../../.github/workflows/teamwain-lib-approve.yml', import.meta.url), 'utf8'), jobs = lib.slice(lib.indexOf('\njobs:')).split(/\n {2}(?=[a-z]+:\n)/).slice(1);
  assert.equal(jobs.length, 2); assert.match(jobs[0], /\n {4}if: .*contains\(github\.event\.comment\.body, '<!-- teamwain-overview-approve v1 '\)/); assert.match(jobs[1], /\n {4}if: .*needs\.check\.outputs\.proceed == 'true'/);
});
