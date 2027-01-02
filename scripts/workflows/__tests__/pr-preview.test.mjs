// T52a (#586): the STANDALONE caller templates/workflows/pr-preview.yml - fork = nothing, previews off = nothing, the write right in exactly ONE job that runs no project code,
// the preview never reaches production (own cache name, own folder), every action pinned, no secret.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { parse } from 'yaml';
import { APP_FILE, KEEP_DAYS } from '#adapters/deploy-pages/lib/app-link.mjs';
import { COMPARE_FILE } from '#adapters/deploy-pages/lib/before-after.mjs';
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
    assert.deepEqual(wf.jobs.build.needs, 'gate'); assert.deepEqual(wf.jobs.publish.needs, ['gate', 'build']); assert.deepEqual(wf.jobs.announce.needs, ['gate', 'publish']);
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
    assert.ok(steps.indexOf(comment) < steps.indexOf(start), 'the comment first: a deploy that does not start must not take the address away');
    assert.equal(comment.if, undefined); assert.equal(steps.at(-1), start);
    assert.equal(wf.jobs.publish.outputs.status, '${{ steps.publish.outputs.status }}');
    assert.deepEqual(wf.jobs.publish.steps.slice(-2).map((s) => s.id), ['publish', 'compare']);
    assert.doesNotMatch(text.split('\n  announce:')[1], /deploy-pages\.yml.*ref: \$\{\{|head\.ref|head_ref/);
  });
  test('T263 (#1597): the build of a preview never gets the address or the key of the live database; only an own trial database, and the comment says which it was', () => {
    const build = wf.jobs.build.steps.find((s) => s.name === 'Build');
    const comment = wf.jobs.announce.steps.find((s) => s.with?.args?.startsWith('--which=comment'));
    const format = (text, v) => text.replace('{0}', v);
    const value = (expr, vars) => new Function('vars', 'format', `return ${/^\$\{\{(.*)\}\}$/.exec(expr)[1]}`)({ TEAMWAIN_PROFILE: '', SUPABASE_URL: '', SUPABASE_PUBLISHABLE_KEY: '', PREVIEW_SUPABASE_URL: '', PREVIEW_SUPABASE_PUBLISHABLE_KEY: '', ...vars }, format); // GitHub reads == != && || the same way for texts
    const got = (vars) => [value(build.env.VITE_SUPABASE_URL, vars), value(build.env.VITE_SUPABASE_PUBLISHABLE_KEY, vars), value(comment.env.PREVIEW_DATABASE, vars)];
    const live = { SUPABASE_URL: 'https://live.supabase.co', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_live' };
    const trial = { PREVIEW_SUPABASE_URL: 'https://trial.supabase.co', PREVIEW_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_trial' };
    assert.deepEqual(got(live), ['', '', 'none']);
    assert.deepEqual(got({ ...live, ...trial }), ['https://trial.supabase.co', 'sb_publishable_trial', 'trial']);
    assert.deepEqual(got({ ...live, ...trial, TEAMWAIN_PROFILE: 'web-pwa' }).slice(0, 2), ['', '']);
    assert.deepEqual(got({ ...live, PREVIEW_SUPABASE_URL: live.SUPABASE_URL, PREVIEW_SUPABASE_PUBLISHABLE_KEY: live.SUPABASE_PUBLISHABLE_KEY }), ['', '', 'none'], 'the live values copied by mistake');
    assert.deepEqual(got({ ...live, PREVIEW_SUPABASE_URL: `${live.SUPABASE_URL}/`, PREVIEW_SUPABASE_PUBLISHABLE_KEY: live.SUPABASE_PUBLISHABLE_KEY }), ['', '', 'none'], 'the same database written another way');
    for (const [liveUrl, previewUrl] of [['', ''], ['', '/'], ['/', ''], ['/', '/']]) {
      const same = { SUPABASE_URL: `${live.SUPABASE_URL}${liveUrl}`, SUPABASE_PUBLISHABLE_KEY: live.SUPABASE_PUBLISHABLE_KEY, PREVIEW_SUPABASE_URL: `${live.SUPABASE_URL}${previewUrl}`, PREVIEW_SUPABASE_PUBLISHABLE_KEY: 'older-anon-key' };
      assert.deepEqual(got(same), ['', '', 'none'], `the live address with another key: "${liveUrl}" / "${previewUrl}"`);
    }
    assert.deepEqual(got({ ...live, ...trial, PREVIEW_SUPABASE_PUBLISHABLE_KEY: live.SUPABASE_PUBLISHABLE_KEY }), ['', '', 'none'], 'the live key with another address');
    for (const end of ['', '/']) assert.deepEqual(got({ ...trial, PREVIEW_SUPABASE_URL: `${trial.PREVIEW_SUPABASE_URL}${end}` }), [`${trial.PREVIEW_SUPABASE_URL}${end}`, 'sb_publishable_trial', 'trial'], 'no live database set: the trial one is allowed');
    for (const base of [live, {}]) assert.deepEqual(got({ ...base, ...trial, PREVIEW_SUPABASE_URL: '/' }), ['', '', 'none'], 'a lone slash is not an address');
    assert.equal(build.env.VITE_TEAMWAIN_PREVIEW, 'true');
    for (const job of Object.values(wf.jobs)) for (const env of [job.env, ...job.steps.filter((s) => s !== build).map((s) => s.env)]) assert.doesNotMatch(JSON.stringify(Object.keys(env ?? {})), /SUPABASE/);
  });
  test('T263: the starter with sign-in says in such a preview that signing in does not work there, not how to connect it', () => {
    const ui = join(TEMPLATE_DIR, '..', 'starter-app', 'web-auth', 'src', 'ui');
    const demo = read(join(ui, 'DemoMode.tsx'));
    assert.match(demo, /import\.meta\.env\.VITE_TEAMWAIN_PREVIEW === 'true'/);
    assert.match(demo, /preview \? t\.demoPreview : t\.demoHint/);
    assert.match(demo, /\{!preview && <p>\{t\[REASON_KEY\[reason\]\]/);
    assert.equal([...read(join(ui, 'auth-texts.ts')).matchAll(/demoPreview: '[^']{60,}'/g)].length, 3);
  });
  test('publish runs no project code: no checkout, no install, no build, no PR-controlled expression in a command; the build job never gets the write token', () => {
    const publish = wf.jobs.publish.steps;
    assert.ok(publish.every((s) => !/checkout/.test(s.uses ?? '') && !s.run), 'no checkout and no `run:` in publish');
    assert.deepEqual(publish.map((s) => s.uses.split('@')[0]), ['teamwain/teamwain/actions/setup', 'actions/download-artifact', 'teamwain/teamwain/actions/run-task', 'actions/upload-artifact']);
    assert.doesNotMatch(jobs.build, /github\.token|GH_TOKEN|contents: write/);
    assert.equal(publish.find((s) => s.id === 'publish').env.GH_TOKEN, '${{ github.token }}');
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
    for (const a of ['--which=gate --github-output', '--which=stage --number=1 --github-output', '--which=publish --site=preview-site --number=1 --github-output', '--which=dispatch --ref=main', '--which=comment --number=1']) assert.equal(resolveTask('pr-preview', a.split(' ')).ok, true, a);
    assert.deepEqual([...code.matchAll(/task: ([a-z-]+)/g)].map((m) => m[1]), Array(8).fill('pr-preview'));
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
    assert.equal(build.outputs.staged, '${{ steps.stage.outputs.ok }}'); // empty without the stage: `publish` runs only for pictures (T183) and `announce` is skipped
    assert.deepEqual([publish.needs, announce.needs, open.needs], [['gate', 'build'], ['gate', 'publish'], ['build', 'publish']]);
    assert.deepEqual(step('app_file').with, { path: APP_FILE, archive: false, 'if-no-files-found': 'error', 'retention-days': KEEP_DAYS });
    assert.deepEqual([step('app_file').if, step('app_file')['continue-on-error']], ["steps.app.outputs.target != ''", true]);
    assert.ok(open.if.startsWith("${{ !cancelled() && needs.build.result == 'success' && (needs.build.outputs.app != '' || needs.build.outputs.app_reason != '') && "));
    assert.equal(open.steps[0].with.ref, '__DEFAULT_BRANCH__');
    assert.ok(open.steps.every((x) => !x.run && !/download-artifact/.test(x.uses)));
    assert.doesNotMatch(code, /always\(\)|failure\(\)/); assert.equal(code.split('cancelled()').length, 2, 'only `open` runs after a skipped job, and it asks for a build that succeeded: a failed one never gets a link');
  });
  test('T183 (#1389): the pictures are taken in the job that reads only, between the stage and the upload; they never make a run red; pictures alone start no deploy and no comment', () => {
    const { build, publish, announce } = wf.jobs;
    const ids = build.steps.map((x) => x.id); const step = (id) => build.steps.find((x) => x.id === id);
    assert.ok(ids.indexOf('stage') < ids.indexOf('pictures') && ids.indexOf('pictures') < ids.indexOf('upload'));
    assert.deepEqual([step('pictures')['continue-on-error'], step('pictures')['timeout-minutes'], step('pictures').env, step('pictures').with.args], [true, 1, undefined, '--which=pictures --github-output']);
    assert.equal(step('upload').if, "steps.stage.outputs.ok == 'true' || steps.pictures.outputs.ok == 'true'");
    assert.equal(step('upload')['continue-on-error'], "${{ steps.stage.outputs.ok != 'true' }}", 'the upload of a real preview still fails loudly');
    assert.equal(build.outputs.pictures, "${{ steps.upload.outputs.artifact-id != '' && steps.pictures.outputs.ok || '' }}");
    assert.ok(publish.if.startsWith("${{ (needs.build.outputs.staged == 'true' || needs.build.outputs.pictures == 'true') && "));
    assert.ok(announce.if.startsWith("${{ needs.gate.outputs.state != 'file' && needs.publish.outputs.status != 'pictures' && "), 'the gate alone stops it as well');
    assert.equal(resolveTask('pr-preview', ['--which=pictures', '--github-output']).ok, true);
  });
  test('T183: saving only pictures never makes the run red, saving a real preview still does; nothing is written without the download', () => {
    const { publish } = wf.jobs; const soft = "${{ needs.build.outputs.staged != 'true' }}";
    assert.deepEqual([publish, ...publish.steps].map((x) => x['continue-on-error']), [...Array(4).fill(soft), true]);
    assert.equal(publish.steps.find((x) => x.id === 'publish').if, "steps.download.outcome == 'success'"); assert.equal(publish.steps[1].id, 'download');
  });
  test('T185 (#1391): the page "before and after" is saved like the app, by the job that checked the pictures; both comments get its address; a full storage or no page = no link and a green run', () => {
    const { gate, publish, announce, open } = wf.jobs; const compare = publish.steps.at(-1), app = wf.jobs.build.steps.find((x) => x.id === 'app_file');
    assert.deepEqual([compare.id, compare.if, compare['continue-on-error'], compare.uses], ['compare', "steps.publish.outputs.target != ''", true, app.uses]);
    assert.deepEqual(compare.with, { ...app.with, path: COMPARE_FILE });
    assert.equal(publish.outputs.compare_url, '${{ steps.compare.outputs.artifact-url }}'); assert.equal(gate.outputs.lang, '${{ steps.gate.outputs.result }}');
    const args = publish.steps.find((x) => x.id === 'publish').with.args; assert.ok(args.includes(' --lang=${{ needs.gate.outputs.lang }} '));
    for (const a of [args.replace('${{ github.event.pull_request.number }}', '1').replace('${{ needs.gate.outputs.lang }}', 'cs')]) assert.equal(resolveTask('pr-preview', a.split(' ')).ok, true, a);
    for (const job of [announce, open]) assert.deepEqual(job.steps.map((x) => x.env?.COMPARE_URL).filter(Boolean), ['${{ needs.publish.outputs.compare_url }}']);
  });
  test('every step whose output is read has the switch `--github-output` (in every template; a task that needs the switch is one that has it somewhere)', () => {
    const steps = STANDALONE_TEMPLATES.flatMap((f) => Object.entries(parse(read(join(TEMPLATE_DIR, f))).jobs ?? {}).flatMap(([id, j]) => (j.steps ?? []).filter((s) => /\/run-task@/.test(s.uses ?? '')).map((s) => ({ at: `${f}: ${id}.${s.id}`, task: s.with.task, on: /(^| )--github-output( |$)/.test(s.with.args ?? ''), read: Boolean(s.id) && JSON.stringify(j).includes(`steps.${s.id}.outputs.`) }))));
    const needs = new Set(steps.filter((s) => s.on).map((s) => s.task));
    assert.ok(steps.some((s) => s.read && s.at === 'pr-preview.yml: publish.publish'), 'the step of `publish` is among the checked ones');
    assert.deepEqual(steps.filter((s) => s.read && needs.has(s.task) && !s.on).map((s) => s.at), []);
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
