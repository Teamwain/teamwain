// T25b (#1168): two versions over the same questions: repeats, limits, and what "not measured" does. The app is a function here; the real command is in ask.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LIMITS } from '../ask.mjs';
import { measure, REPEATS } from '../measure.mjs';

const Q = { id: 'a-01', question: 'SECRET?', must: ['24'], source: 'list', critical: true };
const list = (extra = {}) => ({ mode: 'block', run: ['app'], questions: [Q], ...extra });
const DIRS = { before: 'old', after: 'new' };
/** `script`: for each folder the answers in the order they are asked for (g = good, b = bad, - = not measured); the last one repeats. */
function app(script) {
  const calls = [];
  const ask = async (command, question, options) => {
    const turn = calls.filter((c) => c.cwd === options.cwd && c.question.id === question.id).length;
    calls.push({ command, question, ...options });
    const kind = script[options.cwd][Math.min(turn, script[options.cwd].length - 1)];
    return kind === '-' ? undefined : { id: question.id, answer: kind === 'g' ? '24' : '12', source: 'list' };
  };
  return { ask, calls };
}
async function verdict(before, after, extra) {
  const { ask, calls } = app({ old: before, new: after });
  const { stop, rows } = await measure(list(extra), DIRS, { ask });
  return { stop, result: rows[0].result, calls: calls.length };
}

test('worse counts only when every repeat confirms it', async () => {
  assert.equal(REPEATS, 2);
  assert.deepEqual(await verdict('g', 'b'), { stop: true, result: 'worse', calls: 6 });
  assert.deepEqual(await verdict('g', 'bg'), { stop: false, result: 'same', calls: 4 });
  assert.deepEqual(await verdict('g', 'bbg'), { stop: false, result: 'same', calls: 6 });
  assert.deepEqual(await verdict('gb', 'bg'), { stop: false, result: 'same', calls: 4 }, 'once worse and once better is chance');
  assert.deepEqual(await verdict('g', 'bb-'), { stop: false, result: 'unmeasured', calls: 6 });
});

test('nothing else is repeated', async () => {
  assert.deepEqual(await verdict('g', 'g'), { stop: false, result: 'same', calls: 2 });
  assert.deepEqual(await verdict('b', 'g'), { stop: false, result: 'better', calls: 2 });
  assert.deepEqual(await verdict('g', '-'), { stop: false, result: 'unmeasured', calls: 2 });
  assert.deepEqual(await verdict('-', 'b'), { stop: false, result: 'unmeasured', calls: 1 });
});

test('the app gets only id and question, the command of the list and the limits', async () => {
  const { ask, calls } = app({ old: 'g', new: 'g' });
  await measure(list(), DIRS, { ask, env: { PATH: 'p' } });
  assert.deepEqual(calls[1], { command: ['app'], question: { id: Q.id, question: Q.question }, cwd: 'new', env: { PATH: 'p' }, ms: LIMITS.questionMs, outputBytes: LIMITS.outputBytes });
});

test('off asks nothing; no command or too many questions = everything is not measured, with a reason', async () => {
  const { ask, calls } = app({ old: 'g', new: 'b' });
  assert.deepEqual(await measure(list({ mode: 'off' }), DIRS, { ask }), { mode: 'off', stop: false, rows: [] });
  const unmeasured = { mode: 'block', stop: false, rows: [{ id: Q.id, result: 'unmeasured' }] };
  assert.deepEqual(await measure(list({ run: undefined }), DIRS, { ask }), { ...unmeasured, reason: 'noCommand' });
  assert.deepEqual(await measure(list(), DIRS, { ask, limits: { ...LIMITS, questions: 0 } }), { ...unmeasured, reason: 'tooMany' });
  assert.equal(calls.length, 0);
});

test('exactly the highest number of questions is asked, one more is too many', async () => {
  const many = (count) => list({ questions: Array.from({ length: count }, (_, i) => ({ ...Q, id: `a-${i}` })) });
  const { ask, calls } = app({ old: 'g', new: 'g' });
  const full = await measure(many(200), DIRS, { ask });
  assert.equal(full.reason, undefined);
  assert.deepEqual([full.rows.length, full.rows.every((r) => r.result === 'same'), calls.length], [200, true, 400]);
  const over = await measure(many(201), DIRS, { ask });
  assert.deepEqual([over.reason, over.rows.every((r) => r.result === 'unmeasured'), calls.length], ['tooMany', true, 400]);
});

test('when the total time is over, the rest is not measured and is not asked', async () => {
  const { ask, calls } = app({ old: 'g', new: 'b' });
  const slow = async (...args) => { await new Promise((r) => { setTimeout(r, 60); }); return ask(...args); };
  const { stop, rows } = await measure(list({ questions: [Q, { ...Q, id: 'a-02' }] }), DIRS, { ask: slow, limits: { ...LIMITS, totalMs: 50 } });
  assert.deepEqual({ stop, rows }, { stop: false, rows: [{ id: 'a-01', result: 'unmeasured' }, { id: 'a-02', result: 'unmeasured' }] });
  assert.equal(calls.length, 1);
  assert.ok(calls[0].ms <= 50, 'the limit of a question is never longer than the rest of the total');
});
