// T281 (#1642): the one small job after a push: teamwain-lib-after-push.yml, its two callers, the plan (what is switched off stays off), the labels without a `pull_request` event and the rendering.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { parseProjectConfig } from '#core/config/index.mjs';
import { AFTER_PUSH_PATH, OWN_PUSH_FILES, prepareOwnPush, runsAfterPush } from '#core/init/after-push.mjs';
import { runInit, starterConfig } from '#core/init/init.mjs';
import { MANIFEST_FILE, entryOf, manifestText } from '#core/init/manifest.mjs';
import { buildPlan } from '#core/init/plan.mjs';
import { runSync } from '#core/init/sync.mjs';
import { evaluate } from '../../e2e/idle-minutes.mjs';
import { STEPS, doneByDeploy, planAfterPush, run } from '../after-push-plan.mjs';
import { PUSHED_HOURS, syncPushed } from '../prompt-label-sync.mjs';
import { TASKS } from '../run-task.mjs';
import { ACTIONS_DIR, TEMPLATE_DIR, WF_DIR, effectivePermissions, levelOf, read, stripComments } from './wf-helpers.mjs';

const text = read(join(WF_DIR, 'teamwain-lib-after-push.yml'));
const lib = parse(text);
const { after } = lib.jobs;
const template = (f) => read(join(TEMPLATE_DIR, f));
const callers = { 'after-push.yml': parse(template('after-push.yml')), 'deploy-pages.yml': parse(template('deploy-pages.yml')) };
const bare = (e) => String(e).replace(/^\$\{\{\s*|\s*\}\}$/g, '');
const step = (id) => after.steps.find((s) => s.id === id);

