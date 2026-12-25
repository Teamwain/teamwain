// T4f (#155): CLI parts of the admin function deploy: admin-deploy (check-only, dry run, --run refused outside Actions) and probe-dispatch (the decision, a failed dispatch stays green).
// No network, no process: runCmd and the GitHub client are injected.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main as adminDeploy, DEFAULT_ADMIN_WORKFLOW } from '../bin/admin-deploy.mjs';
import { main as probeDispatch } from '../bin/probe-dispatch.mjs';
import { capture, project } from './cli-fixture.mjs';

test('admin-deploy: without arguments it is a usage error, a bad workflow name is refused, --check-only does not go with --run', async () => {
  const { config } = project();
  const c = capture();
  assert.notEqual(await adminDeploy(['--config', config], { env: {}, stdout: c.stdout, stderr: c.stderr }), 0);
  const bad = capture();
  assert.notEqual(await adminDeploy(['--config', config, '--plan', 'p.json', '--functions', 'x', '--workflow', '../evil.yml'], { env: {}, stdout: bad.stdout, stderr: bad.stderr }), 0);
  assert.match(JSON.stringify(bad), /--workflow must be/);
  assert.notEqual(await adminDeploy(['--config', config, '--check-only=a', '--run'], { env: {}, stdout: c.stdout, stderr: c.stderr }), 0);
  assert.match(DEFAULT_ADMIN_WORKFLOW, /^deploy-/);
});

test('admin-deploy --run is refused (exit 2, nothing started) outside GitHub Actions, outside the default branch and from another caller', async () => {
  const { config } = project();
  for (const env of [{}, { GITHUB_ACTIONS: 'true', GITHUB_REF: 'refs/heads/feature' }]) {
    const c = capture();
    let ran = 0;
    const code = await adminDeploy(['--config', config, '--plan', 'p.json', '--functions', 'x', '--run'], { env, runCmd: () => { ran++; return 0; }, stdout: c.stdout, stderr: c.stderr });
    assert.equal(code, 2);
    assert.equal(ran, 0);
    assert.match(c.text(), /Nothing was run/);
  }
});

const dispatchEnv = { GITHUB_REPOSITORY: 'acme/demo', GITHUB_REF: 'refs/heads/main', TRIGGERING_ACTOR: 'github-actions[bot]', DRY_RUN: 'false', DEPLOY_RESULT: 'success', GH_TOKEN: 'x' };

test('probe-dispatch: dispatches only after a REAL successful bot run on the default branch; a dry run, a failed deploy or an empty workflow dispatch nothing', async () => {
  const { config } = project();
  const run = async (env, workflow = 'security-probe.yml') => {
    const calls = []; const c = capture();
    const code = await probeDispatch(['--config', config, '--workflow', workflow], { env, deps: { dispatch: async (_gh, wf, inputs, ref) => { calls.push({ wf, inputs, ref }); } , makeGh: () => ({}) }, stdout: c.stdout, stderr: c.stderr });
    return { code, calls, c };
  };
  const real = await run(dispatchEnv);
  assert.equal(real.code, 0);
  assert.deepEqual(real.calls.map((x) => x.wf), ['security-probe.yml']);
  assert.deepEqual(real.calls[0].inputs, {});
  for (const env of [{ ...dispatchEnv, DRY_RUN: 'true' }, { ...dispatchEnv, DEPLOY_RESULT: 'failure' }, { ...dispatchEnv, GITHUB_REF: 'refs/heads/other' }]) assert.equal((await run(env)).calls.length, 0);
  assert.equal((await run(dispatchEnv, '')).calls.length, 0, 'empty workflow = no probe');
});

test('probe-dispatch: a failed dispatch is a warning (exit 0); an invalid workflow name is a usage error (exit 2)', async () => {
  const { config } = project();
  const c = capture();
  const code = await probeDispatch(['--config', config, '--workflow', 'security-probe.yml'], { env: dispatchEnv, deps: { dispatch: async () => { throw new Error('boom'); }, makeGh: () => ({}) }, stdout: c.stdout, stderr: c.stderr });
  assert.equal(code, 0);
  assert.match(c.text(), /::warning::/);
  const bad = await probeDispatch(['--config', config, '--workflow', '../x.yml'], { env: dispatchEnv, deps: {}, stdout: c.stdout, stderr: c.stderr });
  assert.equal(bad, 2);
});

test('iam profile prod-read asks only for the permissions of the ported read tools (plan --live, scheduler-check): no logging, monitoring or backup rights', async () => {
  const { PROFILES } = await import('../lib/iam-profiles.mjs');
  const json = JSON.stringify(PROFILES['prod-read']);
  assert.match(json, /cloudfunctions\.functions\.(get|list)/);
  assert.match(json, /cloudscheduler\.jobs\.(get|list)/);
  assert.doesNotMatch(json, /logging|monitoring|datastore|backup/i);
});
