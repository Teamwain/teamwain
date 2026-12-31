// T10d (#256): the STANDALONE caller templates/workflows/deploy-pages.yml - the safety rules the reusable-workflow tests do not cover: triggers, least privilege per job, pinned actions,
// no secret, the green skip of a project without a web, and the task it calls is allowlisted.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { parse } from 'yaml';
import { APP_FILE, KEEP_DAYS } from '#adapters/deploy-pages/lib/app-link.mjs';
import { evaluate } from '../../e2e/idle-minutes.mjs';
import { TASKS, resolveTask } from '../run-task.mjs';
import { unpinned } from './actions-pinned.test.mjs';
import { STANDALONE_TEMPLATES, TEMPLATE_DIR, evalIf, jobsOf, levelOf, permissionsAt, read, stripComments, templateFiles, usesOf } from './wf-helpers.mjs';

const text = read(join(TEMPLATE_DIR, 'deploy-pages.yml'));
const code = stripComments(text);
const jobs = jobsOf(text);
const wf = parse(text);
const readme = read(join(TEMPLATE_DIR, 'README.md'));

describe('deploy-pages.yml (standalone caller)', () => {
  test('is the only standalone template and is not mistaken for a caller of a reusable workflow', () => {
    assert.deepEqual([...STANDALONE_TEMPLATES], ['deploy-pages.yml', 'pr-preview.yml', 'pr-preview-cleanup.yml', 'repomap.yml', 'app-walk.yml', 'trial-place.yml']);
    assert.ok(!templateFiles().includes('deploy-pages.yml'));
    assert.deepEqual(Object.keys(jobs), ['build', 'deploy', 'after']); // T281 (#1642): the install gate is a step of `build`, everything small is the one job `after`
  });
  test('triggers: a merge into the default branch, by hand, and the finished run of our own checklist workflow (T10e); never a pull request (no fork code reaches the token)', () => {
    assert.match(code, /^on:\n {2}push:\n {4}branches: \['__DEFAULT_BRANCH__'\]\n {2}workflow_dispatch:\n {2}workflow_run:\n {4}workflows: \['Setup checklist'\]\n {4}types: \[completed\]\n {4}branches: \['__DEFAULT_BRANCH__'\]\n/m);
    assert.doesNotMatch(code, /pull_request|issue_comment/);
    assert.match(code, /^permissions: \{\}$/m, 'nothing by default');
    assert.match(code, /concurrency:\n {2}group: \$\{\{ .+ \|\| 'pages' \}\}\n {2}cancel-in-progress: false/);
    const group = (event_name, workflow_run) => evaluate(wf.concurrency.group.slice(3, -2), { github: { event_name, run_id: 7, event: { workflow_run } } });
    assert.deepEqual([group('push'), group('workflow_dispatch'), group('workflow_run', { conclusion: 'success', event: 'label' })], ['pages', 'pages', 'pages']);
    for (const run of [{ conclusion: 'success', event: 'push' }, { conclusion: 'failure', event: 'label' }]) assert.equal(group('workflow_run', run), 'pages-nothing-7', 'a run that builds nothing never replaces a waiting push');
  });
  test('least privilege per job: build reads, deploy has exactly pages + id-token, the small job has its own test (after-push.test.mjs); the fork guard is on the first job', () => {
    assert.deepEqual(permissionsAt(jobs.build, 4), { contents: 'read', issues: 'read', 'pull-requests': 'read', pages: 'read', actions: 'read' }); // T281: the earlier runs; T10e: the dashboard reads the queue (read only)
    assert.deepEqual(permissionsAt(jobs.deploy, 4), { pages: 'write', 'id-token': 'write' });
    for (const [id, block] of Object.entries(jobs)) for (const [k, v] of Object.entries(permissionsAt(block, 4))) assert.ok(levelOf(v) < 99, `${id}.${k}`);
    assert.match(jobs.build, /if: \$\{\{ github\.event\.repository\.fork == false && /);
    assert.match(jobs.deploy, /environment:\n {6}name: github-pages\n {6}url: \$\{\{ steps\.deployment\.outputs\.page_url \}\}/);
    assert.doesNotMatch(jobs.build, /pages: write|id-token/, 'the job that runs the project build never has the Pages / OIDC rights');
  });
  test('every third-party action is pinned to a full SHA; the two official Pages actions are there; checkout keeps no credentials', () => {
    assert.deepEqual(unpinned(text), []);
    const used = usesOf(text);
    assert.ok(used.some((u) => /^actions\/upload-pages-artifact@[0-9a-f]{40}$/.test(u)));
    assert.ok(used.some((u) => /^actions\/deploy-pages@[0-9a-f]{40}$/.test(u)));
    assert.equal([...code.matchAll(/uses: actions\/checkout@/g)].length, [...code.matchAll(/persist-credentials: false/g)].length);
  });
  test('no secret, no token input, no inherit: the build and the deploy have only the GITHUB_TOKEN of the run', () => {
    assert.doesNotMatch(jobs.build + jobs.deploy, /secrets\.|secrets:/);
    assert.doesNotMatch(code, /inherit/);
    assert.deepEqual([...code.matchAll(/\$\{\{\s*(github\.token)/g)].map((m) => m[1]), Array(4).fill('github.token')); // T281: what a replaced push left (read); T10e: the dashboard step; T52b: the bundle step (read token); T143: the question about Pages (read)
  });
  test('a project without a web is skipped green: upload and deploy depend on the output `deploy` of the stage step; the dir comes from the task, not from a placeholder', () => {
    assert.match(code, /outputs:\n {6}'on': .+\n {6}deploy: \$\{\{ steps\.stage\.outputs\.deploy \}\}/);
    assert.match(code, /name: Upload the site\n\s+if: steps\.stage\.outputs\.deploy == 'true'/);
    assert.match(code, /deploy:\n {4}needs: build\n {4}if: needs\.build\.outputs\.deploy == 'true'/);
    assert.match(code, /path: \$\{\{ steps\.stage\.outputs\.dir \}\}/);
  });
  test('T10l (#292): the header comment no longer says a project without a web is skipped when it has a dashboard; the old help-form path is gone from the README and the help workflow', () => {
    assert.match(text, /WITHOUT a web still publishes the dashboard/);
    assert.doesNotMatch(text, /A project WITHOUT a web \(the build makes no file there\) is skipped/);
    for (const doc of [readme, read(join(TEMPLATE_DIR, '..', '..', '.github', 'workflows', 'teamwain-lib-help.yml'))]) assert.doesNotMatch(doc, /templates\/issue-forms\/help\.yml/);
    assert.match(readme, /templates\/<lang>\/issue-forms\/help\.yml/);
  });
  test('T52b (#587): the previews are bundled AFTER the stage and BEFORE the upload, only when there is a site, by the read token of the build job (no write right there)', () => {
    const steps = wf.jobs.build.steps;
    const at = (name) => steps.findIndex((x) => x.name === name);
    assert.ok(at('Stage the site (empty build = skipped, the dashboard slot is added)') < at('Bundle the PR previews') && at('Bundle the PR previews') < at('Upload the site'));
    const bundle = steps[at('Bundle the PR previews')];
    assert.equal(bundle.if, "steps.stage.outputs.deploy == 'true'");
    assert.deepEqual(bundle.with, { task: 'pr-preview', args: '--which=bundle' });
    assert.equal(bundle.env.GH_TOKEN, '${{ github.token }}');
    assert.deepEqual(permissionsAt(jobs.build, 4), { contents: 'read', issues: 'read', 'pull-requests': 'read', pages: 'read', actions: 'read' });
    assert.doesNotMatch(jobs.build + jobs.deploy, /contents: write/);
    assert.equal(resolveTask('pr-preview', ['--which=bundle']).ok, true);
  });
  test('it calls only the allowlisted tasks `ui-status`, `deploy-pages` (stage) and `pr-preview` (bundle), and the placeholders are documented', () => {
    assert.ok(Object.hasOwn(TASKS, 'deploy-pages'));
    assert.equal(resolveTask('deploy-pages', ['--which=stage', '--github-output']).ok, true);
    assert.ok(Object.hasOwn(TASKS, 'ui-status'));
    assert.deepEqual([...code.matchAll(/task: ([a-z-]+)/g)].map((m) => m[1]), ['after-push-left', 'ui-status', 'deploy-pages', 'pr-preview']);
    assert.deepEqual([...code.matchAll(/args: (.+)/g)].map((m) => m[1]), ['--which=stage --github-output', '--which=bundle']);
    const documented = new Set([...readme.matchAll(/`(__[A-Z_]+__)`/g)].map((m) => m[1]));
    for (const p of new Set(text.match(/__[A-Z_]+__/g))) assert.ok(documented.has(p), `${p} is not documented in templates/workflows/README.md`);
    assert.ok([...text.matchAll(/teamwain\/teamwain\/actions\/[a-z-]+@(\S+)/g)].every((m) => m[1] === '__TEAMWAIN_REF__'), 'one ref placeholder for teamwain itself');
  });
  test('T143 (#1306): a private project without Pages - the build is saved as ONE file and `after` links to it; the steps and jobs of a project with Pages stay as they were', () => {
    const { build, deploy, after } = wf.jobs;
    const file = build.steps.find((x) => x.id === 'app_file');
    assert.match(file.uses, /^actions\/upload-artifact@[0-9a-f]{40}$/);
    assert.deepEqual(file.with, { path: APP_FILE, archive: false, 'if-no-files-found': 'error', 'retention-days': KEEP_DAYS });
    assert.equal(file.if, "steps.stage.outputs.target != '' && (github.event_name != 'workflow_run' || steps.left.outputs.go == 'true')");
    assert.equal(file['continue-on-error'], true); // full storage = no link, not a red run
    assert.equal(build.steps.indexOf(file), build.steps.length - 1);
    assert.ok(build.steps.findIndex((x) => x.name === 'Build') < build.steps.findIndex((x) => x.id === 'stage'));
    assert.doesNotMatch(jobs.build + jobs.deploy, /always\(\)|failure\(\)|cancelled\(\)/);
    assert.deepEqual([deploy.if, deploy.needs, after.needs], ["needs.build.outputs.deploy == 'true'", 'build', ['build', 'deploy']]);
    for (const k of ['app', 'app-reason']) assert.match(after.with[k], /^\$\{\{ needs\.build\.result == 'success' && /, 'a failed build never gets a link');
    assert.match(after.with['page-url'], /needs\.build\.outputs\.web != 'false' && needs\.deploy\.outputs\.page_url/);
    const starts = (event, o = {}) => evalIf(after.if.replace(/^\$\{\{\s*|\s*\}\}$/g, ''), { 'github.event_name': event, 'needs.build.outputs.on': o.on ?? 'true', 'needs.build.outputs.app': o.app ?? '', 'needs.build.outputs.app_reason': o.reason ?? '', 'needs.build.outputs.left': o.left ?? '' }, { cancelled: o.cancelled });
    assert.deepEqual([starts('push'), starts('workflow_dispatch', { app: 'x' }), starts('workflow_dispatch', { reason: 'signin' })], [true, true, true]);
    assert.deepEqual([starts('push', { on: 'false' }), starts('workflow_dispatch'), starts('workflow_run', { app: 'x' }), starts('push', { cancelled: true })], [false, false, false, false]);
    assert.deepEqual([starts('workflow_dispatch', { left: 'true' }), starts('workflow_run', { left: 'true' }), starts('workflow_dispatch', { left: 'false' }), starts('workflow_run', { left: 'true', on: 'false' })], [true, true, false, false], 'T281: the run that replaced a push does its small tasks');
    assert.equal(build.outputs.web, '${{ steps.stage.outputs.ok }}'); // T263 (#1597): the dashboard alone gets no "Open on your phone"
    assert.deepEqual([build.outputs.app, build.outputs.app_reason, build.outputs.app_url], ['${{ steps.stage.outputs.target }}', '${{ steps.stage.outputs.reason }}', '${{ steps.app_file.outputs.artifact-url }}']);
  });
});
