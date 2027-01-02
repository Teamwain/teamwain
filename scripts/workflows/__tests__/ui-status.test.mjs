// T10e (#259): the task `ui-status` (the dashboard slot of deploy-pages) and the workflow template that runs it. OFFLINE (fake gh), real files in a temp project.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { runSetup } from '#core/setup/run.mjs';
import { ghApi } from '#core/setup/steps/exec.mjs';
import { ANSWERS, DATE, SECRET, fakeGithub, noDoctor, project } from '#core/setup/__tests__/fake-gh.mjs';
import { validateStatus } from '#core/ui/status.mjs';
import { uiFiles } from '#core/ui/stage.mjs';
import { stagePages } from '#adapters/deploy-pages/lib/stage.mjs';
import { TASKS } from '../run-task.mjs';
import { run } from '../ui-status.mjs';

const TEMPLATE = readFileSync(join(import.meta.dirname, '..', '..', '..', 'templates', 'workflows', 'deploy-pages.yml'), 'utf8');
async function installed() {
  const dir = project();
  const f = fakeGithub();
  await runSetup({ raw: { ...ANSWERS }, dir, skipRepoCheck: true, doctor: noDoctor, env: {}, github: { exec: f.exec, yes: true, canConfirm: false, readSecret: async () => SECRET, confirm: async () => true, date: DATE } });
  return { dir, f, client: { call: async (m, p, b) => ghApi(f.exec, m, p, b) } };
}
const NOW = new Date('2026-12-13T17:30:00Z');

test('the task is on the allowlist of run-task and points at this script', () => {
  assert.equal(TASKS['ui-status'], 'scripts/workflows/ui-status.mjs');
});

test('it copies the page files into .teamwain/ui and writes a valid status.json next to them (no temp file left, no secret)', async () => {
  const { dir, client } = await installed();
  const out = [];
  const code = await run({ env: { TEAMWAIN_PROJECT_ROOT: dir, GITHUB_TOKEN: 'x' }, client, out: (l) => out.push(l), now: NOW });
  assert.equal(code, 0);
  const ui = join(dir, '.teamwain', 'ui');
  for (const f of uiFiles()) assert.ok(existsSync(join(ui, f)), f);
  assert.ok(!existsSync(join(ui, 'package.json')));
  assert.deepEqual(readdirSync(ui).filter((n) => n.includes('tmp')), []);
  const status = JSON.parse(readFileSync(join(ui, 'status.json'), 'utf8'));
  assert.deepEqual(validateStatus(status), []);
  assert.equal(status.source, 'workflow');
  assert.ok(!readFileSync(join(ui, 'status.json'), 'utf8').includes(SECRET));
  assert.match(out.join('\n'), /ui-status: \.teamwain\/ui\/status\.json written/);
});

test('it NEVER fails the run: a gh that refuses everything gives ⚠️ everywhere (never a false ✅); no token = a ::warning:: and the page without status.json, exit 0', async () => {
  const { dir } = await installed();
  const out = [];
  const refuse = { call: async () => { const e = new Error('HTTP 403 token ghp_abcdefghijklmnop1234'); e.status = 403; throw e; } };
  assert.equal(await run({ env: { TEAMWAIN_PROJECT_ROOT: dir }, client: refuse, out: (l) => out.push(l), now: NOW }), 0);
  const status = JSON.parse(readFileSync(join(dir, '.teamwain', 'ui', 'status.json'), 'utf8'));
  assert.deepEqual(status.items.filter((i) => i.state === 'done'), []);
  assert.deepEqual(status.activity, []);
  assert.ok(!out.join('\n').includes('ghp_')); // nothing of the refusal text is echoed
  const { dir: other } = await installed();
  const noToken = [];
  assert.equal(await run({ env: { TEAMWAIN_PROJECT_ROOT: other }, out: (l) => noToken.push(l), now: NOW }), 0); // no GITHUB_TOKEN, no client
  assert.match(noToken.join('\n'), /^::warning::ui-status: no fresh status\.json \(GITHUB_TOKEN is missing\)/m);
  assert.ok(existsSync(join(other, '.teamwain', 'ui', 'index.html')));
  assert.ok(!existsSync(join(other, '.teamwain', 'ui', 'status.json')));
});

