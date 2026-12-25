import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { checkAfterMerge, checkEndpoints, checkPins, checkPreinstall, checkSelfCheck, checkTapFiles, checkTeamwainPlacement, mechanismFiles } from '../checks-train.mjs';
import { DEFAULT_WORKFLOW_TAP_FILES } from '#core/config/risk-b.mjs';
import { defaultRef } from '#core/init/init.mjs';
import { baseFacts, errorIds, firebaseFacts, ids } from './helpers.mjs';

const train = (over = {}) => ({ riskB: { workflowVeto: true, workflowTapFiles: [...DEFAULT_WORKFLOW_TAP_FILES, '/^(teamwain-.*|brake-train)\\.ya?ml$/'] }, ...over });
const wf = (...names) => Object.fromEntries(names.map((n) => [n, 'jobs: {}\n']));

describe('workflowTapFiles', () => {
  test('the default list covers the default names of the mechanism', () => {
    const files = mechanismFiles(null);
    assert.ok(files.includes('teamwain-captain.yml') && files.includes('review-record.yml'));
    assert.deepEqual(checkTapFiles(baseFacts({ releaseTrain: train(), workflows: wf(...files) })), []);
  });
  test('an installed mechanism workflow that no entry matches is an error', () => {
    const f = baseFacts({ releaseTrain: train({ riskB: { workflowVeto: true, workflowTapFiles: ['/^nothing$/'] } }), workflows: wf('teamwain-captain.yml', 'unrelated.yml') });
    assert.deepEqual(ids(checkTapFiles(f)), ['error:tap-files']);
    assert.match(checkTapFiles(f)[0].message, /teamwain-captain\.yml/);
  });
  test('a missing or invalid list is a warning (every workflow is a tap)', () => {
    assert.deepEqual(ids(checkTapFiles(baseFacts({ releaseTrain: { riskB: { workflowVeto: true } } }))), ['warn:tap-files']);
    assert.deepEqual(ids(checkTapFiles(baseFacts({ releaseTrain: { riskB: { workflowVeto: true, workflowTapFiles: ['/(/'] } } }))), ['warn:tap-files']);
  });
  test('no release-train data, or the veto path of workflow PRs off → nothing to say here', () => {
    assert.deepEqual(checkTapFiles(baseFacts()), []);
    assert.deepEqual(checkTapFiles(baseFacts({ releaseTrain: { riskB: { workflowTapFiles: ['/^nothing$/'] }, names: {} }, workflows: wf('teamwain-captain.yml') })), []);
  });
  test('the default list covers the default `teamwain-*` file names and brake-train.yml (T2i3; before it was a finding)', () => {
    const f = baseFacts({ releaseTrain: { riskB: { workflowVeto: true, workflowTapFiles: DEFAULT_WORKFLOW_TAP_FILES } }, workflows: wf(...mechanismFiles(null)) });
    assert.deepEqual(checkTapFiles(f), []);
  });
  test('names of the project are respected', () => {
    const rt = train({ names: { captainWorkflow: 'my-train.yml' } });
    assert.ok(mechanismFiles(rt).includes('my-train.yml'));
    assert.deepEqual(errorIds(checkTapFiles(baseFacts({ releaseTrain: rt, workflows: wf('my-train.yml') }))), ['tap-files']);
  });
});

describe('afterMergeWorkflows', () => {
  test('the default list and a project list of other workflows pass', () => {
    assert.deepEqual(checkAfterMerge(baseFacts({ releaseTrain: {} })), []);
    assert.deepEqual(checkAfterMerge(baseFacts({ releaseTrain: { names: { afterMergeWorkflows: ['teamwain-master-health.yml', 'docs.yml'] } } })), []);
  });
  test('a workflow of the train itself is an error, an invalid list is an error', () => {
    assert.deepEqual(errorIds(checkAfterMerge(baseFacts({ releaseTrain: { names: { afterMergeWorkflows: ['teamwain-window.yml'] } } }))), ['after-merge']);
    assert.deepEqual(errorIds(checkAfterMerge(baseFacts({ releaseTrain: { names: { afterMergeWorkflows: ['../x'] } } }))), ['after-merge']);
    assert.deepEqual(errorIds(checkAfterMerge(baseFacts({ releaseTrain: { names: { captainWorkflow: 'c.yml', afterMergeWorkflows: ['c.yml'] } } }))), ['after-merge']);
  });
});

