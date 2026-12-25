// T94n (#969): the file names of the deploy workflows are settings of the project (`names.*` of the release-train data), because the access to the cloud is often bound to them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import adapter from '#adapters/deploy-firebase/index.mjs';
import { normalizeRiskB } from '#core/config/risk-b.mjs';
import { workflowVetoEligible } from '#core/approval/wf-veto.mjs';
import { checkDeployNames } from '#core/doctor/checks-deploy-names.mjs';
import { checkApprovalEnvironments, checkDeployFirstRun, checkHosting } from '#core/doctor/checks-deploy.mjs';
import { collectFacts } from '#core/doctor/facts.mjs';
import { onlineChecks } from '#core/doctor/online.mjs';
import { renamedDeployRows } from '#core/runners/ctl-allow.mjs';
import { loadTrainContext } from '#core/train/cli/context.mjs';
import { adapterCtx } from '#core/train/cli/window-common.mjs';
import { groupWorkflows } from '#core/train/dispatch-deploy.mjs';
import { DEFAULT_TRAIN_NAMES, DEPLOY_FILE_KEYS, afterNames, trainNames, withInstalledNames } from '#core/train/names.mjs';
import { applyRemoval } from '#core/takeover/remove.mjs';
import { COMMAND_WORKFLOWS, FIREBASE_WORKFLOWS } from '../workflows.mjs';
import { runSync } from '../sync.mjs';
import { cli, initIn, read, tmp, tree } from './helpers.mjs';

const TRAIN = 'deploy/release-train.json';
const wf = (f) => `.github/workflows/${f}`;
const setNames = (dir, names, more = {}) => {
  const train = { ...JSON.parse(read(dir, TRAIN)), ...more, names };
  writeFileSync(join(dir, TRAIN), JSON.stringify(train, null, 2));
};
const project = (deploy = 'firebase') => { const dir = tmp(); assert.equal(initIn(dir, '--adapter-deploy', deploy).code, 0); return dir; };
const ALL = Object.fromEntries(Object.entries(DEPLOY_FILE_KEYS).map(([file, key]) => [key, `cloud-${file.slice(7)}`]));
const ids = (dir) => checkDeployNames(collectFacts(dir)).map((f) => `${f.level}: ${f.message}`);

test('every deploy workflow of the two adapters has a key; its default is the template name', () => {
  const deploys = [...FIREBASE_WORKFLOWS, ...COMMAND_WORKFLOWS].filter((f) => f.startsWith('deploy-'));
  assert.deepEqual(Object.keys(DEPLOY_FILE_KEYS).sort(), deploys.sort());
  for (const [file, key] of Object.entries(DEPLOY_FILE_KEYS)) assert.equal(DEFAULT_TRAIN_NAMES[key], file);
});

test('a name is only a .yml file of the workflow folder, and never the name of another workflow', () => {
  const ok = (names) => trainNames({ names }).ok;
  assert.ok(ok(ALL));
  for (const bad of ['../x.yml', 'a/b.yml', 'a\\b.yml', '.x.yml', 'x.yaml', 'x', 'x.yml\n', 'x y.yml', '$x.yml', '', null, 3]) assert.ok(!ok({ deployFunctionsWorkflow: bad }), String(bad));
  assert.ok(!ok({ deployFunctionsWorkflow: 'cloud.yml', deployHostingWorkflow: 'Cloud.yml' }), 'twice');
  assert.ok(!ok({ deployFunctionsWorkflow: 'deploy-hosting.yml', deployHostingWorkflow: 'cloud.yml' }), 'the default of another one');
  assert.ok(!ok({ deployFunctionsWorkflow: 'teamwain-captain.yml' }), 'the captain');
  assert.ok(ok({ newFnWorkflow: 'deploy-x.yaml' }), 'the older key keeps what it allowed');
});

