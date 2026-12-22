// T69l2 (#712, cut of T69 #629): the job with a secret of app-schedule.yml runs on the deploy runner; a job triggered by a pull request never does when it checks out the PR head.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { workflowValues } from '#core/init/workflows.mjs';
import { configWith } from '../../../core/runners/__tests__/render-helper.mjs';
import { TEMPLATE_DIR, read } from './wf-helpers.mjs';

const DEPLOY = '__RUNS_ON_DEPLOY__';
const HEAD_CHECKOUT = /github\.event\.pull_request\.head|github\.head_ref|refs\/pull\/|pull_request_target/;

/** Names of jobs on the deploy runner that run on a pull request event and check out the head of the PR (the thing that must never exist). */
export function prJobsOnDeploy(files) {
  const bad = [];
  for (const [file, text] of Object.entries(files)) {
    const wf = parse(text.replace(/__[A-Z_]+__/g, 'x'));
    const on = wf.on ?? wf.true ?? {};
    if (!Object.keys(typeof on === 'string' ? { [on]: 1 } : Array.isArray(on) ? Object.fromEntries(on.map((k) => [k, 1])) : on).some((k) => k.startsWith('pull_request'))) continue;
    for (const [id] of Object.entries(wf.jobs ?? {})) {
      const m = text.match(new RegExp(`^  ${id}:\\n([\\s\\S]*?)(?=^  [A-Za-z0-9_-]+:\\n|(?![\\s\\S]))`, 'm'));
      const body = m ? m[1] : '';
      if (/^ {4}runs-on:.*__RUNS_ON_DEPLOY__/m.test(body) && HEAD_CHECKOUT.test(body.replace(/^\s*#.*$/gm, ''))) bad.push(`${file} › ${id}`);
    }
  }
  return bad;
}

const files = () => Object.fromEntries(readdirSync(TEMPLATE_DIR).filter((f) => /\.ya?ml$/.test(f)).map((f) => [f, read(join(TEMPLATE_DIR, f))]));
const schedule = read(join(TEMPLATE_DIR, 'app-schedule.yml'));
const jobRunsOn = (text) => Object.fromEntries(Object.entries(parse(text.replace(/__([A-Z_]+)__/g, '__$1__')).jobs).map(([k, j]) => [k, j['runs-on']]));

describe('app-schedule.yml and pr-preview-cleanup.yml on the deploy runner (T69l2)', () => {
  test('the job with the secret runs on the deploy runner, the gate job stays light', () => {
    const r = jobRunsOn(schedule);
    assert.equal(r.run, DEPLOY);
    assert.equal(r.profile, '__RUNS_ON_LIGHT__');
    assert.ok(parse(schedule).jobs.run.environment === 'app-schedule');
  });
  test('the job with the secret runs only on the default branch, never on a pull request', () => {
    assert.match(parse(schedule).jobs.run.if, /github\.ref_name == github\.event\.repository\.default_branch/);
    assert.deepEqual(Object.keys(parse(schedule).on).sort(), ['schedule', 'workflow_dispatch']);
  });
  test('without a deploy runner the placeholder is the hosted label (no change of behaviour)', () => {
    const v = workflowValues(configWith(undefined, (c) => { const { servers, ...rest } = c; return { ...rest, runners: undefined }; }), { ref: 'v0' });
    assert.equal(v.__RUNS_ON_DEPLOY__, v.__RUNS_ON_HOSTED__);
    assert.equal(JSON.parse(v.__RUNS_ON_DEPLOY__), 'ubuntu-24.04');
  });
  test('a gate runner without a deploy runner keeps the secret job hosted (never on the PR runner)', () => {
    const v = workflowValues(configWith(undefined, (c) => ({ ...c, runners: { gate: ['self-hosted', 'gate'] } })), { ref: 'v0' });
    assert.equal(JSON.parse(v.__RUNS_ON_DEPLOY__), 'ubuntu-24.04');
  });
  test('pr-preview-cleanup.yml: no secret, no checkout, pull_request closed -> stays hosted', () => {
    const t = read(join(TEMPLATE_DIR, 'pr-preview-cleanup.yml'));
    assert.ok(!t.includes(DEPLOY));
    assert.ok(!/secrets\./.test(t) && !/actions\/checkout/.test(t));
  });
  test('no template job on a pull_request event checks out the PR head on the deploy runner', () => {
    assert.deepEqual(prJobsOnDeploy(files()), []);
  });
  test('mutation: a PR job that checks out the head on the deploy runner is found', () => {
    const bad = `name: x\non:\n  pull_request:\n    types: [opened]\njobs:\n  evil:\n    runs-on: __RUNS_ON_DEPLOY__\n    steps:\n      - uses: actions/checkout@abc\n        with:\n          ref: \${{ github.event.pull_request.head.sha }}\n`;
    assert.deepEqual(prJobsOnDeploy({ 'evil.yml': bad }), ['evil.yml › evil']);
    assert.deepEqual(prJobsOnDeploy({ 'ok.yml': bad.replace('__RUNS_ON_DEPLOY__', '__RUNS_ON_HOSTED__') }), []);
  });
  test('minutes audit: no open next step names a finished cut; app-schedule lists deploy', () => {
    const rows = JSON.parse(read(join(TEMPLATE_DIR, 'minutes-audit.json')));
    const list = Array.isArray(rows) ? rows : rows.rows ?? rows.workflows;
    const by = (f) => list.find((r) => r.file === f);
    assert.ok(by('app-schedule.yml').runsOn.includes(DEPLOY));
    for (const f of ['app-schedule.yml', 'pr-preview-cleanup.yml', 'update.yml', 'flake-hunt.yml']) assert.equal(by(f).next, '', f);
    for (const r of list) assert.ok(!/^T69l\b/.test(r.next || ''), r.file);
    assert.ok(!/^T69n:/.test(by('flake-hunt.yml').next || ''));
  });
});
