import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { checkDeployFirstRun, checkDeployIdentity, checkHosting } from '../checks-deploy.mjs';
import { checkDrift, checkPlaceholders, checkReadable, checkSecretNames, configuredSecrets } from '../checks-config.mjs';
import { baseFacts, errorIds, firebaseFacts, ids } from './helpers.mjs';

const real = (c) => ({
  ...c, adapterOptions: { 'deploy-firebase': { projectId: 'acme-prod', region: 'us-east1' } },
  workflows: { ...c.workflows, wifProvider: 'projects/123456789012/locations/global/workloadIdentityPools/ci/providers/gh', deployerSa: 'deployer@acme-prod.iam.gserviceaccount.com', hostingApprovalEnvironment: 'hosting-rollback', hostingInstallCommand: 'npm ci', hostingBuildCommand: 'npm run build', smokeSite: 'web' },
});
const hostingFiles = { 'deploy-hosting.yml': 'jobs: {}\n', 'deploy-hosting-rollback.yml': 'jobs: {}\n' };

describe('deploy identity (WIF)', () => {
  test('real values pass; the init placeholders and missing values are errors', () => {
    assert.deepEqual(checkDeployIdentity(firebaseFacts({}, real)), []);
    assert.deepEqual(errorIds(checkDeployIdentity(firebaseFacts({}, (c) => ({ ...c, adapterOptions: { 'deploy-firebase': { projectId: 'my-firebase-project' } }, workflows: { ...c.workflows, wifProvider: 'projects/000000000000/locations/global/workloadIdentityPools/POOL/providers/PROVIDER' } })))), ['deploy-wif', 'deploy-wif', 'deploy-wif']);
  });
  test('a project without the deploy adapter has nothing to check', () => assert.deepEqual(checkDeployIdentity(baseFacts()), []));
});

describe('first run of deploy-functions', () => {
  const dispatch = (dflt) => `on:\n  workflow_dispatch:\n    inputs:\n      codebase:\n        type: string\n        default: all\n      dry_run:\n        description: 'x'\n        type: boolean\n        default: ${dflt}\n`;
  test('the default dry_run=true → a reminder; any other default is an error', () => {
    assert.deepEqual(ids(checkDeployFirstRun(firebaseFacts({ workflows: { 'deploy-functions.yml': dispatch('true') } }))), ['warn:deploy-first-run']);
    assert.deepEqual(ids(checkDeployFirstRun(firebaseFacts({ workflows: { 'deploy-functions.yml': dispatch('false') } }))), ['error:deploy-first-run']);
    assert.deepEqual(checkDeployFirstRun(firebaseFacts()), []);
  });
});

describe('hosting values (#120)', () => {
  test('all four values set and smokeSite known → nothing', () => {
    const f = firebaseFacts({ workflows: hostingFiles, releaseTrain: { hosting: [{ id: 'web', paths: ['site/'], workflow: 'deploy-hosting.yml', runName: 'Hosting web' }] } }, real);
    assert.deepEqual(checkHosting(f), []);
  });
  test('unset values are warnings, one per value', () => {
    const f = firebaseFacts({ workflows: hostingFiles });
    const out = checkHosting(f);
    assert.equal(out.length, 4);
    assert.ok(out.every((x) => x.level === 'warn'));
    assert.match(out.map((x) => x.message).join('\n'), /hostingInstallCommand[\s\S]*hostingBuildCommand[\s\S]*smokeSite[\s\S]*hostingApprovalEnvironment/);
  });
  test('a smokeSite that is not a hosting id is an error', () => {
    const f = firebaseFacts({ workflows: hostingFiles, releaseTrain: { hosting: [{ id: 'docs', paths: ['docs/'], workflow: 'deploy-hosting.yml', runName: 'x' }] } }, real);
    assert.deepEqual(errorIds(checkHosting(f)), ['hosting-values']);
  });
  test('no hosting workflow and no targets → nothing', () => assert.deepEqual(checkHosting(firebaseFacts()), []));
});