test('sync installs the workflows under the set names and the callers name each other by them; the old file is only reported', () => {
  const dir = project();
  setNames(dir, ALL);
  const r = runSync({ dir, lang: 'en' });
  assert.equal(r.code, 0, r.lines.join('\n'));
  for (const f of FIREBASE_WORKFLOWS.filter((x) => x.startsWith('deploy-'))) {
    assert.ok(existsSync(join(dir, wf(ALL[DEPLOY_FILE_KEYS[f]]))), f);
    assert.ok(r.lines.some((l) => l.startsWith('orphan:') && l.includes(wf(f))), `${f} reported`);
  }
  assert.match(read(dir, wf('cloud-admin-fn.yml')), /caller-workflow: cloud-admin-fn\.yml/);
  assert.match(read(dir, wf('cloud-new-fn.yml')), /caller-workflow: cloud-new-fn\.yml/);
  assert.match(read(dir, wf('cloud-hosting-rollback.yml')), /deploy-workflow: cloud-hosting\.yml/);
  assert.equal(runSync({ dir, check: true }).code, 0, 'settled');
});

test('the default names written out render the same files as no names at all', () => {
  const dir = project();
  const before = Object.fromEntries(tree(dir).filter((f) => f.startsWith('.github/')).map((f) => [f, read(dir, f)]));
  assert.match(before[wf('deploy-admin-fn.yml')], /caller-workflow: deploy-admin-fn\.yml/);
  assert.match(before[wf('deploy-hosting-rollback.yml')], /deploy-workflow: deploy-hosting\.yml/);
  setNames(dir, Object.fromEntries(Object.entries(DEPLOY_FILE_KEYS).map(([f, k]) => [k, f])));
  assert.equal(runSync({ dir }).code, 0);
  for (const [f, text] of Object.entries(before)) assert.equal(read(dir, f), text, f);
  assert.equal(tree(dir).filter((f) => f.startsWith('.github/')).length, Object.keys(before).length);
  assert.deepEqual(ids(dir), []);
});

test('a file of the project under the set name is never overwritten; a name of another Teamwain workflow writes nothing', () => {
  const dir = project();
  writeFileSync(join(dir, wf('cloud.yml')), 'name: mine\n');
  setNames(dir, { deployFunctionsWorkflow: 'cloud.yml' });
  const r = runSync({ dir, lang: 'en' });
  assert.equal(r.code, 1);
  assert.ok(r.lines.some((l) => l.startsWith('conflict:') && l.includes(wf('cloud.yml'))));
  assert.equal(read(dir, wf('cloud.yml')), 'name: mine\n');
  setNames(dir, { deployFunctionsWorkflow: 'pr-tests.yml' });
  const clash = runSync({ dir });
  assert.equal(clash.code, 2);
  assert.match(clash.lines.join('\n'), /pr-tests\.yml: two files/);
});

test('the command doctor advises for a file of the project really replaces it, and only that file', () => {
  const dir = project();
  for (const f of ['cloud.yml', 'mine.yml']) writeFileSync(join(dir, wf(f)), 'name: mine\n');
  setNames(dir, { deployFunctionsWorkflow: 'cloud.yml', deployRulesWorkflow: 'mine.yml' });
  const advised = ids(dir).map((m) => /`teamwain (sync --adopt \S+cloud\.yml)`/.exec(m)?.[1]).find(Boolean);
  assert.ok(advised, 'doctor gives the command');
  const args = [...advised.split(' '), '--dir', dir];
  assert.equal(cli(...args, '--check').code, 1);
  assert.equal(read(dir, wf('cloud.yml')), 'name: mine\n', '--check writes nothing');
  assert.equal(cli(...args).code, 1, 'the other file is still in conflict');
  assert.match(read(dir, wf('cloud.yml')), /^\s*uses: .*\/teamwain-lib-deploy-functions\.yml@/m);
  assert.equal(read(dir, wf('mine.yml')), 'name: mine\n', 'a file nobody named stays');
  const entry = JSON.parse(read(dir, '.teamwain/manifest.json')).files[wf('cloud.yml')];
  assert.ok(entry && entry.wrote !== true, 'managed, but never marked as created by Teamwain');
  assert.ok(!ids(dir).some((m) => m.includes('--adopt') && m.includes('cloud.yml')), 'doctor is satisfied');
  assert.equal(cli('sync', '--adopt', wf('mine.yml'), '--dir', dir).code, 0);
  assert.match(runSync({ dir, lang: 'en', adopt: [wf('cloud.yml')] }).lines.at(-1), / 0 changed, 0 conflict/, 'a repeated command changes nothing');
  assert.equal(cli('sync', '--check', '--dir', dir).code, 0, 'settled');
});