describe('the job', () => {
  test('rights = the union of the jobs it replaces, nothing new; both callers grant exactly that', () => {
    const union = {};
    const add = (perms) => { for (const [k, v] of Object.entries(perms)) if (levelOf(v) > levelOf(union[k] ?? 'none')) union[k] = v; };
    for (const [f, id] of [['setup-check', 'check'], ['prompt-label-sync', 'sync'], ['pr-health', 'health']]) add(effectivePermissions(read(join(WF_DIR, `teamwain-lib-${f}.yml`)))[id]);
    for (const job of [parse(template('pr-preview-cleanup.yml')).jobs, parse(template('repomap.yml')).jobs].flatMap(Object.values)) add(job.permissions);
    assert.deepEqual(after.permissions, union);
    for (const [f, wf] of Object.entries(callers)) assert.deepEqual(wf.jobs.after.permissions, union, f);
  });
  test('no code of the project, no pull request and no value of the event in a script; the notification secrets reach only the conflict watcher', () => {
    const code = stripComments(text);
    assert.doesNotMatch(code, /npm|install-command|prepare-command|local-checks|gate-runs-on|head_ref|pull_request\.head/);
    for (const s of after.steps) assert.doesNotMatch(String(s.run ?? ''), /\$\{\{/, s.name);
    assert.deepEqual(after.steps.filter((s) => JSON.stringify(s).includes('secrets.')).map((s) => s.id), ['health']);
    assert.deepEqual(after.steps.filter((s) => String(s.uses).startsWith('actions/checkout@')).map((s) => s.with), [{ ref: '${{ inputs.default-branch }}', 'persist-credentials': false }]);
    const push = after.steps.filter((s) => s.env?.GIT_CONFIG_COUNT);
    assert.deepEqual(push.map((s) => s.id), ['map', 'mapcommit'], 'git has the token only where the map is pushed');
    for (const { env } of push) { // git really takes the token from the helper, on any address of GitHub
      const r = spawnSync('git', ['credential', 'fill'], { input: 'protocol=https\nhost=git.example.com\n\n', env: { PATH: process.env.PATH, HOME: mkdtempSync(join(tmpdir(), 'home-')), GIT_CONFIG_NOSYSTEM: '1', ...env, GH_TOKEN: 'run-token' }, encoding: 'utf8' });
      assert.match(r.stdout, /username=x-access-token\npassword=run-token/, r.stderr);
    }
  });
  test('the callers pass declared inputs only, every required one and all three secrets by name; the build and the gate stay jobs of their own', () => {
    const { inputs, secrets } = lib.on.workflow_call;
    for (const [f, wf] of Object.entries(callers)) {
      const job = wf.jobs.after;
      assert.deepEqual(Object.keys(job.with).filter((k) => !inputs[k]), [], f);
      assert.deepEqual(Object.keys(inputs).filter((k) => inputs[k].required && !job.with[k]), [], f);
      assert.deepEqual(Object.keys(job.secrets), Object.keys(secrets), f);
    }
    assert.deepEqual(Object.keys(callers['after-push.yml'].on), ['push']);
    for (const [k, v] of Object.entries(callers['deploy-pages.yml'].jobs.build.permissions)) assert.equal(v, 'read', k);
  });
  test('every small task may fail alone; the last step is red and names the failed ones; behind the build the run itself stays green', () => {
    const own = after.steps.filter((s) => s.id && s.id !== 'installed');
    const result = after.steps.at(-1);
    for (const s of own) { assert.equal(s['continue-on-error'], true, s.id); assert.ok(result.env.RESULTS.includes(`${s.id}=\${{ steps.${s.id}.outcome }}`), s.id); if (s.with?.task) assert.ok(TASKS[s.with.task], s.id); }
    assert.equal(bare(after['continue-on-error']), "inputs.after-build == 'true'");
    assert.equal(callers['deploy-pages.yml'].jobs.after.with['after-build'], 'true');
    const go = (RESULTS) => { const f = join(mkdtempSync(join(tmpdir(), 'after-')), 's'); writeFileSync(f, ''); return spawnSync('bash', ['-eo', 'pipefail', '-c', result.run], { env: { ...process.env, RESULTS, GITHUB_STEP_SUMMARY: f }, encoding: 'utf8' }); };
    assert.equal(go('labels=success map=skipped').status, 0);
    for (const how of ['failure', 'cancelled']) {
      const lost = go(`open=success plan=${how} labels=skipped`);
      const said = /^::warning [^\n]*$/m.exec(lost.stdout)?.[0] ?? '';
      for (const name of Object.keys(STEPS)) assert.ok(said.includes(name), `${how}: the run says that ${name} was left out`);
    }
    assert.doesNotMatch(go('plan=success labels=failure').stdout, /::warning/);
    const bad = go('labels=failure setup=success health=cancelled');
    assert.equal(bad.status, 1); assert.match(bad.stdout, /failed: labels health \(/);
  });
  test('it starts although the `deploy` it waits for was skipped, after a push and by hand; after the checklist only to finish a replaced push', () => {
    assert.match(after.if, /^\$\{\{ !cancelled\(\) && /);
    const starts = (event_name, catchUp = 'false', over = {}) => Boolean(evaluate(bare(after.if), { github: { event_name, repository: 'o/r', ref: 'refs/heads/main', event: { repository: { full_name: 'o/r', fork: false } }, ...over }, inputs: { repo: 'o/r', 'default-branch': 'main', 'catch-up': catchUp } }));
    assert.deepEqual([starts('push'), starts('workflow_dispatch'), starts('workflow_run', 'true')], [true, true, true]);
    assert.deepEqual([starts('workflow_run'), starts('pull_request', 'true'), starts('push', 'true', { ref: 'refs/heads/x' })], [false, false, false]);
    for (const id of ['plan', 'announce']) assert.match(step(id).if, /\(github\.event_name == 'push' \|\| inputs\.catch-up == 'true'\)/, id);
    assert.match(callers['deploy-pages.yml'].jobs.after.with['catch-up'], /needs\.build\.outputs\.left == 'true'/);
  });
  test('every step of the plan has its step here and waits for the plan', () => {
    for (const name of Object.keys(STEPS)) assert.equal(bare(step(name).if), `contains(steps.plan.outputs.steps, ' ${name} ')`, name);
    const declared = parse(read(join(ACTIONS_DIR, 'run-task', 'action.yml'))).outputs;
    assert.ok(declared.steps && declared.changed, 'a composite action passes on only what it declares');
    assert.equal(bare(step('redeploy').if), "steps.previews.outputs.changed == 'true' && inputs.site-live == 'true'", 'a project without a published site is not built twice');
  });
});

const render = (config = {}, over = {}) => {
  const base = starterConfig({ repo: 'o/r', owner: 'o', deploy: 'pages', ...config });
  const plan = buildPlan(parseProjectConfig({ ...base, ...over }), { vars: { teamwainDir: '/srv/pin' }, ref: 'v1.2.3' });
  return { plan, files: Object.fromEntries(plan.files.filter((f) => f.path.startsWith('.github/workflows/')).map((f) => [f.path.split('/').at(-1), f.text])) };
};
const { files } = render();
const states = (over = {}) => new Map(Object.values(STEPS).map(({ file }) => [file, over[file] ?? 'active']));

describe('the plan: the file of a task is its switch', () => {
  test('a rendered project: everything runs here', () => assert.deepEqual(planAfterPush({ files, states: states() }), { steps: Object.keys(STEPS), skipped: [] }));
  test('switched off, deleted or unknown to GitHub = left out, the others run', () => {
    for (const [name, { file }] of Object.entries(STEPS)) {
      const rest = Object.keys(STEPS).filter((n) => n !== name);
      for (const state of ['disabled_manually', 'disabled_inactivity']) assert.deepEqual(planAfterPush({ files, states: states({ [file]: state }) }).steps, rest, `${name} ${state}`);
      assert.deepEqual(planAfterPush({ files: { ...files, [file]: undefined }, states: states() }).steps, rest, name);
      const unknown = states(); unknown.delete(file);
      assert.deepEqual(planAfterPush({ files, states: unknown }).steps, rest, name);
    }
  });
  test('a file that still starts after the push itself (older or edited) is left alone: nothing runs twice', () => {
    const older = (f, a, b) => { const t = files[f].replace(a, b); assert.notEqual(t, files[f], f); return { ...files, [f]: t }; };
    const push = ['on:\n', 'on:\n  push:\n    branches: [main]\n'];
    for (const [name, f] of [['setup', older('setup-check.yml', ...push)], ['health', older('pr-health.yml', ...push)], ['map', older('repomap.yml', ...push)], ['labels', older('prompt-label-sync.yml', 'on:\n', 'on:\n  pull_request:\n    types: [closed]\n')], ['previews', older('pr-preview-cleanup.yml', 'merged == true', 'x == true')]]) {
      assert.deepEqual(planAfterPush({ files: f, states: states() }), { steps: Object.keys(STEPS).filter((n) => n !== name), skipped: [[name, 'its own workflow starts after the push']] });
    }
  });
  test('a project that left Pages and kept the old deploy-pages.yml: only one of the two jobs works, and never none', () => {
    const on = new Map([['deploy-pages.yml', 'active']]), deployText = files['deploy-pages.yml'], recorded = entryOf(deployText, true), at = (f) => `o/r/.github/workflows/${f}@refs/heads/main`;
    assert.equal(doneByDeploy({ workflowRef: at('after-push.yml'), deployText, recorded, states: on }), true);
    for (const other of [{ workflowRef: at('deploy-pages.yml') }, { workflowRef: undefined }, { deployText: undefined }, { deployText: 'on:\n  push:\njobs:\n  build:\n' }, { deployText: `${deployText}# mine\n` }, { recorded: undefined }, { states: null }, { states: new Map([['deploy-pages.yml', 'disabled_manually']]) }, { states: new Map() }]) assert.equal(doneByDeploy({ workflowRef: at('after-push.yml'), deployText, recorded, states: on, ...other }), false, JSON.stringify(Object.keys(other)));
  });
  test('GitHub does not answer: what deletes a branch does not run, the rest does; the task writes the output', async () => {
    const root = mkdtempSync(join(tmpdir(), 'plan-'));
    mkdirSync(join(root, '.github', 'workflows'), { recursive: true });
    for (const [f, t] of Object.entries(files)) writeFileSync(join(root, '.github', 'workflows', f), t);
    const go = async (call, caller) => { const out = join(mkdtempSync(join(tmpdir(), 'out-')), 'o'); writeFileSync(out, ''); assert.equal(await run({ env: { GITHUB_WORKSPACE: root, GITHUB_REPOSITORY: 'o/r', GITHUB_OUTPUT: out, ...(caller && { GITHUB_WORKFLOW_REF: `o/r/.github/workflows/${caller}@refs/heads/main` }) }, call, out: () => {} }), 0); return readFileSync(out, 'utf8').trim(); };
    assert.equal(await go(async () => { throw new Error('HTTP 500'); }), 'steps= labels setup health map');
    const workflows = Object.values(STEPS).map(({ file }) => ({ path: `.github/workflows/${file}`, state: file === 'repomap.yml' ? 'disabled_manually' : 'active' }));
    assert.equal(await go(async () => ({ workflows })), 'steps= labels previews setup health');
    mkdirSync(join(root, '.teamwain'), { recursive: true });
    writeFileSync(join(root, MANIFEST_FILE), manifestText('v1.2.3', { '.github/workflows/deploy-pages.yml': entryOf(files['deploy-pages.yml'], true) }, []));
    const twin = async () => ({ workflows: [...workflows, { path: '.github/workflows/deploy-pages.yml', state: 'active' }] });
    assert.deepEqual([await go(twin, 'after-push.yml'), await go(twin, 'deploy-pages.yml')], ['steps=', 'steps= labels previews setup health']);
  });
});

describe('labels after a push', () => {
  const now = Date.parse('2026-12-29T12:00:00Z');
  const cfg = { labels: { prompt: 'prompt', state: { review: 'prompt:review', slouceno: 'prompt:slouceno' } } };
  const pr = (number, over = {}) => ({ number, body: `Refs #${number + 100}`, merged_at: '2026-12-29T11:00:00Z', merge_commit_sha: `sha${number}`, base: { ref: 'main' }, ...over });
  const go = async (pulls, issue = {}) => {
    const closed = [];
    const gh = { call: async (method, path) => {
      if (method === 'GET' && path.startsWith('/pulls?')) return pulls;
      if (method === 'GET') return { state: 'open', labels: ['prompt', 'prompt:review'], ...issue };
      if (method === 'PATCH') closed.push(path);
      return {};
    } };
    const errors = await syncPushed({ gh, sha: 'sha1', cfg, defaultBranch: 'main', now, log: () => {} });
    return [errors, closed];
  };
  test('every PR merged lately, also of a push whose run was replaced; not an old one, not one closed without a merge', async () => {
    const old = new Date(now - (PUSHED_HOURS + 1) * 3600000).toISOString();
    assert.deepEqual(await go([pr(1), pr(2), pr(3, { merged_at: null }), pr(4, { merged_at: old }), pr(5, { base: { ref: 'other' } })]), [0, ['/issues/101', '/issues/102']]);
  });
  test('an issue a person reopened stays open, unless this very push merged its PR; a closed one is left alone', async () => {
    assert.deepEqual(await go([pr(1), pr(2)], { state_reason: 'reopened' }), [0, ['/issues/101']]);
    assert.deepEqual(await go([pr(1), pr(2)], { state: 'closed' }), [0, []]);
  });
  test('an answer that is not a list is an error, not "nothing merged"', async () => { await assert.rejects(go({}), /unexpected answer/); });
});

describe('rendering', () => {
  test('with `pages` the job stands behind the build, otherwise it is a workflow of its own; never both, and `sync` takes the leftover away', () => {
    assert.ok(!files['after-push.yml'] && parse(files['deploy-pages.yml']).jobs.after);
    assert.ok(render().plan.foreign.includes(AFTER_PUSH_PATH));
    for (const deploy of ['none', 'command', 'firebase']) { const dir = mkdtempSync(join(tmpdir(), 'render-')); const r = runInit({ dir, repo: 'acme/demo', teamwainDir: '/srv/pin', ref: 'v1.2.3', deploy }); if (r.code === 0) assert.match(readFileSync(join(dir, AFTER_PUSH_PATH), 'utf8'), /teamwain-lib-after-push\.yml@v1\.2\.3/, deploy); }
    const dir = mkdtempSync(join(tmpdir(), 'switch-'));
    assert.equal(runInit({ dir, repo: 'acme/demo', teamwainDir: '/srv/pin', deploy: 'none' }).code, 0);
    const file = join(dir, 'teamwain.config.json');
    const config = JSON.parse(readFileSync(file, 'utf8'));
    writeFileSync(file, JSON.stringify({ ...config, adapters: { ...config.adapters, deploy: 'pages' } }, null, 2));
    const r = runSync({ dir });
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.throws(() => readFileSync(join(dir, AFTER_PUSH_PATH)), /ENOENT/);
  });
  test('no small task keeps a trigger of its own after a push; a taken-over project keeps them all and never gets the one job', () => {
    for (const f of OWN_PUSH_FILES) { assert.doesNotMatch(files[f], /OWN-PUSH/); assert.deepEqual(Object.keys(parse(files[f]).on).filter((e) => ['push', 'pull_request'].includes(e)), [], f); }
    const taken = render({ deploy: 'none' }, { takeover: { parts: ['cleanup', 'dispatch'] } }).files;
    assert.equal(taken['after-push.yml'], undefined);
    assert.ok(parse(taken['pr-health.yml']).on.push && parse(taken['repomap.yml']).on.push && parse(taken['prompt-label-sync.yml']).on.pull_request);
    for (const f of OWN_PUSH_FILES.filter((x) => x !== 'setup-check.yml')) assert.doesNotMatch(taken[f], /OWN-PUSH/); // the checklist is never in a taken-over project
    assert.deepEqual(planAfterPush({ files: taken, states: states() }).steps, []);
    assert.throws(() => prepareOwnPush('on:\n', 'repomap.yml', { takenOver: false }, 'workflows/repomap.yml'), /workflows\/repomap\.yml.*OWN-PUSH/);
  });
});