describe('config, secret names, placeholders, drift', () => {
  test('unreadable parts are errors', () => {
    assert.deepEqual(errorIds(checkReadable({ errors: { config: 'bad', manifest: 'bad' } })), ['config', 'config']);
    assert.deepEqual(checkReadable({ errors: {} }), []);
  });
  test('names: valid and distinct pass; a value-like or empty name and a duplicate are errors; the value is not printed', () => {
    assert.deepEqual(errorIds(checkSecretNames(baseFacts({ releaseTrain: {} }))), []);
    const bad = baseFacts({}, (c) => ({ ...c, workflows: { ...c.workflows, eventHmacSecret: 'ghp_abcdefghijklmnop-with-dash', notifyChatIdSecret: '' } }));
    const out = checkSecretNames(bad);
    assert.deepEqual(errorIds(out), ['secret-names', 'secret-names']);
    assert.ok(!JSON.stringify(out).includes('ghp_abcdefghijklmnop'));
    assert.deepEqual(errorIds(checkSecretNames(baseFacts({}, (c) => ({ ...c, workflows: { ...c.workflows, eventHmacSecret: 'SAME', notifyBotTokenSecret: 'SAME' } })))), ['secret-names']);
  });
  test('the workflows token and the approval key come from the train names', () => {
    const k = configuredSecrets(baseFacts({ releaseTrain: { names: { secret: 'WF_TOKEN', hmacSecret: 'WF_HMAC' } } }));
    assert.equal(k['names.secret'], 'WF_TOKEN');
    assert.equal(k['names.hmacSecret'], 'WF_HMAC');
  });
  test('a secret used by an installed workflow that no config key names is a warning', () => {
    const f = baseFacts({ releaseTrain: {}, workflows: { 'x.yml': 'jobs:\n  a:\n    env:\n      K: ${{ secrets.SURPRISE }}\n      # ${{ secrets.COMMENTED }}\n' } });
    assert.deepEqual(ids(checkSecretNames(f)), ['warn:secret-names']);
    assert.match(checkSecretNames(f)[0].message, /SURPRISE/);
    assert.ok(!checkSecretNames(f)[0].message.includes('COMMENTED'));
  });
  test('placeholders: an unfilled __NAME__ in code is an error, in a comment it is not', () => {
    assert.deepEqual(errorIds(checkPlaceholders({ workflows: { 'a.yml': 'x: __WIF_PROVIDER__\n' } })), ['placeholders']);
    assert.deepEqual(checkPlaceholders({ workflows: { 'a.yml': '# __WIF_PROVIDER__\nx: 1\n' } }), []);
  });
  test('drift: clean sync → nothing; drift or conflict → one warning; render problem → error', () => {
    assert.deepEqual(checkDrift({ sync: { code: 0, lines: ['sync --check: 3 files, 0 to change, 0 conflict(s)'] }, errors: {} }), []);
    const w = checkDrift({ sync: { code: 1, lines: ['would update: .claude/rules/a.md', 'conflict: x.md was changed in the project', 'sync --check: 2 files'] }, errors: {} });
    assert.deepEqual(ids(w), ['warn:templates-drift']);
    assert.match(w[0].message, /2 file/);
    assert.deepEqual(ids(checkDrift({ sync: { code: 2, lines: ['no value for __X__'] }, errors: {} })), ['error:templates-drift']);
    assert.deepEqual(ids(checkDrift({ sync: null, errors: { sync: 'boom' } })), ['error:templates-drift']);
  });
});

describe('T4f: approval environment keys', async () => {
  const { checkApprovalEnvironments } = await import('../checks-deploy.mjs');
  const { firebaseFacts: fb } = await import('./helpers.mjs');
  test('an installed caller without its environment key is a warning; with the key, or not installed, nothing', () => {
    assert.deepEqual(checkApprovalEnvironments(fb({ workflows: { 'deploy-admin-fn.yml': 'x' } })).map((f) => f.id), ['approval-environment']);
    assert.deepEqual(checkApprovalEnvironments(fb({ workflows: { 'deploy-admin-fn.yml': 'x' } }, (c) => ({ ...c, workflows: { ...c.workflows, adminFnApprovalEnvironment: 'admin-deploy' } }))), []);
    assert.deepEqual(checkApprovalEnvironments(fb({ workflows: {} })), []);
  });
});