test('--adopt refuses data of the project, files it keeps by design and files outside the plan', () => {
  const dir = project();
  setNames(dir, { deployFunctionsWorkflow: 'cloud.yml' });
  writeFileSync(join(dir, wf('own.yml')), 'name: mine\n');
  for (const f of [TRAIN, 'CLAUDE.md', '.github/dependabot.yml', wf('own.yml')]) {
    writeFileSync(join(dir, f), `${read(dir, f)}\n`);
    const before = read(dir, f);
    assert.equal(runSync({ dir, adopt: [f] }).code, 2, f);
    assert.equal(read(dir, f), before, f);
  }
  assert.ok(!existsSync(join(dir, wf('cloud.yml'))), 'a refused run writes nothing');
});

test('the probe and the workflows after a merge start the installed file', () => {
  const lists = { probeWorkflow: 'deploy-rules.yml', afterMergeWorkflows: ['deploy-functions.yml', 'docs.yml'] };
  assert.deepEqual(afterNames({ names: { ...ALL, ...lists } }).names, { probeWorkflow: 'cloud-rules.yml', afterMergeWorkflows: ['cloud-functions.yml', 'docs.yml'] });
  assert.deepEqual(afterNames({ names: lists }).names, lists, 'nothing renamed = nothing changes');
});

test('the window, the hosting and the rules dry run start the installed files', async () => {
  const { names } = trainNames({ names: ALL });
  const cfg = withInstalledNames({ deploy: { workflow: 'deploy-functions.yml', group: 'g' }, hosting: [{ id: 'web', workflow: 'deploy-hosting.yml' }, { id: 'own', workflow: 'own.yml' }] }, names);
  assert.deepEqual(groupWorkflows(cfg), ['cloud-functions.yml', 'cloud-hosting.yml', 'own.yml']);
  assert.equal(cfg.deploy.group, 'g');
  const started = [];
  const gh = { call: async () => ({ workflow_runs: [] }) };
  await adapter.runRulesDry({ gh, dispatch: async (_, file) => started.push(file), sha: 'a', ctx: { config: {}, names }, origin: 'window', dryRun: false, onMaster: true, rulesDrift: 'Pravidla v masteru ≠ živá: 3 řádků', driftError: false });
  assert.deepEqual(started, ['cloud-rules.yml']);
});

test('the protection by a tap and the control runner follow the name', () => {
  const list = ['/^deploy-.*\\.ya?ml$/'];
  const tapOf = (names, workflowTapFiles = list) => normalizeRiskB({ names, riskB: { workflowTapFiles } }).workflowTapFiles;
  assert.deepEqual(tapOf(undefined), list);
  const tapFiles = tapOf({ deployFunctionsWorkflow: 'Cloud.yml' });
  const eligible = (t) => workflowVetoEligible({ files: [{ filename: wf('Cloud.yml'), status: 'modified' }], patchByFile: { [wf('Cloud.yml')]: '@@ -1 +1 @@\n-# a\n+# b' }, tapFiles: t }).eligible;
  assert.equal(eligible(list), true, 'without the name the change would not need a tap');
  assert.equal(eligible(tapFiles), false);
  assert.deepEqual(tapOf({ deployFunctionsWorkflow: 'x.yml' }, ['captain.yml']), ['captain.yml'], 'not protected before = not protected now');
  assert.deepEqual(tapOf({ deployFunctionsWorkflow: '../x' }), [], 'unusable = every workflow is a tap');
  assert.deepEqual(renamedDeployRows(undefined), []);
  assert.deepEqual(renamedDeployRows({ names: { deployFunctionsWorkflow: 'cloud.yml', deployRulesWorkflow: 'deploy-r.yml' } }), ['cloud.yml:workflow_dispatch']);
});

test('the control runner of the project gets the name through sync', () => {
  const dir = project();
  const cfg = JSON.parse(read(dir, 'teamwain.config.json'));
  writeFileSync(join(dir, 'teamwain.config.json'), JSON.stringify({ ...cfg, servers: { ctlRunner: {} } }));
  setNames(dir, { deployFunctionsWorkflow: 'cloud.yml' });
  const r = runSync({ dir });
  assert.equal(r.code, 0, r.lines.join('\n'));
  assert.match(read(dir, 'deploy/server/ctl-runner/hook-job-started.sh'), /cloud\.yml:workflow_dispatch\) ;;/);
});

