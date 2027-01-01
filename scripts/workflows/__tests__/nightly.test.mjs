// T107B (#1238): the structure of teamwain-lib-nightly.yml and its caller: the rights are the union of the jobs it replaces, no code of the project beside a right to write, a failed step does not stop the others.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { STEPS } from '#core/ops/nightly-plan.mjs';
import { TASKS } from '../run-task.mjs';
import { ACTIONS_DIR, TEMPLATE_DIR, WF_DIR, effectivePermissions, evalIf, levelOf, read } from './wf-helpers.mjs';

const text = read(join(WF_DIR, 'teamwain-lib-nightly.yml'));
const lib = parse(text);
const { steps } = lib.jobs.nightly;
const caller = parse(read(join(TEMPLATE_DIR, 'teamwain-nightly.yml')));
const bare = (e) => e.replace(/^\$\{\{\s*|\s*\}\}$/g, '');
const small = steps.filter((s) => s['continue-on-error'] && s.id !== 'plan');

describe('the nightly job', () => {
  test('rights = the union of the jobs it replaces, nothing new', () => {
    const union = {};
    for (const [f, id] of [['setup-check', 'check'], ['branches-cleanup', 'cleanup'], ['prompt-label-sync', 'sweep'], ['pr-health', 'health'], ['night-summary', 'summary']]) {
      for (const [k, v] of Object.entries(effectivePermissions(read(join(WF_DIR, `teamwain-lib-${f}.yml`)))[id])) if (levelOf(v) > levelOf(union[k] ?? 'none')) union[k] = v;
    }
    assert.deepEqual(lib.jobs.nightly.permissions, union);
    assert.deepEqual(caller.jobs.nightly.permissions, union);
  });
  test('no code of the project runs here; the hunt that runs it is another job with read rights only', () => {
    assert.doesNotMatch(text.replace(/^\s*#.*$/gm, ''), /npm|install-command|prepare-command|local-checks|gate-runs-on/);
    assert.deepEqual(Object.values(caller.jobs.hunt.permissions), ['read', 'read', 'read']);
    assert.match(caller.jobs.hunt.uses, /teamwain-lib-flake-hunt\.yml@/);
    assert.equal(caller.jobs.hunt.needs, 'nightly');
  });
  test('the hunt starts after a merge, also when a small step failed, and not otherwise', () => {
    const starts = (hunt, o) => evalIf(bare(caller.jobs.hunt.if), { 'needs.nightly.outputs.hunt': hunt }, o);
    assert.deepEqual([starts('true'), starts('false'), starts(''), starts('true', { cancelled: true })], [true, false, false, false]);
    assert.equal(lib.on.workflow_call.outputs.hunt.value, '${{ jobs.nightly.outputs.hunt }}');
  });
  test('every step of the plan has its step here, waits for the plan and may fail alone', () => {
    assert.deepEqual(small.map((s) => s.id).sort(), Object.keys(STEPS).filter((n) => n !== 'hunt').sort());
    for (const s of small) { assert.equal(bare(s.if), `contains(steps.plan.outputs.steps, ' ${s.id} ')`, s.id); assert.ok(s['timeout-minutes'] > 0 && TASKS[s.with.task], s.id); }
    assert.ok(steps.findIndex((s) => s.id === 'plan') < steps.indexOf(small[0]));
    assert.equal(steps.find((s) => s.id === 'plan')['continue-on-error'], true, 'a failed plan lets the summary go; the last step turns the job red');
    const declared = parse(read(join(ACTIONS_DIR, 'run-task', 'action.yml'))).outputs;
    assert.ok(declared.steps && declared.hunt, 'a composite action passes on only what it declares');
  });
  test('the notification secrets reach only the steps that send something', () => {
    assert.deepEqual(small.filter((s) => JSON.stringify(s.env).includes('secrets.')).map((s) => s.id), ['summary', 'health', 'mobile']);
  });
});

describe('dry run', () => {
  const step = (id) => steps.find((s) => s.id === id);
  const on = (event, dry, live = 'true', sweep = 'true') => ({ 'github.event_name': event, 'inputs.dry-run': dry, 'inputs.live': live, 'inputs.sweep-live': sweep });
  test('the branch cleanup and the sweep are live only from the timer or with the exact false, and with their switches', () => {
    const cleans = (ctx) => !evalIf(bare(step('branches').with.args).replace(" && '--dry-run' || '--ostre'", ''), ctx);
    assert.deepEqual([cleans(on('schedule', 'false')), cleans(on('workflow_dispatch', 'false')), cleans(on('workflow_dispatch', 'true')), cleans(on('workflow_dispatch', '')), cleans(on('schedule', 'false', 'false')), cleans(on('schedule', 'false', ''))], [true, true, false, false, false, false]);
    const sweeps = (ctx) => evalIf(bare(step('sweep').env.DRY_RUN).replace(" && 'false' || 'true'", ''), ctx);
    assert.deepEqual([sweeps(on('schedule', 'false')), sweeps(on('schedule', 'false', 'true', 'false')), sweeps(on('workflow_dispatch', 'true')), sweeps(on('workflow_dispatch', 'false'))], [true, false, false, true]);
  });
  test('the sweep keeps the branches of a person who switched the cleanup off', () => {
    const { args } = step('sweep').with;
    assert.equal(bare(args), "!contains(steps.plan.outputs.steps, ' sweep-branches ') && '--no-branches' || ''");
    assert.match(readFileSync(join(import.meta.dirname, '..', 'repo-sweep.mjs'), 'utf8'), /branches: !process\.argv\.includes\('--no-branches'\)/);
  });
});

test('the last step: red and names the failed ones, green when nothing failed or was only skipped', () => {
  const last = steps.at(-1);
  for (const id of ['plan', ...small.map((s) => s.id)]) assert.ok(last.env.RESULTS.includes(`${id}=\${{ steps.${id}.outcome }}`), id);
  const result = (RESULTS) => { const f = join(mkdtempSync(join(tmpdir(), 'nightly-')), 's'); writeFileSync(f, ''); return spawnSync('bash', ['-eo', 'pipefail', '-c', last.run], { env: { ...process.env, RESULTS, GITHUB_STEP_SUMMARY: f }, encoding: 'utf8' }); };
  assert.equal(result('plan=success summary=success branches=skipped').status, 0);
  assert.equal(result('plan=failure summary=success branches=skipped').status, 1);
  const bad = result('plan=success summary=failure branches=success health=cancelled');
  assert.equal(bad.status, 1);
  assert.match(bad.stdout, /failed: summary health \(/);
});
