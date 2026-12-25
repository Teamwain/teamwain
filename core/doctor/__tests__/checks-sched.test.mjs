// Doctor `sched-worker` (T69n2b, #629): schedules.trigger: worker. Synthetic facts; no disk, no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkSchedWorker } from '../checks-sched.mjs';
import { CHECKS } from '../run.mjs';
import { baseFacts, ids } from './helpers.mjs';

const CRON = 'on:\n  schedule:\n    - cron: "1 2 * * *"\n  workflow_dispatch:\n';
const NO_CRON = 'on:\n  workflow_dispatch:\n';
const facts = (trigger, workflows) => baseFacts({ workflows }, (c) => ({ ...c, ...(trigger ? { schedules: { trigger } } : {}) }));

test('part of the offline checks; without the opt-in nothing is reported', () => {
  assert.ok(CHECKS.some(([id]) => id === 'sched-worker'));
  assert.deepEqual(checkSchedWorker(facts(undefined, { 'setup-check.yml': CRON })), []);
  assert.deepEqual(checkSchedWorker(facts('cron', { 'setup-check.yml': CRON })), []);
});

test('worker + a leftover `schedule:` = a warning per file, plus the info with the label', () => {
  const out = checkSchedWorker(facts('worker', { 'setup-check.yml': CRON, 'backend-keepalive.yml': NO_CRON, 'ai-stall.yml': CRON }));
  assert.deepEqual(ids(out), ['warn:sched-worker', 'warn:sched-worker', 'info:sched-worker']);
  assert.match(out.at(-1).message ?? out.at(-1).text ?? JSON.stringify(out.at(-1)), /teamwain:cron-worker/);
});

test('worker with clean files = only the info', () => assert.deepEqual(ids(checkSchedWorker(facts('worker', { 'setup-check.yml': NO_CRON }))), ['info:sched-worker']));

const info = (out) => out.at(-1).message ?? out.at(-1).text ?? JSON.stringify(out.at(-1));
test('T69n3a: the info lists exactly the installed files of SCHED_FILES (ai-stall only when installed)', () => {
  const base = { 'setup-check.yml': NO_CRON, 'pr-health.yml': NO_CRON, 'branches-cleanup.yml': NO_CRON };
  const without = info(checkSchedWorker(facts('worker', base)));
  assert.match(without, /setup-check, pr-health, branches-cleanup/); assert.doesNotMatch(without, /ai-stall|backend-keepalive|\{files\}/);
  assert.match(info(checkSchedWorker(facts('worker', { ...base, 'ai-stall.yml': NO_CRON }))), /setup-check, ai-stall, pr-health, branches-cleanup/);
});

test('T69n3a: a leftover `schedule:` of pr-health / branches-cleanup is a warning too', () => {
  const out = checkSchedWorker(facts('worker', { 'pr-health.yml': CRON, 'branches-cleanup.yml': CRON }));
  assert.deepEqual(ids(out), ['warn:sched-worker', 'warn:sched-worker', 'info:sched-worker']);
});

test('T69n3a: no installed file known = the default set without ai-stall', () => {
  const text = info(checkSchedWorker(facts('worker', {})));
  assert.match(text, /setup-check, backend-keepalive, pr-health, branches-cleanup/); assert.doesNotMatch(text, /ai-stall/);
});