test('doctor: a missing file, a file of the project, the same workflow twice, a window that starts another file', () => {
  const dir = project();
  setNames(dir, { deployFunctionsWorkflow: 'cloud.yml' }, { deploy: { workflow: 'deploy-functions.yml' } });
  const missing = ids(dir);
  assert.equal(missing.length, 2);
  assert.match(missing[0], /error: names\.deployFunctionsWorkflow .*cloud\.yml.*teamwain sync`/);
  assert.doesNotMatch(missing[0], /--adopt/);
  assert.match(missing[1], /warn: deploy-functions\.yml/);
  writeFileSync(join(dir, wf('cloud.yml')), '# uses: x/teamwain-lib-deploy-functions.yml@v1\nname: mine\n');
  assert.match(ids(dir)[0], /error: .*--adopt \.github\/workflows\/cloud\.yml/);
  assert.equal(runSync({ dir }).code, 1);
  rmSync(join(dir, wf('cloud.yml')));
  assert.equal(runSync({ dir }).code, 0);
  assert.equal(ids(dir).length, 1, 'the old file is still there');
  rmSync(join(dir, wf('deploy-functions.yml')));
  assert.deepEqual(ids(dir), []);
  assert.match(checkDeployFirstRun(collectFacts(dir))[0].message, /cloud\.yml/, 'the other checks look at the installed file');
  setNames(dir, { deployFunctionsWorkflow: 'cloud.yml' }, { deploy: { workflow: 'other.yml' } });
  assert.match(ids(dir)[0], /warn: .*other\.yml/);
});

test('doctor: a name of a workflow the deploy adapter does not install is not checked', () => {
  const dir = project('none');
  setNames(dir, ALL);
  assert.deepEqual(ids(dir), []);
});

test('takeover remove deletes the renamed workflow, but not a file of the project under a set name', () => {
  const dir = project();
  writeFileSync(join(dir, wf('mine.yml')), 'name: mine\n');
  setNames(dir, { deployFunctionsWorkflow: 'cloud.yml', deployRulesWorkflow: 'mine.yml' });
  assert.equal(runSync({ dir }).code, 1);
  assert.ok(existsSync(join(dir, wf('cloud.yml'))));
  applyRemoval(dir);
  assert.ok(!existsSync(join(dir, wf('cloud.yml'))));
  assert.equal(read(dir, wf('mine.yml')), 'name: mine\n');
});

test('the train commands get the installed names from the data of the default branch, the adapter too', async () => {
  const dir = project();
  setNames(dir, ALL, { deploy: { workflow: 'deploy-functions.yml' }, hosting: [{ id: 'web', workflow: 'deploy-hosting.yml' }] });
  const ctx = await loadTrainContext({ root: dir, env: {}, readRef: async (f) => read(dir, f) });
  assert.deepEqual(groupWorkflows(ctx.cfg), ['cloud-functions.yml', 'cloud-hosting.yml']);
  assert.equal(ctx.mergeBlocked, null, 'the data on the disk still equal the default branch');
  assert.equal(adapterCtx(ctx, {}, { root: dir }).names.deployRulesWorkflow, 'cloud-rules.yml');
});

test('doctor: the checks of the approval environments and of the hosting see the renamed workflows', async () => {
  const dir = project();
  const cfg = JSON.parse(read(dir, 'teamwain.config.json'));
  setNames(dir, ALL);
  assert.equal(runSync({ dir }).code, 0);
  for (const f of Object.keys(DEPLOY_FILE_KEYS)) rmSync(join(dir, wf(f)), { force: true });
  const asked = [];
  const facts = collectFacts(dir);
  await onlineChecks(facts, { call: async (_, path) => { asked.push(path); throw new Error('HTTP 404'); } });
  assert.ok(asked.some((p) => p.endsWith(`/environments/${cfg.workflows.adminFnApprovalEnvironment}`)), 'online');
  for (const k of ['adminFnApprovalEnvironment', 'manualGateApprovalEnvironment', 'hostingApprovalEnvironment']) delete facts.config.workflows[k];
  assert.equal(checkApprovalEnvironments(facts).length, 2);
  delete facts.config.adapterOptions['deploy-firebase'].hostingTargets;
  assert.ok(checkHosting(facts).some((f) => f.id === 'hosting-approval'));
});
