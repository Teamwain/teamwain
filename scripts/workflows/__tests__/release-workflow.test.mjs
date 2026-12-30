// T11r (#1190): the workflow "Vydat verzi": off by default, by hand only, the write waits in the environment `release`, no input in a shell. Development repo only (publish-exclude.txt).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { SKIP_IN_SNAPSHOT } from '../../release/__tests__/dev-repo.mjs';
import { ENVIRONMENT } from '../../release/from-workflow.mjs';
import { RELEASE_CHECKS } from '../../release/tag.mjs';
import { WF_DIR } from './wf-helpers.mjs';

const GUARD = "${{ vars.RELEASE_WORKFLOW == 'on' && github.ref == 'refs/heads/main' }}";
const PINNED = /^actions\/[a-z-]+@[0-9a-f]{40}$/;

/** Everything that would let a write through (empty = fine). */
export function problems(text) {
  const doc = parse(text);
  const out = [];
  const same = (a, b, what) => { if (JSON.stringify(a) !== JSON.stringify(b)) out.push(what); };
  const { prepare, publish } = doc.jobs;
  same(Object.keys(doc.on), ['workflow_dispatch'], 'trigger');
  same(doc.permissions, {}, 'top permissions');
  same(Object.keys(doc.jobs), ['prepare', 'publish'], 'jobs');
  for (const job of [prepare, publish]) {
    same(job.if, GUARD, 'switch');
    if (Object.values(job.permissions ?? { all: 'write' }).some((v) => v !== 'read')) out.push('permissions');
    if (job['continue-on-error'] || job.steps.some((s) => s['continue-on-error'] || s.if)) out.push('tolerated failure');
    for (const s of job.steps) {
      if (s.uses && !PINNED.test(s.uses)) out.push('action not pinned');
      if (s.uses?.startsWith('actions/checkout@') && s.with?.['persist-credentials'] !== false) out.push('credentials kept');
      if (/\$\{\{/.test(s.run ?? '')) out.push('expression in a shell');
    }
  }
  same(publish.needs, 'prepare', 'publish does not wait for prepare');
  same(publish.environment, ENVIRONMENT, 'environment');
  same([prepare.name, publish.name], RELEASE_CHECKS, 'names read by tag.mjs');
  if (prepare.environment || JSON.stringify(prepare).includes('secrets.')) out.push('prepare reaches a secret');
  const reads = publish.steps.filter((s) => JSON.stringify(s).includes('secrets.'));
  same(reads.map((s) => s.run), ['node scripts/release/from-workflow.mjs publish'], 'the key is outside the last step');
  same(publish.steps.at(-1).env.RELEASE_FINGERPRINT, '${{ needs.prepare.outputs.fingerprint }}', 'fingerprint');
  same(publish.steps.map((s) => s.run).filter(Boolean), ['npm ci --ignore-scripts', 'node scripts/release/from-workflow.mjs publish'], 'publish runs something else');
  return out;
}

test('release.yml writes only after the approval', { skip: SKIP_IN_SNAPSHOT }, () => {
  const text = readFileSync(join(WF_DIR, 'release.yml'), 'utf8');
  assert.deepEqual(problems(text), []);
  const without = (from, to = '') => { const next = text.replace(from, to); assert.notEqual(next, text, String(from)); return problems(next); };
  for (const [from, to] of [
    ["vars.RELEASE_WORKFLOW == 'on' && "], ['    environment: release\n'], ['    needs: prepare\n'], ['needs.prepare.outputs.fingerprint', 'inputs.commit'], ['on:\n', 'on:\n  push:\n'],
    ['from-workflow.mjs publish', 'from-workflow.mjs publish "${{ inputs.version }}"'], [/upload-artifact@\S+/, 'upload-artifact@v6'], ['contents: read', 'contents: write'], ["name: 'Release: prepare'", 'name: x'],
    ['    environment: release\n', '    environment: release\n    continue-on-error: true\n'],
  ]) assert.ok(without(from, to).length > 0, `not noticed: ${from}`);
});
