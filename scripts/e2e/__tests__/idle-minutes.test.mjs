// T107 (#1235): the guard of the minutes a project costs when nobody works on it. It renders the project the wizard makes, follows its timers into the library workflows and counts the jobs that start.
// A new timer, or a job that lost its condition, goes over the limit and turns this red: start the job by an event, put it into an existing nightly run, or make the limit a decision (docs/workflows.md).
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluate, idleDay, sampleProject, startedJobs, timesADay } from '../idle-minutes.mjs';

/**
 * Started jobs a day (1 job = 1 paid minute at least). Off: the nightly run (1) and the weekly rest (0.6). On (12.6): captain 2 x 2 (guard, plan), window 2 x 2 (guard, dispatch), conflict watcher after each captain 2,
 * daily summary 1, nightly run 1, the weekly rest 0.6.
 */
export const MAX_IDLE_MINUTES = Object.freeze({ off: 3, on: 13 });

const project = sampleProject();
const day = (enabled, files = project.files) => idleDay(files, { ...project, enabled });
const minutesOf = (d, file) => d.rows.find((r) => r.file === file)?.minutes ?? 0;
const [captain, window] = ['teamwain-captain.yml', 'teamwain-window.yml'];

describe('minutes a day without any work', () => {
  test('the train switched off: under the limit, and its timers start no runner at all', () => {
    const d = day(false);
    assert.ok(d.minutes <= MAX_IDLE_MINUTES.off, `${d.minutes.toFixed(1)} minutes a day, the limit is ${MAX_IDLE_MINUTES.off}`);
    for (const f of [captain, window, 'help.yml']) { assert.ok(d.rows.some((r) => r.file === f && r.runs > 0), `${f} is in the sample`); assert.equal(minutesOf(d, f), 0, f); }
  });
  test('the train switched on: under the limit, and its timers do run', () => {
    const d = day(true);
    assert.ok(d.minutes <= MAX_IDLE_MINUTES.on, `${d.minutes.toFixed(1)} minutes a day, the limit is ${MAX_IDLE_MINUTES.on}`);
    assert.ok(minutesOf(d, captain) > 0 && minutesOf(d, window) > 0);
  });
  test('the train switched off: the captain that was skipped starts no conflict watcher, the timer of the daily summary no runner; all that runs is the nightly job', () => {
    const d = day(false);
    for (const f of ['pr-health.yml', 'day-summary.yml']) { assert.ok(d.rows.some((r) => r.file === f), f); assert.equal(minutesOf(d, f), 0, f); }
    assert.equal(minutesOf(d, 'teamwain-nightly.yml'), 1);
  });
  test('a zone with summer time does not cost more than UTC', () => {
    const utc = sampleProject('UTC');
    assert.equal(idleDay(utc.files, { ...utc, enabled: true }).minutes, day(true).minutes);
  });
  test('mutation: one more hourly timer goes over the limit', () => {
    const extra = "name: Extra\non:\n  schedule:\n    - cron: '5 * * * *'\njobs:\n  a:\n    runs-on: ubuntu-slim\n    steps: []\n";
    assert.ok(day(false, { ...project.files, 'extra.yml': extra }).minutes > MAX_IDLE_MINUTES.off);
  });
});

describe('the switched-off train', () => {
  const run = (file, event, vars, inputs = {}) => startedJobs({ jobs: { x: { uses: `teamwain/teamwain/.github/workflows/${file}@v0`, with: { repo: 'acme/demo', ...inputs } } } }, { github: { event_name: event, repository: 'acme/demo', ref: 'refs/heads/main', event: { repository: { full_name: 'acme/demo', fork: false } } }, vars, outputs: () => ({ go: 'false' }) });
  for (const file of ['teamwain-lib-captain.yml', 'teamwain-lib-window.yml']) {
    test(`${file}: the timer starts nothing without the variable, a run by hand (the rehearsal) always starts, a taken-over project is asked for its own variable`, () => {
      assert.deepEqual(run(file, 'schedule', {}), []);
      assert.deepEqual(run(file, 'schedule', { RELEASE_TRAIN_ENABLED: 'false' }), []);
      assert.ok(run(file, 'schedule', { RELEASE_TRAIN_ENABLED: 'true' }).length > 0);
      assert.ok(run(file, 'workflow_dispatch', {}).length > 0);
      const own = { 'enabled-variable': 'TEAMWAIN_MERGE_ENABLED' };
      assert.deepEqual(run(file, 'schedule', { RELEASE_TRAIN_ENABLED: 'true' }, own), [], 'the switch of the older automation never starts ours');
      assert.ok(run(file, 'schedule', { TEAMWAIN_MERGE_ENABLED: 'true' }, own).length > 0);
    });
  }
});

describe('the model reads conditions as GitHub does', () => {
  const ctx = { github: { event_name: 'push', event: { labels: [{ name: 'A' }] } }, vars: {}, inputs: {} };
  test('operators, missing values, letters, functions', () => {
    assert.equal(evaluate("github.event_name == 'PUSH' && vars.X != 'true'", ctx), true);
    assert.equal(evaluate("!(github.x.y == 'a') || false", ctx), true);
    assert.equal(evaluate("contains(github.event.labels.*.name, 'a')", ctx), true);
    assert.equal(evaluate("fromJSON('[]')[0] != null", ctx), false);
    assert.equal(evaluate("vars.X && 'a' || 'b'", ctx), 'b');
  });
  test('what it does not know is an error, never a guess', () => {
    assert.throws(() => evaluate("hashFiles('x') != ''", ctx), /not in the model/);
    assert.throws(() => evaluate('secrets.X', ctx), /not in the model/);
  });
  test('how often a cron fires', () => {
    assert.equal(timesADay('17 */2 * * *'), 12);
    assert.equal(timesADay('15 7,8,13,14 * * *'), 4);
    assert.equal(timesADay('41 5 * * 1-5'), 5 / 7);
  });
});
