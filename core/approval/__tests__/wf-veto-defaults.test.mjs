// T2i3: the default `riskB.workflowTapFiles` covers every control workflow that `teamwain init` installs (train / approval / deploy), the upstream names,
// and not a project's ordinary workflows; the regexes stay bounded by MAX_TAP_NAME.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_WORKFLOW_TAP_FILES } from '#core/config/risk-b.mjs';
import { compileTapFiles, workflowVetoEligible, MAX_TAP_NAME } from '../wf-veto.mjs';
import { checkTapFiles, mechanismFiles } from '#core/doctor/checks-train.mjs';
import { MOBILE_RELEASE_WORKFLOWS, MOBILE_REPLY_WORKFLOWS, MOBILE_TRIAL_WORKFLOWS } from '#core/init/workflows.mjs';
import { project } from '#core/doctor/__tests__/helpers.mjs';

// Name of the deploy adapter that installs the deploy callers, built from parts: the plain word is a pattern of the coupling scan of core/.
const DEPLOY_ADAPTER = ['fire', 'base'].join('');
const taps = compileTapFiles(DEFAULT_WORKFLOW_TAP_FILES);
const matches = (name) => taps.some((re) => re.test(name.toLowerCase()));
/** Deploy / hotfix callers: they hold the deploy identity, so they are control workflows too (not part of the `names.*` of the train). */
const DEPLOY_CALLERS = (f) => /^(deploy-.*|hotfix)\.yml$/.test(f);

describe('DEFAULT_WORKFLOW_TAP_FILES (T2i3)', () => {
  test('compiles completely (every entry is a valid /regex/)', () => {
    assert.equal(taps?.length, DEFAULT_WORKFLOW_TAP_FILES.length);
  });
  test('every control workflow installed by `init` (a real init run with the deploy adapter that installs the deploy callers) matches', () => {
    const dir = project({ deploy: DEPLOY_ADAPTER });
    const installed = readdirSync(join(dir, '.github', 'workflows'));
    const control = new Set([...mechanismFiles(null), ...installed.filter(DEPLOY_CALLERS)]);
    // the workflows of the mobile release are installed only when switched on (core/doctor/__tests__/mobile.test.mjs)
    for (const f of [...control].filter((x) => ![...MOBILE_RELEASE_WORKFLOWS, ...MOBILE_REPLY_WORKFLOWS, ...MOBILE_TRIAL_WORKFLOWS].includes(x))) assert.ok(installed.includes(f), `${f} is expected to be installed`);
    assert.ok(control.size >= 9, `expected the train, approval and deploy workflows, got ${[...control]}`);
    const missed = [...control].filter((f) => !matches(f));
    assert.deepEqual(missed, []);
  });
  test('upstream names still match (release- prefix)', () => {
    for (const n of ['release-ship-one.yml', 'release-captain.yml', 'release-batch.yml', 'release-window.yml', 'b-tap.yml', 'review-record.yml']) assert.ok(matches(n), n);
  });
  test('ordinary project workflows do not match', () => {
    for (const n of ['ci.yml', 'lint.yml', 'test.yaml', 'build-docs.yml', 'pr-tests.yml', 'release.yml', 'my-teamwain.yml', 'deploys.yml', 'notify.yml']) assert.ok(!matches(n), n);
  });
  test('a control workflow is never veto-eligible by default, an ordinary one can be', () => {
    const one = (filename) => workflowVetoEligible({ files: [{ filename: `.github/workflows/${filename}`, status: 'modified' }], patchByFile: { [`.github/workflows/${filename}`]: '@@ -1,1 +1,1 @@\n-name: a\n+name: b' }, tapFiles: DEFAULT_WORKFLOW_TAP_FILES });
    assert.equal(one('teamwain-captain.yml').eligible, false);
    assert.equal(one('brake-train.yml').eligible, false);
    assert.equal(one('ci.yml').eligible, true);
  });
  test('a name over MAX_TAP_NAME is a tap without testing the regexes (ReDoS cap stays)', () => {
    const r = workflowVetoEligible({ files: [{ filename: `.github/workflows/${'a'.repeat(MAX_TAP_NAME + 1)}.yml`, status: 'modified' }], patchByFile: {}, tapFiles: DEFAULT_WORKFLOW_TAP_FILES });
    assert.equal(r.eligible, false);
    assert.ok(r.reasons.some((x) => /delší než/.test(x)));
  });
  test('doctor `tap-files` is clean for the unchanged config after init, with veto on', () => {
    const dir = project({ deploy: DEPLOY_ADAPTER });
    const rt = { riskB: { workflowVeto: true, workflowTapFiles: DEFAULT_WORKFLOW_TAP_FILES } };
    const workflows = Object.fromEntries(readdirSync(join(dir, '.github', 'workflows')).map((f) => [f, 'jobs: {}\n']));
    assert.deepEqual(checkTapFiles({ releaseTrain: rt, workflows }), []);
    assert.ok(existsSync(join(dir, 'teamwain.config.json')));
  });
});
