// T270 (#1618): the risk check of the AI session workflow is the rule of the core, generated and in sync.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseMeta, validateMeta } from '#core/queue/prompt-issue.mjs';
import { WORKFLOW, blockOf, helperOf, renderBlock, riskOfTask } from '../task-risk.mjs';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const queue = JSON.parse(readFileSync(join(ROOT, 'templates/starter/work-queue.json'), 'utf8'));

test('the block of the workflow is what the core renders today (node scripts/workflows/task-risk.mjs --write)', () => {
  assert.equal(blockOf(readFileSync(join(ROOT, WORKFLOW), 'utf8')), renderBlock());
});

test('A only when the core reads A and has no objection to the header', () => {
  const body = (risk) => `<!-- prompt-meta v1\nlabel: X\n${risk}\n-->\n`;
  for (const risk of ['risk: A', 'risk: B', 'risk: A/B', 'risk: A # B', 'risk: A\nrisk: B', 'risk: a', 'risk: C', 'priority: 1', 'x']) {
    const { meta, errors } = parseMeta(body(risk), queue), wrong = validateMeta(meta, queue).some((e) => /risk/.test(e));
    assert.equal(riskOfTask(body(risk), queue) === 'A', meta.risk === 'A' && errors.length === 0 && !wrong, risk);
  }
  assert.equal(riskOfTask(body('risk: A'), queue), 'A'); assert.equal(riskOfTask(body('risk: B'), queue), 'B'); assert.equal(riskOfTask(null, queue), '');
});

test('a helper of the core that moved stops the generator instead of leaving it out', () => {
  assert.throws(() => helperOf('export const normalize = 1;', 'normalize'), /no longer a one-line constant/);
});
