// T24d (#568): the jobs that read UPDATE_TOKEN / UNDO_TOKEN can run in an ENVIRONMENT (docs/workflows.md: a token that changes workflows is never a repository secret),
// the old behaviour (no environment, a repository secret) stays; the registry of this repository lists every secret its workflows read.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { parseRotationData } from '../../../core/security/secret-rotation.mjs';
import { uncoveredSecrets } from '../../../core/doctor/checks-secrets.mjs';
import { TEMPLATE_DIR, WF_DIR, read } from './wf-helpers.mjs';

const ROOT = join(import.meta.dirname, '..', '..', '..');

describe('environment of the token jobs', () => {
  for (const [file, input, job] of [['teamwain-lib-update.yml', 'update-environment', 'update'], ['teamwain-lib-undo.yml', 'undo-environment', 'undo']]) {
    test(`${file}: optional input ${input} (default empty), the job uses it as its environment and falls back to none`, () => {
      const doc = parse(read(join(WF_DIR, file)));
      const i = doc.on.workflow_call.inputs[input];
      assert.equal(i.required, false);
      assert.equal(i.default, '');
      assert.equal(doc.jobs[job].environment, `\${{ inputs.${input} != '' && inputs.${input} || null }}`);
    });
  }
  test('the job `prepare` of the captain (DOCS_VERIFY_TOKEN) stays environment-free: captain-parity pins it, so no variable-driven environment is added there (#568)', () => {
    assert.equal(parse(read(join(WF_DIR, 'teamwain-ship-one.yml'))).jobs.prepare.environment, undefined);
  });
  test('the callers pass the environment from a repository VARIABLE (empty when unset): nothing changes for a project that does not opt in', () => {
    assert.equal(parse(read(join(TEMPLATE_DIR, 'update.yml'))).jobs.update.with['update-environment'], '${{ vars.TEAMWAIN_UPDATE_ENVIRONMENT }}');
    assert.equal(parse(read(join(TEMPLATE_DIR, 'undo.yml'))).jobs.undo.with['undo-environment'], '${{ vars.TEAMWAIN_UNDO_ENVIRONMENT }}');
  });
});

describe('the rotation registry of this repository', () => {
  const registry = JSON.parse(readFileSync(join(ROOT, 'teamwain.secret-rotation.json'), 'utf8'));
  test('is valid and covers every secret that the workflows and templates read', () => {
    assert.deepEqual(parseRotationData(registry).errors, []);
    const files = {};
    for (const dir of [WF_DIR, TEMPLATE_DIR]) for (const f of readdirSync(dir).filter((x) => x.endsWith('.yml'))) files[`${dir}/${f}`] = read(join(dir, f));
    assert.deepEqual(uncoveredSecrets(files, registry), []);
  });
  test('every write secret rotates at most every 90 days', () => {
    for (const s of registry.secrets.filter((x) => x.access === 'write')) assert.ok(s.maxAgeDays <= 90, s.name);
  });
});
