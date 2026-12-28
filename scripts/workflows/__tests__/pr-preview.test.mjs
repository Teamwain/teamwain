// T52a (#586): the STANDALONE caller templates/workflows/pr-preview.yml - fork = nothing, previews off = nothing, the write right in exactly ONE job that runs no project code,
// the preview never reaches production (own cache name, own folder), every action pinned, no secret.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { parse } from 'yaml';
import { APP_FILE, KEEP_DAYS } from '#adapters/deploy-pages/lib/app-link.mjs';
import { PAGES_WORKFLOWS } from '#core/init/workflows.mjs';
import { TASKS, resolveTask } from '../run-task.mjs';
import { unpinned } from './actions-pinned.test.mjs';
import { STANDALONE_TEMPLATES, TEMPLATE_DIR, jobsOf, permissionsAt, read, stripComments, usesOf } from './wf-helpers.mjs';

const text = read(join(TEMPLATE_DIR, 'pr-preview.yml'));
const code = stripComments(text);
const wf = parse(text);
const jobs = jobsOf(text);
const readme = read(join(TEMPLATE_DIR, 'README.md'));
const FORK = "github.event.pull_request.head.repo.full_name == github.repository && github.event.repository.fork == false";

describe('pr-preview.yml (standalone caller)', () => {
  test('is a standalone template, rendered only with the Pages adapter, and has the five jobs in order', () => {
    assert.ok(STANDALONE_TEMPLATES.includes('pr-preview.yml'));
    assert.ok(PAGES_WORKFLOWS.includes('pr-preview.yml'));
    assert.deepEqual(Object.keys(jobs), ['gate', 'build', 'publish', 'announce', 'open']);
    assert.deepEqual(wf.jobs.build.needs, 'gate'); assert.deepEqual(wf.jobs.publish.needs, 'build'); assert.deepEqual(wf.jobs.announce.needs, 'publish');
  });
  test('trigger: only a pull request (opened, synchronize, reopened); nothing by default; one preview per PR, a newer push cancels the older', () => {
    assert.deepEqual(wf.on, { pull_request: { types: ['opened', 'synchronize', 'reopened'] } });
    assert.deepEqual(wf.permissions, {});
    assert.equal(wf.concurrency.group, 'pr-preview-${{ github.event.pull_request.number }}');
    assert.equal(wf.concurrency['cancel-in-progress'], true);
  });
  test('fork guard on EVERY job (a fork never gets a write token), and the gate reads the config of the DEFAULT branch, not of the PR', () => {
    for (const id of ['gate', 'build', 'publish', 'announce', 'open']) assert.ok(String(wf.jobs[id].if).includes(FORK), `${id}: fork guard`);
    const checkout = wf.jobs.gate.steps.find((s) => /actions\/checkout/.test(s.uses));
    assert.equal(checkout.with.ref, '__DEFAULT_BRANCH__'); assert.equal(checkout.with['sparse-checkout'], 'teamwain.config.json');
    assert.match(wf.jobs.build.if, /needs\.gate\.outputs\.on == 'true'/);
    assert.match(wf.jobs.publish.if, /needs\.build\.outputs\.staged == 'true'/);
    assert.match(wf.jobs.gate.if, /contains\(fromJSON\('\["web-pwa","web-auth"\]'\), vars\.TEAMWAIN_PROFILE\)/);
  });
  test('least privilege: ONLY `publish` writes contents; `announce` may start a workflow and comment, never write contents; the job that runs PR code reads only', () => {
    assert.deepEqual(permissionsAt(jobs.gate, 4), { contents: 'read', pages: 'read' });
    assert.deepEqual(permissionsAt(jobs.build, 4), { contents: 'read' });
    assert.deepEqual(permissionsAt(jobs.publish, 4), { contents: 'write' });
    assert.deepEqual(permissionsAt(jobs.announce, 4), { contents: 'read', actions: 'write', 'pull-requests': 'write' });
    assert.deepEqual(permissionsAt(jobs.open, 4), { contents: 'read', 'pull-requests': 'write' }); // T143
    assert.equal([...code.matchAll(/contents: write\b/g)].length, 1, 'exactly one contents write right in the whole file');
    assert.equal([...code.matchAll(/: write\b/g)].length, 4, 'contents (publish), actions and pull-requests (announce), pull-requests (open): nothing else');
    assert.doesNotMatch(code, /pages: write|id-token|issues: /);
  });
  test('announce (T52b, #587): no PR code, no project code - it checks out the config of the DEFAULT branch only; the deploy starts on the default branch and only when the branch changed; one comment', () => {
    const steps = wf.jobs.announce.steps;
    assert.equal(steps[0].with.ref, '__DEFAULT_BRANCH__'); assert.equal(steps[0].with['sparse-checkout'], 'teamwain.config.json'); assert.equal(steps[0].with['persist-credentials'], false);
    assert.ok(steps.every((s) => !s.run), 'no `run:` in announce');
    assert.equal(wf.jobs.announce['runs-on'], '__RUNS_ON_HOSTED__');
    const start = steps.find((s) => /^Start the Pages deploy/.test(s.name)); const comment = steps.find((s) => /^Comment the address/.test(s.name));
    assert.equal(start.if, "needs.publish.outputs.status == 'published'");
    assert.equal(start.with.args, '--which=dispatch --ref=__DEFAULT_BRANCH__');
    assert.equal(comment.with.args, '--which=comment --number=${{ github.event.pull_request.number }}');
    assert.ok(steps.indexOf(start) < steps.indexOf(comment));
    assert.equal(wf.jobs.publish.outputs.status, '${{ steps.publish.outputs.status }}');
    assert.equal(wf.jobs.publish.steps.at(-1).id, 'publish');
    assert.doesNotMatch(text.split('\n  announce:')[1], /deploy-pages\.yml.*ref: \$\{\{|head\.ref|head_ref/);
  });
  test('publish runs no project code: no checkout, no install, no build, no PR-controlled expression in a command; the build job never gets the write token', () => {
    const publish = wf.jobs.publish.steps;
    assert.ok(publish.every((s) => !/checkout/.test(s.uses ?? '') && !s.run), 'no checkout and no `run:` in publish');
    assert.deepEqual(publish.map((s) => s.uses.split('@')[0]), ['teamwain/teamwain/actions/setup', 'actions/download-artifact', 'teamwain/teamwain/actions/run-task']);
    assert.doesNotMatch(jobs.build, /github\.token|GH_TOKEN|contents: write/);
    assert.equal(wf.jobs.publish.steps.at(-1).env.GH_TOKEN, '${{ github.token }}');
    assert.doesNotMatch(jobs.announce, /download-artifact/, 'the announce job never touches the artifact');
    for (const m of code.matchAll(/\$\{\{([^}]*)\}\}/g)) assert.doesNotMatch(m[1], /head_ref|head\.ref|title|body|label|user\.login/, `a PR text must not reach a command: ${m[1]}`);
  });
  test('PR code runs on a GitHub-hosted runner only; checkouts keep no credentials; every action is pinned to a full SHA; no secret, no inherit', () => {
    assert.equal(wf.jobs.build['runs-on'], '__RUNS_ON_HOSTED__'); assert.equal(wf.jobs.publish['runs-on'], '__RUNS_ON_HOSTED__'); assert.equal(wf.jobs.announce['runs-on'], '__RUNS_ON_HOSTED__'); assert.equal(wf.jobs.gate['runs-on'], '__RUNS_ON_LIGHT__');
    assert.equal([...code.matchAll(/uses: actions\/checkout@/g)].length, [...code.matchAll(/persist-credentials: false/g)].length);
    assert.deepEqual(unpinned(text), []);
    assert.doesNotMatch(code, /secrets\.|secrets:|inherit/);
    assert.deepEqual([...code.matchAll(/\$\{\{\s*(github\.token|secrets\.[A-Za-z_]+)/g)].map((m) => m[1]), Array(5).fill('github.token')); // gate (reads), publish, dispatch, comment, open
    assert.ok([...text.matchAll(/teamwain\/teamwain\/actions\/[a-z-]+@(\S+)/g)].every((m) => m[1] === '__TEAMWAIN_REF__'));
    for (const j of Object.values(wf.jobs)) assert.ok(j['timeout-minutes'] <= 15);
  });
  test('the preview cannot reach production: a separate artifact, one staged folder, the stage step runs after the build, and the base is the per-PR sub folder', () => {
    const steps = wf.jobs.build.steps.map((s) => s.name ?? s.uses);
    assert.ok(steps.indexOf('Build') < steps.findIndex((n) => /^Stage the preview/.test(n)) && steps.findIndex((n) => /^Stage the preview/.test(n)) < steps.findIndex((n) => n === 'Upload the preview'));
    const upload = wf.jobs.build.steps.find((s) => s.name === 'Upload the preview');
    assert.equal(upload.with.path, '.teamwain-preview/site'); assert.equal(upload.with.name, 'preview-site'); assert.equal(upload.with['if-no-files-found'], 'error');
    assert.equal(wf.jobs.build.env.TEAMWAIN_PREVIEW_BASE, '/${{ github.event.repository.name }}/preview/pr-${{ github.event.pull_request.number }}/');
    assert.doesNotMatch(code, /deploy-pages|upload-pages-artifact|pages: write/, 'production publication is deploy-pages.yml only');
  });
  test('it calls only the allowlisted task `pr-preview` (gate / stage / publish / dispatch / comment); the outputs it reads are declared by run-task; the placeholders are documented', () => {
    assert.ok(Object.hasOwn(TASKS, 'pr-preview'));
    for (const a of ['--which=gate --github-output', '--which=stage --number=1 --github-output', '--which=publish --site=preview-site --number=1', '--which=dispatch --ref=main', '--which=comment --number=1']) assert.equal(resolveTask('pr-preview', a.split(' ')).ok, true, a);
    assert.deepEqual([...code.matchAll(/task: ([a-z-]+)/g)].map((m) => m[1]), Array(7).fill('pr-preview'));
    const action = read(join(TEMPLATE_DIR, '..', '..', 'actions', 'run-task', 'action.yml'));
    for (const o of ['on', 'ok', 'status']) assert.match(action, new RegExp(`\\n {2}'?${o}'?:\\n {4}description: [^\\n]*\\n {4}value: \\$\\{\\{ steps\\.run\\.outputs\\.${o} \\}\\}`), o);
    const documented = new Set([...readme.matchAll(/`(__[A-Z_]+__)`/g)].map((m) => m[1]));
    for (const p of new Set(text.match(/__[A-Z_]+__/g))) assert.ok(documented.has(p), `${p} is not documented in templates/workflows/README.md`);
  });
  test('T143 (#1306): a private project without Pages - no preview branch, no deploy, one saved file and one comment; else exactly the old path', () => {
    const { gate, build, publish, announce, open } = wf.jobs;
    const step = (id) => build.steps.find((x) => x.id === id);
    assert.equal(gate.outputs.state, '${{ steps.gate.outputs.state }}');
    assert.deepEqual([step('stage').if, step('app').if], ["needs.gate.outputs.state != 'file'", "needs.gate.outputs.state == 'file'"]);
    assert.equal(build.outputs.staged, '${{ steps.stage.outputs.ok }}'); // empty without the stage: `publish` is skipped, and `announce` with it
    assert.deepEqual([publish.needs, announce.needs, open.needs], ['build', 'publish', 'build']);
    assert.deepEqual(step('app_file').with, { path: APP_FILE, archive: false, 'if-no-files-found': 'error', 'retention-days': KEEP_DAYS });
    assert.deepEqual([step('app_file').if, step('app_file')['continue-on-error']], ["steps.app.outputs.target != ''", true]);
    assert.ok(open.if.startsWith("${{ (needs.build.outputs.app != '' || needs.build.outputs.app_reason != '') && "));
    assert.equal(open.steps[0].with.ref, '__DEFAULT_BRANCH__');
    assert.ok(open.steps.every((x) => !x.run && !/download-artifact/.test(x.uses)));
    assert.doesNotMatch(code, /always\(\)|failure\(\)|cancelled\(\)/, 'a failed build never gets a link');
  });
});

// T52b (#587): the cleanup workflow templates/workflows/pr-preview-cleanup.yml.
describe('pr-preview-cleanup.yml (standalone caller)', () => {
  const ctext = read(join(TEMPLATE_DIR, 'pr-preview-cleanup.yml'));
  const ccode = stripComments(ctext);
  const cwf = parse(ctext);
  const cjobs = jobsOf(ctext);
  test('is a standalone template rendered only with the Pages adapter; triggers: a CLOSED pull request, weekly, by hand; nothing by default', () => {
    assert.ok(STANDALONE_TEMPLATES.includes('pr-preview-cleanup.yml')); assert.ok(PAGES_WORKFLOWS.includes('pr-preview-cleanup.yml'));
    assert.deepEqual(Object.keys(cwf.on), ['pull_request', 'schedule', 'workflow_dispatch']);
    assert.deepEqual(cwf.on.pull_request, { types: ['closed'] });
    assert.match(cwf.on.schedule[0].cron, /^\d+ \d+ \* \* 1$/);
    assert.deepEqual(cwf.permissions, {});
  });
  test('same concurrency group as pr-preview.yml for a PR (a close cancels an unfinished publish, so the folder cannot come back); the sweep has its own group', () => {
    assert.equal(cwf.concurrency.group, "pr-preview-${{ github.event.pull_request.number || 'sweep' }}");
    assert.equal(wf.concurrency.group.replace('${{ github.event.pull_request.number }}', 'N'), 'pr-preview-N');
    assert.equal(cwf.concurrency['cancel-in-progress'], true);
  });
  test('least privilege: `cleanup` is the only job with contents: write, `redeploy` has only actions: write; no checkout, no project code, no `run:`; fork PRs get nothing', () => {
    assert.deepEqual(Object.keys(cjobs), ['cleanup', 'redeploy']);
    assert.deepEqual(permissionsAt(cjobs.cleanup, 4), { contents: 'write', 'pull-requests': 'read' });
    assert.deepEqual(permissionsAt(cjobs.redeploy, 4), { actions: 'write' });
    assert.equal([...ccode.matchAll(/: write\b/g)].length, 2);
    assert.doesNotMatch(ccode, /actions\/checkout|^\s+run:/m);
    assert.match(cwf.jobs.cleanup.if, /github\.event\.pull_request\.head\.repo\.full_name == github\.repository/);
    assert.match(cwf.jobs.cleanup.if, /github\.event\.repository\.fork == false/); assert.match(cwf.jobs.redeploy.if, /github\.event\.repository\.fork == false/);
    for (const j of Object.values(cwf.jobs)) { assert.equal(j['runs-on'], '__RUNS_ON_HOSTED__'); assert.ok(j['timeout-minutes'] <= 15); }
  });
  test('closed PR = remove its folder; schedule / manual = sweep; the deploy is started again on the DEFAULT branch only when something was removed', () => {
    const steps = cwf.jobs.cleanup.steps;
    const remove = steps.find((s) => s.id === 'remove'); const sweep = steps.find((s) => s.id === 'sweep');
    assert.equal(remove.if, "github.event_name == 'pull_request'"); assert.equal(sweep.if, "github.event_name != 'pull_request'");
    assert.equal(remove.with.args, '--which=remove --number=${{ github.event.pull_request.number }} --github-output'); assert.equal(sweep.with.args, '--which=sweep --github-output');
    assert.equal(cwf.jobs.cleanup.outputs.changed, '${{ steps.remove.outputs.changed || steps.sweep.outputs.changed }}');
    assert.equal(cwf.jobs.redeploy.if.includes("needs.cleanup.outputs.changed == 'true'"), true);
    assert.equal(cwf.jobs.redeploy.steps.at(-1).with.args, '--which=dispatch --ref=__DEFAULT_BRANCH__');
  });
  test('pinned, no secret, the outputs it reads are declared by run-task, the placeholders are documented', () => {
    assert.deepEqual(unpinned(ctext), []);
    assert.doesNotMatch(ccode, /secrets\.|secrets:|inherit/);
    assert.ok([...ctext.matchAll(/teamwain\/teamwain\/actions\/[a-z-]+@(\S+)/g)].every((m) => m[1] === '__TEAMWAIN_REF__'));
    for (const a of ['--which=remove --number=1 --github-output', '--which=sweep --github-output', '--which=dispatch --ref=main']) assert.equal(resolveTask('pr-preview', a.split(' ')).ok, true, a);
    const action = read(join(TEMPLATE_DIR, '..', '..', 'actions', 'run-task', 'action.yml'));
    assert.match(action, /\n {2}changed:\n {4}description: [^\n]*\n {4}value: \$\{\{ steps\.run\.outputs\.changed \}\}/);
    for (const m of ccode.matchAll(/\$\{\{([^}]*)\}\}/g)) assert.doesNotMatch(m[1], /head_ref|head\.ref|title|body|label|user\.login/, m[1]);
    const documented = new Set([...readme.matchAll(/`(__[A-Z_]+__)`/g)].map((m) => m[1]));
    for (const p of new Set(ctext.match(/__[A-Z_]+__/g))) assert.ok(documented.has(p), `${p} is not documented`);
  });
});
