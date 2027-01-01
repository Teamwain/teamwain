// T155: in a project the setup wizard makes (`ai.mode: chat-task`) a step really starts after the person agreed. Seen live 28. 12. 2026: the plan was confirmed, the steps were ready and nothing was ever built, because `claim` wanted a review
// of the task that nobody writes there. The project comes from `init`, the tasks have the shape of the role Zadavatel, and the command runs as the role runs it: the settings unpacked into a temporary root, the clone in the current folder.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { hourlyConfig, isHourly } from '../issue-gate.mjs';
import { YES, body, claim, person, planned, project, said, step, useContextOf, viaAi } from './claim-project.mjs';

const p = project();
useContextOf(p);

describe('claim of the hourly task (T155)', () => {
  test('the plan is confirmed and the step is ready: it is taken, whatever name of the model the AI gives', () => {
    for (const model of ['sonnet', 'claude-sonnet-5-6', 'opus', 'claude-opus-5-6', 'something new', null]) assert.deepEqual(claim(p, [step(5)], { model }), { code: 0, out: '5' }, String(model));
    assert.deepEqual(claim(p, [step(5, { body: body({ risk: 'A' }) })]), { code: 0, out: '5' });
  });
  test('the next step waits for the one before and starts behind it', () => {
    const two = [step(5), step(6, { body: body({ depends: '5' }) })];
    assert.equal(claim(p, two, { deps: { 5: { state: 'open', state_reason: null, labels: [] } } }).out, '5');
    assert.equal(claim(p, [two[1]], { deps: { 5: { state: 'closed', state_reason: 'completed', labels: [] } } }).out, '6');
  });
  test('nothing without the yes of the person: no answer, an answer of the AI under their name, a step nobody released', () => {
    for (const answers of [[], [said(2, 'Yes, build it', viaAi), YES[1]]]) assert.equal(claim(p, [step(5)], { ideas: planned(p, answers) }).code, 2);
    assert.equal(claim(p, [step(5, {}, 'prompt:draft')]).code, 2);
  });
  test('the text is still checked by the machine: a broken task, a stranger, a control file', () => {
    for (const [bad, why] of [[{ body: body().replace('## REPORT', '## Other') }, /REPORT/], [{ user: { login: 'mallory', type: 'User' }, author_association: 'NONE' }, /mallory/], [{ body: body({ touches: 'teamwain.config.json' }) }, /teamwain\.config\.json/], [{ body: body({ touches: 'src/missing.ts' }) }, /missing\.ts/]]) {
      const r = claim(p, [step(5, bad)]);
      assert.equal(r.code, 2, String(why)); assert.match(r.out, why);
    }
  });
  test('a risk B task an AI wrote outside every plan does not start; the one a person wrote does', () => {
    const lone = body({ idea: null });
    const r = claim(p, [step(5, { body: lone })]);
    assert.equal(r.code, 2); assert.match(r.out, /risk B and no "yes" of a person/);
    assert.equal(claim(p, [step(5, { body: lone, performed_via_github_app: null })]).out, '5');
    assert.equal(claim(p, [step(5, { body: body({ idea: null, risk: 'A' }) })]).out, '5');
  });
  test('a project without the plan: risk A starts, risk B from an idea says what is missing', () => {
    const old = project((cfg) => { delete cfg.plan; }), ideas = { 4: { issue: { number: 4, state: 'open', labels: [], body: 'x', ...person }, comments: [] } };
    assert.equal(claim(old, [step(5, { body: body({ risk: 'A' }) })], { ideas }).out, '5');
    assert.match(claim(old, [step(5)], { ideas }).out, /risk B and no "yes" of a person/);
  });
  test('other ways of running and a project that decided for itself keep the review', () => {
    const classic = project((cfg) => { delete cfg.ai; delete cfg.plan; });
    assert.match(claim(classic, [step(5)], { ideas: planned(p, YES) }).out, /TASK REVIEW|REVIZE ZADÁNÍ/);
    const wq = { labels: { state: { pripraveno: 'r' } }, limits: { day: {} } }, chat = { ai: { mode: 'chat-task' }, trust: { actors: ['a'] } };
    assert.equal(hourlyConfig(wq, chat).limits.day.reviewByValidator.enabled, true);
    const own = { ...wq, limits: { day: { reviewByValidator: { enabled: false } } } };
    assert.equal(hourlyConfig(own, chat), own);
    assert.equal(hourlyConfig(wq, {}), wq); assert.equal(isHourly(null), false);
  });
});
