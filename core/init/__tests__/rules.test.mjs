// T2g4b4 (#106): `teamwain init --adapter-deploy firebase` installs the two rules workflows (deploy-rules, rules-tests) filled from the config; their placeholders are mandatory (pattern `newFnApprovalEnvironment`);
// nothing is installed without the `firebase` adapter; no `__X__` is left; the rules paths come from `rulesFiles` merged with the defaults.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FIREBASE_WORKFLOWS, RULES_FILE_DEFAULTS, fillWorkflow, workflowValues } from '../workflows.mjs';
import { DEFAULT_RULES_FILES } from '#adapters/deploy-firebase/lib/rules-autodry.mjs';
import { initIn, read, tmp, tree } from './helpers.mjs';

const RULES = ['deploy-rules.yml', 'rules-tests.yml'];
const wf = (f) => `.github/workflows/${f}`;
const template = (f) => readFileSync(new URL(`../../../templates/workflows/${f}`, import.meta.url), 'utf8');

describe('init: the rules workflows', () => {
  test('the defaults of the rules files are the ones of the adapter (core never imports an adapter, so a test pins the equality)', () => {
    assert.deepEqual([RULES_FILE_DEFAULTS.rules, RULES_FILE_DEFAULTS.indexes, RULES_FILE_DEFAULTS.storage], DEFAULT_RULES_FILES);
  });
  test('the `firebase` adapter installs both workflows; no placeholder is left; the values come from the config (the starter has editable placeholder values)', () => {
    const dir = tmp();
    const r = initIn(dir, '--adapter-deploy', 'firebase');
    assert.equal(r.code, 0, r.lines.join('\n'));
    for (const f of RULES) {
      assert.ok(tree(dir).includes(wf(f)), f);
      assert.doesNotMatch(read(dir, wf(f)).replaceAll('${{', ''), /__[A-Z][A-Z0-9_]*__/, `${f}: __PLACEHOLDER__ left`);
    }
    const cfg = JSON.parse(read(dir, 'teamwain.config.json'));
    assert.ok(cfg.workflows.rulesApprovalEnvironment && cfg.workflows.rulesDeployerSa && cfg.commands.rulesTest && cfg.files.rulesTestDir, 'the starter fills the new keys with values to edit');
    const dep = read(dir, wf('deploy-rules.yml'));
    assert.ok(dep.includes(`approval-environment: '${cfg.workflows.rulesApprovalEnvironment}'`));
    assert.ok(dep.includes(`rules-deployer-sa: ${cfg.workflows.rulesDeployerSa}`));
    assert.ok(dep.includes(`reader-sa: ${cfg.workflows.readerSa}`));
    assert.ok(dep.includes(`rules-test-command: '${cfg.commands.rulesTest}'`));
    const tests = read(dir, wf('rules-tests.yml'));
    assert.ok(tests.includes("- 'firestore.rules'") && tests.includes("- 'storage.rules'") && tests.includes(`- '${cfg.files.rulesTestDir}/**'`));
    assert.match(r.lines.join('\n'), /rulesApprovalEnvironment/);
  });
  test('both are on the list of the `firebase` workflows; without the adapter none is installed', () => {
    assert.ok(RULES.every((f) => FIREBASE_WORKFLOWS.includes(f)));
    const dir = tmp();
    assert.equal(initIn(dir).code, 0);
    for (const f of RULES) assert.ok(!tree(dir).includes(wf(f)), f);
  });
  test('rulesFiles of the adapter options move the path filters (merged with the defaults: a partial map narrows nothing)', () => {
    const dir = tmp();
    initIn(dir, '--adapter-deploy', 'firebase');
    const cfg = JSON.parse(read(dir, 'teamwain.config.json'));
    cfg.adapterOptions['deploy-firebase'].rulesFiles = { rules: 'db/firestore.rules' };
    const out = fillWorkflow(template('rules-tests.yml'), workflowValues(cfg, { ref: 'v0' }), 'rules-tests.yml');
    assert.ok(out.includes("- 'db/firestore.rules'") && out.includes("- 'storage.rules'") && !out.includes("- 'firestore.rules'"));
  });
  test('the new keys are mandatory with the `firebase` adapter: a missing one is ONE clear error naming the config key', () => {
    const dir = tmp();
    initIn(dir, '--adapter-deploy', 'firebase');
    const cfg = JSON.parse(read(dir, 'teamwain.config.json'));
    const values = (c) => workflowValues(c, { ref: 'v0' });
    for (const f of RULES) assert.doesNotThrow(() => fillWorkflow(template(f), values(cfg), f));
    for (const [file, path, key, ph] of [['deploy-rules.yml', 'workflows', 'rulesApprovalEnvironment', '__RULES_APPROVAL_ENVIRONMENT__'], ['deploy-rules.yml', 'workflows', 'rulesDeployerSa', '__RULES_DEPLOYER_SA__'],
      ['deploy-rules.yml', 'commands', 'rulesTest', '__RULES_TEST_COMMAND__'], ['rules-tests.yml', 'files', 'rulesTestDir', '__RULES_TEST_DIR__']]) {
      const c = structuredClone(cfg);
      delete c[path][key];
      assert.throws(() => fillWorkflow(template(file), values(c), file), (e) => e.message.includes(`no value for ${ph}`) && e.message.includes(`config: ${path}.${key}`), `${path}.${key}`);
    }
    const c = structuredClone(cfg);
    c.workflows.rulesApprovalEnvironment = 'a\nb';
    assert.throws(() => fillWorkflow(template('deploy-rules.yml'), values(c), 'deploy-rules.yml'), /line break/);
  });
});
