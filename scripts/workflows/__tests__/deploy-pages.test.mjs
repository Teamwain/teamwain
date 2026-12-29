// T10d (#256): the STANDALONE caller templates/workflows/deploy-pages.yml - the safety rules the reusable-workflow tests do not cover: triggers, least privilege per job, pinned actions,
// no secret, the green skip of a project without a web, and the task it calls is allowlisted.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { parse } from 'yaml';
import { APP_FILE, KEEP_DAYS } from '#adapters/deploy-pages/lib/app-link.mjs';
import { TASKS, resolveTask } from '../run-task.mjs';
import { unpinned } from './actions-pinned.test.mjs';
import { STANDALONE_TEMPLATES, TEMPLATE_DIR, jobsOf, levelOf, permissionsAt, read, stripComments, templateFiles, usesOf } from './wf-helpers.mjs';

const text = read(join(TEMPLATE_DIR, 'deploy-pages.yml'));
const code = stripComments(text);
const jobs = jobsOf(text);
const wf = parse(text);
const readme = read(join(TEMPLATE_DIR, 'README.md'));

describe('deploy-pages.yml (standalone caller)', () => {
  test('is the only standalone template and is not mistaken for a caller of a reusable workflow', () => {
    assert.deepEqual([...STANDALONE_TEMPLATES], ['deploy-pages.yml', 'pr-preview.yml', 'pr-preview-cleanup.yml', 'repomap.yml', 'app-walk.yml', 'trial-place.yml']);
    assert.ok(!templateFiles().includes('deploy-pages.yml'));
    assert.deepEqual(Object.keys(jobs), ['installed', 'build', 'deploy', 'announce', 'open']); // T28a (#465): `installed` = the install gate, a fresh repository has no config yet
  });
  test('triggers: a merge into the default branch, by hand, and the finished run of our own checklist workflow (T10e); never a pull request (no fork code reaches the token)', () => {
    assert.match(code, /^on:\n {2}push:\n {4}branches: \['__DEFAULT_BRANCH__'\]\n {2}workflow_dispatch:\n {2}workflow_run:\n {4}workflows: \['Setup checklist'\]\n {4}types: \[completed\]\n {4}branches: \['__DEFAULT_BRANCH__'\]\n/m);
    assert.doesNotMatch(code, /pull_request|issue_comment/);
    assert.match(code, /^permissions: \{\}$/m, 'nothing by default');
    assert.match(code, /concurrency:\n {2}group: pages\n {2}cancel-in-progress: false/);
  });
  test('least privilege per job: build reads, deploy has exactly pages + id-token, announce comments only; the fork guard is on the first job', () => {
    assert.deepEqual(permissionsAt(jobs.installed, 4), { contents: 'read' }); // T28a: the gate only looks for the config file
    assert.deepEqual(permissionsAt(jobs.build, 4), { contents: 'read', issues: 'read', 'pull-requests': 'read', pages: 'read' }); // T10e: the dashboard reads the queue (read only)
    assert.deepEqual(permissionsAt(jobs.deploy, 4), { pages: 'write', 'id-token': 'write' });
    assert.deepEqual(permissionsAt(jobs.announce, 4), { contents: 'read', 'pull-requests': 'write', issues: 'write' });
    assert.deepEqual(permissionsAt(jobs.open, 4), permissionsAt(jobs.announce, 4)); // T143: no new write right
    for (const [id, block] of Object.entries(jobs)) for (const [k, v] of Object.entries(permissionsAt(block, 4))) assert.ok(levelOf(v) < 99, `${id}.${k}`);
    assert.match(jobs.build, /if: \$\{\{ needs\.installed\.outputs\.on == 'true' && github\.event\.repository\.fork == false && /); // the gate first, then the fork guard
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
  test('no secret, no token input, no inherit: only the GITHUB_TOKEN of the run', () => {
    assert.doesNotMatch(code, /secrets\.|secrets:|inherit/);
    assert.deepEqual([...code.matchAll(/\$\{\{\s*(github\.token|secrets\.[A-Za-z_]+)/g)].map((m) => m[1]), Array(5).fill('github.token')); // T10e: the dashboard step + the announce step; T52b: the bundle step (read token); T143: the question about Pages (read) and the comment `open`
  });
  test('a project without a web is skipped green: upload and deploy depend on the output `deploy` of the stage step; the dir comes from the task, not from a placeholder', () => {
    assert.match(code, /outputs:\n {6}deploy: \$\{\{ steps\.stage\.outputs\.deploy \}\}/);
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
  test('T52b (#587): the previews are bundled AFTER the stage and BEFORE the upload, only when there is a site, by the read token of the build job (no write right anywhere)', () => {
    const steps = wf.jobs.build.steps;
    const at = (name) => steps.findIndex((x) => x.name === name);
    assert.ok(at('Stage the site (empty build = skipped, the dashboard slot is added)') < at('Bundle the PR previews') && at('Bundle the PR previews') < at('Upload the site'));
    const bundle = steps[at('Bundle the PR previews')];
    assert.equal(bundle.if, "steps.stage.outputs.deploy == 'true'");
    assert.deepEqual(bundle.with, { task: 'pr-preview', args: '--which=bundle' });
    assert.equal(bundle.env.GH_TOKEN, '${{ github.token }}');
    assert.deepEqual(permissionsAt(jobs.build, 4), { contents: 'read', issues: 'read', 'pull-requests': 'read', pages: 'read' });
    assert.doesNotMatch(code, /contents: write/);
    assert.equal(resolveTask('pr-preview', ['--which=bundle']).ok, true);
  });
  test('it calls only the allowlisted tasks `ui-status`, `deploy-pages` (stage, comment) and `pr-preview` (bundle), and the placeholders are documented', () => {
    assert.ok(Object.hasOwn(TASKS, 'deploy-pages'));
    assert.equal(resolveTask('deploy-pages', ['--which=stage', '--github-output']).ok, true);
    assert.ok(Object.hasOwn(TASKS, 'ui-status'));
    assert.deepEqual([...code.matchAll(/task: ([a-z-]+)/g)].map((m) => m[1]), ['ui-status', 'deploy-pages', 'pr-preview', 'deploy-pages', 'deploy-pages']);
    assert.deepEqual([...code.matchAll(/args: (.+)/g)].map((m) => m[1]), ['--which=stage --github-output', '--which=bundle', '--which=comment', '--which=open']);
    const documented = new Set([...readme.matchAll(/`(__[A-Z_]+__)`/g)].map((m) => m[1]));
    for (const p of new Set(text.match(/__[A-Z_]+__/g))) assert.ok(documented.has(p), `${p} is not documented in templates/workflows/README.md`);
    assert.ok([...text.matchAll(/teamwain\/teamwain\/actions\/[a-z-]+@(\S+)/g)].every((m) => m[1] === '__TEAMWAIN_REF__'), 'one ref placeholder for teamwain itself');
  });
  test('T143 (#1306): a private project without Pages - the build is saved as ONE file and `open` links to it; the steps and jobs of a project with Pages stay as they were', () => {
    const { build, deploy, announce, open } = wf.jobs;
    const file = build.steps.find((x) => x.id === 'app_file');
    assert.match(file.uses, /^actions\/upload-artifact@[0-9a-f]{40}$/);
    assert.deepEqual(file.with, { path: APP_FILE, archive: false, 'if-no-files-found': 'error', 'retention-days': KEEP_DAYS });
    assert.equal(file.if, "steps.stage.outputs.target != '' && github.event_name != 'workflow_run'");
    assert.equal(file['continue-on-error'], true); // full storage = no link, not a red run
    assert.equal(build.steps.indexOf(file), build.steps.length - 1);
    assert.ok(build.steps.findIndex((x) => x.name === 'Build') < build.steps.findIndex((x) => x.id === 'stage'));
    assert.doesNotMatch(code, /always\(\)|failure\(\)|cancelled\(\)/, 'a failed build never gets a link');
    assert.deepEqual([deploy.if, deploy.needs, announce.if, announce.needs], ["needs.build.outputs.deploy == 'true'", 'build', "${{ github.event_name == 'push' && needs.build.outputs.web != 'false' }}", ['build', 'deploy']]);
    assert.equal(open.if, "${{ github.event_name != 'workflow_run' && (needs.build.outputs.app != '' || needs.build.outputs.app_reason != '') }}");
    assert.equal(build.outputs.web, '${{ steps.stage.outputs.ok }}'); // T263 (#1597): the dashboard alone gets no "Open on your phone"
    assert.equal(open.needs, 'build');
    assert.ok(open.steps.every((x) => !x.run));
    assert.deepEqual([build.outputs.app, build.outputs.app_reason, build.outputs.app_url], ['${{ steps.stage.outputs.target }}', '${{ steps.stage.outputs.reason }}', '${{ steps.app_file.outputs.artifact-url }}']);
  });
});