describe('placement and pins of the teamwain package', () => {
  test('outside the project root is fine; inside, relative or unset is not', () => {
    assert.deepEqual(checkTeamwainPlacement(baseFacts()), []);
    assert.deepEqual(errorIds(checkTeamwainPlacement(baseFacts({ teamwainDir: '/work/project/tools/teamwain', insideRoot: true }))), ['teamwain-outside-root']);
    assert.deepEqual(ids(checkTeamwainPlacement(baseFacts({ teamwainDir: null }))), ['warn:teamwain-outside-root']);
  });
  const pinned = (ref) => ({ 'c.yml': `jobs:\n  a:\n    uses: acme/teamwain/.github/workflows/teamwain-lib-captain.yml@${ref}\n` });
  test('a SHA or a full tag passes; a moving major tag warns; a branch is an error', () => {
    assert.deepEqual(checkPins(baseFacts({ workflows: pinned('a'.repeat(40)), manifest: null })), []);
    assert.deepEqual(checkPins(baseFacts({ workflows: pinned('v0.1.0') })), []);
    const moving = checkPins(baseFacts({ workflows: pinned('v0'), manifest: null }));
    assert.deepEqual(ids(moving), ['warn:teamwain-pin']);
    assert.ok(moving[0].message.includes(`@v0 of acme/teamwain to @${defaultRef()}, and only then run \`teamwain migrate --apply\``), moving[0].message); // T88a: which version, where, in which order
    assert.deepEqual(ids(checkPins(baseFacts({ workflows: pinned('main'), manifest: null }))), ['error:teamwain-pin']);
  });
  test('the manifest ref that differs from the installed pin is a warning', () => {
    assert.deepEqual(ids(checkPins(baseFacts({ workflows: pinned('v0.2.0') }))), ['warn:teamwain-pin']);
  });
});

describe('data files', () => {
  test('applicable:false is an error only for a project with a deploy adapter', () => {
    assert.deepEqual(errorIds(checkEndpoints(firebaseFacts({ publicEndpoints: { applicable: false } }))), ['endpoints-applicable']);
    assert.deepEqual(checkEndpoints(baseFacts({ publicEndpoints: { applicable: false } })), []);
    assert.deepEqual(checkEndpoints(firebaseFacts({ publicEndpoints: { applicable: true } })), []);
  });
  const withSelfCheck = (over) => baseFacts(over, (c) => ({ ...c, files: { ...c.files, selfCheck: 'deploy/self-check.json' } }));
  test('hardcoded-paths: a self-check without literalPaths.roots warns, with roots passes, unreadable is an error', () => {
    assert.deepEqual(ids(checkSelfCheck(withSelfCheck({ selfCheck: {} }))), ['warn:hardcoded-paths']);
    assert.deepEqual(checkSelfCheck(withSelfCheck({ selfCheck: { literalPaths: { roots: ['src'], extensions: ['mjs'] } } })), []);
    assert.deepEqual(ids(checkSelfCheck(withSelfCheck({ errors: { selfCheck: 'not JSON' } }))), ['error:hardcoded-paths']);
    assert.deepEqual(checkSelfCheck(baseFacts()), []);
  });
  const hostedCfg = (c) => ({ ...c, files: { ...c.files, semgrep: 'deploy/semgrep.json' }, runners: { ...c.runners, gate: ['self-hosted'] } });
  test('preinstallDir: only a self-hosted gate with semgrep data needs it', () => {
    assert.deepEqual(ids(checkPreinstall(baseFacts({ semgrep: {} }, hostedCfg))), ['warn:preinstall-dir']);
    assert.deepEqual(checkPreinstall(baseFacts({ semgrep: { preinstallDir: '/srv/tools' } }, hostedCfg)), []);
    assert.deepEqual(checkPreinstall(baseFacts({ semgrep: {} }, (c) => ({ ...c, files: { ...c.files, semgrep: 'deploy/semgrep.json' } }))), []);
  });
});
