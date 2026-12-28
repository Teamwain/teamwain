// T2l4 (new in the port, nothing upstream): the top model tier of the "Opus-only" paths is `dispatch.models.large`, not the literal 'opus' (core/queue/day-claim.mjs). Same sample project and helpers as parity-day-claim.test.mjs.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { dayClaimProblems } from '#core/queue/day-claim.mjs';
import { cfg, review, SECTIONS } from './parity-helpers.mjs';
import { ACTOR, queueProject } from './queue-cli-helpers.mjs';

queueProject();
const DAY = '2026-10-27T10:00:00Z';
const body = (meta = {}) => {
  const m = { label: 'DEN', model: 'sonnet', priority: '2', risk: 'B', touches: 'api/a.ts, core/approval/x.mjs', budget: '60', ...meta };
  const head = Object.entries(m).map(([k, v]) => `${k}: ${v}`).join('\n');
  return [`<!-- prompt-meta v1\n${head}\n-->`, '', '# název', 'MODEL: Sonnet', ...SECTIONS.flatMap((s) => [s, '- text'])].join('\n');
};
const issue = (b) => ({ number: 10, state: 'open', user: { login: ACTOR }, body: b, labels: ['prompt', 'prompt:pripraveno'], author_association: 'OWNER', comments: [review(b, { created_at: '2026-10-27T08:00:00Z', updated_at: '2026-10-27T08:00:00Z' })] });
// the table of the Routines keeps the project's own model names; the tier name only decides who may take the paths of the top tier
const bigCfg = { ...cfg, limits: { ...cfg.limits, day: { ...cfg.limits.day, routineModels: { ...cfg.limits.day.routineModels, big: ['sonnet'] }, dispatchedRoutineModels: { ...cfg.limits.day.dispatchedRoutineModels, big: ['sonnet'] } } } };
const decide = (c, routineModel, models) => dayClaimProblems([issue(body())], { n: 10, routineModel, now: new Date(DAY), actors: [ACTOR], ...(models ? { models } : {}) }, c).reasons.join(' ');

describe('the top tier is data (dispatch.models.large)', () => {
  test('default tier names = the previous behaviour: opus with N takes the Opus-only paths, sonnet does not', () => {
    assert.equal(decide(cfg, 'opus'), '');
    assert.match(decide(cfg, 'sonnet'), /jen Routine Opus s N od Dispečera/);
  });
  test('a project with another name of the top tier: only that name takes the paths; the literal "opus" no longer does', () => {
    const models = { small: 'haiku', medium: 'sonnet', large: 'big' };
    assert.equal(decide(bigCfg, 'big', models), '');
    assert.match(decide(bigCfg, 'opus', models), /jen Routine Opus s N od Dispečera/);
    assert.match(decide(bigCfg, 'sonnet', models), /jen Routine Opus s N od Dispečera/);
  });
});
