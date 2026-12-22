// T2g4b3w (#123): `teamwain init --adapter-deploy firebase` installs the three workflows of the new functions (deploy-new-fn, newfn-request, newfn-tap) filled from the config; their placeholders are mandatory
// (pattern `hostingApprovalEnvironment`); nothing is installed without the `firebase` adapter; no `__X__` is left.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FIREBASE_WORKFLOWS, TRAIN_FILE_NAMES, fillWorkflow, workflowValues } from '../workflows.mjs';
import { DEFAULT_TRAIN_NAMES } from '#core/train/names.mjs';
import { cli, initIn, read, tmp, tree } from './helpers.mjs';

const NEW = ['deploy-new-fn.yml', 'newfn-request.yml', 'newfn-tap.yml'];
const wf = (f) => `.github/workflows/${f}`;

describe('init: the new-function workflows', () => {
  test('the `firebase` adapter installs the three workflows; no placeholder is left; the values come from the config (the starter has editable placeholder values)', () => {
    const dir = tmp();
    const r = initIn(dir, '--adapter-deploy', 'firebase');
    assert.equal(r.code, 0, r.lines.join('\n'));
    const files = tree(dir);
    // the tap is installed under the name the webhook dispatches (names.newFnTapWorkflow), the others under their template names
    for (const f of [DEFAULT_TRAIN_NAMES.newFnWorkflow, 'newfn-request.yml', DEFAULT_TRAIN_NAMES.newFnTapWorkflow]) {
      assert.ok(files.includes(wf(f)), f);
      assert.doesNotMatch(read(dir, wf(f)).replaceAll('${{', ''), /__[A-Z][A-Z0-9_]*__/, `${f}: __PLACEHOLDER__ left`);
    }
    const cfg = JSON.parse(read(dir, 'teamwain.config.json'));
    assert.ok(cfg.workflows.adminDeployerSa && cfg.workflows.readerSa && cfg.workflows.newFnApprovalEnvironment, 'the starter fills the new keys with values to edit');
    assert.ok(cfg.files.buildMigrated);
    const dep = read(dir, wf('deploy-new-fn.yml'));
    assert.ok(dep.includes(`approval-environment: '${cfg.workflows.newFnApprovalEnvironment}'`));
    assert.ok(dep.includes(`admin-deployer-sa: ${cfg.workflows.adminDeployerSa}`));
    assert.ok(dep.includes(`reader-sa: ${cfg.workflows.readerSa}`));
    assert.ok(dep.includes(`build-migrated-file: ${cfg.files.buildMigrated}`));
    assert.match(dep, /act-as-role: roles\/iam\.serviceAccountUser/, 'the role has a default');
    assert.match(r.lines.join('\n'), /PLACEHOLDER/);
  });
  test('the installed file names follow names.newFnWorkflow / names.newFnTapWorkflow of the release-train data (the WIF condition and the webhook expect them)', () => {
    assert.equal(TRAIN_FILE_NAMES['deploy-new-fn.yml'], 'newFnWorkflow');
    assert.equal(TRAIN_FILE_NAMES['newfn-tap.yml'], 'newFnTapWorkflow');
    assert.ok(NEW.every((f) => FIREBASE_WORKFLOWS.includes(f)));
    const dir = tmp();
    initIn(dir, '--adapter-deploy', 'firebase');
    const n = DEFAULT_TRAIN_NAMES;
    assert.match(n.newFnWorkflow, /^deploy-.*\.ya?ml$/, 'a name `deploy-*`: the WIF condition checks the workflow_ref of the caller');
    assert.ok(tree(dir).includes(wf(n.newFnWorkflow)));
    assert.ok(tree(dir).includes(wf(n.newFnTapWorkflow)));
    assert.ok(!tree(dir).includes(wf('newfn-tap.yml')), 'not under the template name');
    assert.ok(read(dir, wf(n.newFnWorkflow)).includes(`caller-workflow: ${n.newFnWorkflow}`));
  });
  test('without the `firebase` adapter none of the three is installed', () => {
    const dir = tmp();
    assert.equal(initIn(dir).code, 0);
    for (const f of NEW) assert.ok(!tree(dir).includes(wf(f)), f);
  });
  test('the new keys are mandatory with the `firebase` adapter: a missing one is ONE clear error naming the config key, nothing half-filled is returned', () => {
    const dir = tmp();
    initIn(dir, '--adapter-deploy', 'firebase');
    const cfg = JSON.parse(read(dir, 'teamwain.config.json'));
    const tpl = readFileSync(new URL('../../../templates/workflows/deploy-new-fn.yml', import.meta.url), 'utf8');
    const values = (c) => workflowValues(c, { ref: 'v0' });
    assert.doesNotThrow(() => fillWorkflow(tpl, values(cfg), 'deploy-new-fn.yml'));
    for (const [path, key, ph] of [['workflows', 'adminDeployerSa', '__ADMIN_DEPLOYER_SA__'], ['workflows', 'readerSa', '__READER_SA__'], ['workflows', 'newFnApprovalEnvironment', '__NEWFN_APPROVAL_ENVIRONMENT__'], ['files', 'buildMigrated', '__BUILD_MIGRATED_FILE__']]) {
      const c = structuredClone(cfg);
      delete c[path][key];
      assert.throws(() => fillWorkflow(tpl, values(c), 'deploy-new-fn.yml'), (e) => e.message.includes(`no value for ${ph}`) && e.message.includes(`config: ${path}.${key}`), `${path}.${key}`);
    }
    const c = structuredClone(cfg);
    c.workflows.actAsRole = 'roles/custom.role';
    assert.equal(values(c).__ACT_AS_ROLE__, 'roles/custom.role');
    c.workflows.newFnApprovalEnvironment = 'a\nb';
    assert.throws(() => fillWorkflow(tpl, values(c), 'deploy-new-fn.yml'), /line break/);
  });
  test('sync keeps the project data: a re-run of init does not overwrite an edited caller', () => {
    const dir = tmp();
    initIn(dir, '--adapter-deploy', 'firebase');
    writeFileSync(join(dir, wf('deploy-new-fn.yml')), `${read(dir, wf('deploy-new-fn.yml'))}# mine\n`);
    initIn(dir, '--adapter-deploy', 'firebase');
    assert.match(read(dir, wf('deploy-new-fn.yml')), /# mine\n$/);
    assert.equal(typeof cli, 'function');
  });
});
