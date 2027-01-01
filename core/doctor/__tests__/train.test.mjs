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
  test('T262 (#1593): the version of the project is the lower of the pins and the manifest: new pins alone = an unfinished update, with a way that needs no terminal', () => {
    const at = (ref, ...refs) => checkPins(baseFacts({ workflows: Object.fromEntries(refs.map((r, i) => [`c${i}.yml`, pinned(r)['c.yml']])), manifest: { schemaVersion: 1, ref, files: {} } }));
    const rest = at('v0.8.0', 'v0.9.0');
    assert.deepEqual(ids(rest), ['warn:teamwain-pin']);
    assert.match(rest[0].message, /update to v0\.9\.0 is not finished[\s\S]*from v0\.8\.0[\s\S]*Run workflow/);
    assert.match(at('v0.9.0', 'v0.8.0')[0].message, /says ref v0\.9\.0/, 'the pins are the older half');
    assert.match(at('v0.9.0', 'v0.9.0', 'v0.8.0')[0].message, /says ref v0\.9\.0/, 'one older pin is enough');
    assert.deepEqual(at('v0.9.0', 'v0.9.0'), []);
  });
  test('T268 (#1611): what `sync` moves gets the advice to run it; what it does not is named instead', () => {
    const uses = (ref, q = '') => `jobs:\n  a:\n    uses: ${q}teamwain/teamwain/actions/setup-ci@${ref}${q}\n`;
    const at = (workflows, sync = null) => checkPins(baseFacts({ workflows, sync, manifest: { schemaVersion: 1, ref: 'v0.9.0', files: {} } })).map((f) => f.message);
    const RUN = /run `teamwain sync`/, HAND = /`teamwain sync` does not move it there, change it to v0\.9\.0 by hand/;
    const [ordinary, ...more] = at({ 'new.yml': uses('v0.9.0'), 'old.yml': uses('v0.7.2') });
    assert.match(ordinary, RUN); assert.deepEqual(more, []);
    const only = (messages, ...files) => { assert.equal(messages.length, 1, messages.join('\n')); assert.match(messages[0], HAND); assert.doesNotMatch(messages[0], RUN); for (const f of files) assert.ok(messages[0].includes(f), messages[0]); };
    only(at({ 'new.yml': uses('v0.9.0'), 'old.yml': uses('v0.7.2', '"') }), 'old.yml (v0.7.2)');
    only(at({ 'new.yml': uses('v0.9.0'), 'mine.yml': uses('v0.7.2') }, { code: 1, lines: [], pinsStay: ['.github/workflows/mine.yml'] }), 'mine.yml (v0.7.2)');
    only(at({ 'sha.yml': uses('a'.repeat(40)) }), 'sha.yml');
    const noted = (sha, note, q = '') => uses(sha.repeat(40), q).replace(/\n$/, ` # ${note}\n`);
    assert.deepEqual(at({ 'sha.yml': noted('a', 'v0.9.0'), 'quoted.yml': noted('b', 'v0.9.0', '"') }), [], 'the note says it is the version of the manifest');
    only(at({ 'sha.yml': noted('a', 'v0.8.0') }), 'sha.yml');
    only(at({ 'sha.yml': noted('a', 'v0.9.01') }), 'sha.yml');
    const [mixed] = at({ 'good.yml': noted('a', 'v0.9.0'), 'bare.yml': uses('b'.repeat(40)) });
    assert.ok(mixed.includes('bare.yml') && !mixed.includes('good.yml'), mixed);
    const both = at({ 'old.yml': uses('v0.7.2'), 'quoted.yml': uses('v0.7.2', "'") });
    assert.equal(both.length, 2); assert.match(both[0], RUN); assert.match(both[1], HAND); assert.ok(!both[1].includes('old.yml'));
    assert.deepEqual(at({ 'new.yml': uses('v0.9.0'), 'foreign.yml': 'jobs:\n  a:\n    steps:\n      - uses: acme/tools/actions/lint@v0.1.0\n' }), [], 'an action of somebody else');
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