test('exit 2 only when the project has no config; a custom uiDir is honoured', async () => {
  const out = [];
  assert.equal(await run({ env: { TEAMWAIN_PROJECT_ROOT: '/nonexistent-project' }, out: (l) => out.push(l) }), 2);
  assert.match(out[0], /^::error::ui-status:/);
  const { dir, client } = await installed();
  const cfgFile = join(dir, 'teamwain.config.json');
  const cfg = JSON.parse(readFileSync(cfgFile, 'utf8'));
  cfg.adapterOptions = { ...(cfg.adapterOptions ?? {}), 'deploy-pages': { dir: 'dist', uiDir: 'site/dash' } };
  writeFileSync(cfgFile, `${JSON.stringify(cfg, null, 2)}\n`);
  assert.equal(await run({ env: { TEAMWAIN_PROJECT_ROOT: dir, GITHUB_TOKEN: 'x' }, client, out: () => {}, now: NOW }), 0);
  assert.ok(existsSync(join(dir, 'site', 'dash', 'status.json')));
});

test('end to end with the adapter: the build + the slot -> teamwain/ in the site carries the page and its status.json', async () => {
  const { dir, client } = await installed();
  mkdirSync(join(dir, 'dist'), { recursive: true });
  writeFileSync(join(dir, 'dist', 'index.html'), '<html></html>');
  await run({ env: { TEAMWAIN_PROJECT_ROOT: dir, GITHUB_TOKEN: 'x' }, client, out: () => {}, now: NOW });
  const r = stagePages({ root: dir, dir: 'dist', uiDir: '.teamwain/ui' });
  assert.deepEqual([r.deploy, r.ui], [true, 'copied']);
  for (const f of [...uiFiles(), 'status.json']) assert.ok(existsSync(join(dir, 'dist', 'teamwain', f)), f);
});

test('deploy-pages.yml: the dashboard step runs after the build and before the stage, with the token of the run only', () => {
  const at = (s) => TEMPLATE.indexOf(s);
  assert.ok(at('run: __BUILD_COMMAND__') < at('task: ui-status') && at('task: ui-status') < at('task: deploy-pages\n          args: --which=stage'));
  const step = TEMPLATE.slice(at('- name: Dashboard'), at('- name: Stage the site'));
  assert.match(step, /GITHUB_TOKEN: \$\{\{ github\.token \}\}/);
  assert.doesNotMatch(TEMPLATE.slice(0, at('\n  after:')), /secrets\./);
});

test('deploy-pages.yml: the build job reads (contents, issues, pull-requests), the publishing job alone writes Pages', () => {
  const job = (name, next) => TEMPLATE.slice(TEMPLATE.indexOf(`\n  ${name}:`), next ? TEMPLATE.indexOf(`\n  ${next}:`) : undefined);
  const build = job('build', 'deploy');
  assert.match(build, /permissions:\n {6}contents: read\n {6}issues: read\n {6}pull-requests: read\n/);
  assert.doesNotMatch(build, /write/);
  assert.match(job('deploy', 'after'), /pages: write\n {6}id-token: write/);
});

test('deploy-pages.yml: the finished checklist run re-publishes (not a push, only success, only the default branch); the "Open your app" comment is for a push only (T281: also one whose waiting run was replaced)', () => {
  assert.match(TEMPLATE, /workflow_run:\n {4}workflows: \['Setup checklist'\]\n {4}types: \[completed\]\n {4}branches: \['__DEFAULT_BRANCH__'\]/);
  assert.match(TEMPLATE, /github\.event_name != 'workflow_run' \|\| \(github\.event\.workflow_run\.conclusion == 'success' && github\.event\.workflow_run\.event != 'push'\)/);
  assert.match(readFileSync(join(import.meta.dirname, '..', '..', '..', '.github', 'workflows', 'teamwain-lib-after-push.yml'), 'utf8'), /id: announce\n {8}if: \$\{\{ steps\.installed\.outputs\.on == 'true' && \(github\.event_name == 'push' \|\| inputs\.catch-up == 'true'\) && inputs\.page-url != '' \}\}/);
  assert.match(readFileSync(join(import.meta.dirname, '..', '..', '..', 'templates', 'workflows', 'setup-check.yml'), 'utf8'), /^name: Setup checklist$/m); // the name the trigger waits for
});
