// T281 (#1642): a waiting push replaced by a run started otherwise: the run that replaced it does its small tasks, once, and no other run pays for a job.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { LOOK_BACK, lostPush, run } from '../after-push-left.mjs';
import { TASKS } from '../run-task.mjs';
import { ACTIONS_DIR, TEMPLATE_DIR, read } from './wf-helpers.mjs';

const r = (run_number, event, conclusion, status = 'completed') => ({ id: run_number * 10, run_number, event, conclusion, status });
const AFTER = [{ name: 'build', conclusion: 'failure' }, { name: 'after / After a push', conclusion: 'success' }];
const NO_AFTER = [{ name: 'build', conclusion: 'failure' }, { name: 'after / After a push', conclusion: 'skipped' }];
const lost = async (runs, current, jobs = {}) => (await lostPush(runs, current, async (x) => jobs[x.run_number] ?? []))?.run_number ?? null;

describe('after-push-left', () => {
  test('push A runs, push B waits, the redeploy of A replaces B: that run finishes B; the next one does not do it again', async () => {
    const runs = [r(1, 'push', 'success'), r(2, 'push', 'cancelled'), r(3, 'workflow_dispatch', null, 'in_progress')];
    assert.equal(await lost(runs, 3), 2);
    assert.equal(await lost([r(1, 'push', 'success'), r(2, 'push', 'cancelled'), r(3, 'workflow_dispatch', 'success'), r(4, 'workflow_dispatch', null, 'in_progress')], 4), null);
  });
  test('the run that replaced B was replaced itself, or a skipped run stands between: B is still found, in any order of the list', async () => {
    const runs = [r(4, 'workflow_run', 'skipped'), r(2, 'push', 'cancelled'), r(3, 'workflow_dispatch', 'cancelled'), r(1, 'push', 'success')];
    assert.equal(await lost(runs, 5), 2);
  });
  test('no paid job without a reason: nothing lost, a newer push finished, or only runs by hand were replaced', async () => {
    assert.equal(await lost([], 1), null);
    assert.equal(await lost([r(1, 'push', 'success')], 2), null);
    assert.equal(await lost([r(1, 'push', 'cancelled'), r(2, 'push', 'success')], 3), null);
    assert.equal(await lost([r(1, 'push', 'success'), r(2, 'workflow_dispatch', 'cancelled')], 3), null);
    assert.equal(await lost([r(1, 'push', 'success'), r(5, 'push', 'cancelled')], 3), null, 'a later run is not ours');
  });
  test('a failed run counts by its jobs: the small job ran = done, it did not = the push is still open', async () => {
    assert.equal(await lost([r(1, 'push', 'failure')], 2, { 1: AFTER }), null);
    assert.equal(await lost([r(1, 'push', 'failure')], 2, { 1: NO_AFTER }), 1);
    assert.equal(await lost([r(1, 'push', 'cancelled'), r(2, 'workflow_dispatch', 'failure')], 3, { 2: AFTER }), null);
    assert.equal(await lost([r(1, 'push', 'cancelled'), r(2, 'workflow_dispatch', 'failure')], 3, { 2: NO_AFTER }), 1);
  });
  test('the task: the output `go`, the question about this branch only; GitHub does not answer = the work is done to be sure', async () => {
    const asked = [];
    const go = async (call) => { const f = join(mkdtempSync(join(tmpdir(), 'left-')), 'o'); writeFileSync(f, ''); assert.equal(await run({ env: { GITHUB_REPOSITORY: 'o/r', GITHUB_REF_NAME: 'main', GITHUB_RUN_NUMBER: '3', GITHUB_OUTPUT: f }, call, out: () => {} }), 0); return readFileSync(f, 'utf8').trim(); };
    const answer = (runs) => async (method, path) => { asked.push(`${method} ${path}`); return { workflow_runs: runs }; };
    assert.equal(await go(answer([r(2, 'push', 'cancelled')])), 'go=true');
    assert.equal(await go(answer([r(2, 'push', 'success')])), 'go=false');
    assert.match(asked[0], /^GET \/repos\/o\/r\/actions\/workflows\/deploy-pages\.yml\/runs\?branch=main&/);
    const skipped = Array.from({ length: LOOK_BACK }, (_, i) => r(-i, 'workflow_run', 'skipped'));
    assert.deepEqual([await go(answer(skipped)), await go(answer(skipped.slice(1)))], ['go=true', 'go=false'], 'a full page without an answer is no answer');
    assert.equal(await go(async () => { throw new Error('HTTP 500'); }), 'go=true');
    assert.equal(await go(async () => ({})), 'go=true');
  });
  test('the step stands before any code of the project, not after a push, and reads the output `run-task` declares', () => {
    const { build } = parse(read(join(TEMPLATE_DIR, 'deploy-pages.yml'))).jobs;
    const at = build.steps.findIndex((s) => s.id === 'left');
    assert.ok(at > 0 && at < build.steps.findIndex((s) => s.name === 'Install'));
    assert.match(build.steps[at].if, /github\.event_name != 'push'/);
    assert.equal(build.steps[at]['continue-on-error'], true);
    assert.equal(build.outputs.left, '${{ steps.left.outputs.go }}');
    assert.ok(TASKS[build.steps[at].with.task] && parse(read(join(ACTIONS_DIR, 'run-task', 'action.yml'))).outputs.go);
  });
});
