// T4e (issue #154): the canary and the branch cleanup workflows keep the upstream rules (canary.yml, branches-cleanup.yml of the import) while their runners / cron come from the config.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { loadSchema, parseProjectConfig } from '#core/config/index.mjs';
import { workflowValues } from '#core/init/workflows.mjs';
import { TASKS } from '../run-task.mjs';
import { REPO, TEMPLATE_DIR, WF_DIR, effectivePermissions, read, stripComments, triggersOf } from './wf-helpers.mjs';

const wf = (f) => stripComments(read(join(WF_DIR, f)));
const tpl = (f) => stripComments(read(join(TEMPLATE_DIR, f)));
const cfg = (extra = {}) => parseProjectConfig({ schemaVersion: 1, project: { repo: 'acme/demo', defaultBranch: 'main' }, ...extra }, loadSchema());

test('canary: 09:15 and 15:15 in the zone of the project, dry run by default, one concurrency group, permissions of upstream', () => {
  const t = tpl('canary.yml');
  assert.match(t, /cron: '15 9,15 \* \* \*'\n {6}timezone: '__CRON_TIMEZONE__'/);
  assert.match(t, /dry_run:\n {8}description: [^\n]*\n {8}type: boolean\n {8}default: true/);
  assert.match(t, /group: canary\n {2}cancel-in-progress: false/);
  assert.deepEqual(effectivePermissions(read(join(WF_DIR, 'teamwain-lib-canary.yml'))).canary, { contents: 'write', issues: 'read', 'pull-requests': 'write' });
  assert.deepEqual(triggersOf(read(join(WF_DIR, 'teamwain-lib-canary.yml'))), ['workflow_call']);
});

test('canary: the producer runs on the light (hosted) runner, only the token of the run, no secret, a manual run is a dry run unless exactly false', () => {
  const w = wf('teamwain-lib-canary.yml');
  assert.match(w, /runs-on: \$\{\{ fromJSON\(inputs\.runs-on-light\) \}\}/);
  assert.doesNotMatch(w, /secrets\./);
  assert.match(w, /GITHUB_TOKEN: \$\{\{ github\.token \}\}/);
  assert.match(w, /inputs\.dry-run != 'false'\) && '--dry-run' \|\| '--ostre'/);
  assert.match(w, /github\.ref == format\('refs\/heads\/\{0\}', inputs\.default-branch\)/);
  assert.match(w, /task: canary/);
});

test('branches cleanup: cron from the config, dry run by default, upstream permissions, control runner, token of the run only', () => {
  const t = tpl('branches-cleanup.yml');
  assert.match(t, /cron: '__BRANCHES_CRON__'/);
  assert.match(t, /dry_run:\n {8}description: [^\n]*\n {8}type: boolean\n {8}default: true/);
  assert.match(t, /group: branches-cleanup\n {2}cancel-in-progress: false/);
  const w = wf('teamwain-lib-branches-cleanup.yml');
  assert.deepEqual(effectivePermissions(read(join(WF_DIR, 'teamwain-lib-branches-cleanup.yml'))).cleanup, { contents: 'write', 'pull-requests': 'read' });
  assert.match(w, /runs-on: \$\{\{ fromJSON\(inputs\.runs-on\) \}\}/);
  assert.doesNotMatch(w, /secrets\./);
  assert.match(w, /task: branches-cleanup/);
});

test('the config feeds the cron: the default equals the schema default, a project value wins', () => {
  const def = loadSchema().properties.workflows.properties.branchesCleanup.properties.cron.default;
  assert.equal(workflowValues(cfg(), { ref: 'v0' }).__BRANCHES_CRON__, def);
  assert.equal(workflowValues(cfg({ workflows: { branchesCleanup: { cron: '5 3 * * *' } } }), { ref: 'v0' }).__BRANCHES_CRON__, '5 3 * * *');
  assert.throws(() => cfg({ workflows: { branchesCleanup: { cron: 'x; rm -rf' } } }), /cron/);
});

test('both tasks are on the allowlist and name existing scripts', async () => {
  const { existsSync } = await import('node:fs');
  for (const n of ['canary', 'branches-cleanup']) assert.ok(TASKS[n] && existsSync(join(REPO, TASKS[n])), n);
});

test('init installs the canary caller only for a project with the Dispatcher data (files.dispatch); the branch cleanup always', async () => {
  const { buildPlan } = await import('#core/init/plan.mjs');
  const names = (c) => buildPlan(c, { vars: { teamwainDir: '/srv/pin' }, ref: 'v0' }).files.map((f) => f.path);
  const plain = names(cfg());
  assert.ok(!plain.includes('.github/workflows/canary.yml'));
  assert.ok(plain.includes('.github/workflows/branches-cleanup.yml'));
  assert.ok(names(cfg({ files: { dispatch: 'deploy/dispatch.json' } })).includes('.github/workflows/canary.yml'));
});
