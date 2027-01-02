// T69n2b (#629): `schedules.trigger` - who fires the periodic jobs (cron = today, worker = the Teamwain Worker). No disk writes, no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildPlan } from '../plan.mjs';
import { starterConfig } from '../init.mjs';
import { parse } from 'yaml';
import { parseProjectConfig } from '#core/config/index.mjs';
import { NIGHTLY_FILES, SCHED_FILES, SCHED_WORKER_LABEL, prepareSched, stripSchedCron } from '../sched-trigger.mjs';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const cfg = (schedules) => {
  const base = starterConfig({ repo: 'o/r', owner: 'o', deploy: 'pages', sessions: 'claude-routines', repoRef: 'github.repository', aiMode: 'chat-task' });
  return parseProjectConfig({ ...base, ...(schedules ? { schedules } : {}) });
};
const files = (c) => Object.fromEntries(SCHED_FILES.map((f) => [f, buildPlan(c, { vars: {}, ref: 'v1.2.3' }).files.find((x) => x.path === `.github/workflows/${f}`)?.text]));

test('without `schedules` and with trigger: cron: the weekly and the hourly ones keep `schedule:`, the daily ones wait for the nightly run (T107B)', () => {
  const a = files(cfg());
  assert.deepEqual(a, files(cfg({ trigger: 'cron' })));
  for (const f of SCHED_FILES) {
    if ([...NIGHTLY_FILES, 'branches-cleanup.yml'].includes(f)) assert.doesNotMatch(a[f], /^\s*schedule:|- cron:/m, f); else assert.match(a[f], /^\s+schedule:\n\s+- cron: /m, f);
    assert.doesNotMatch(a[f], /SCHED-CRON/, f);
  }
  assert.ok(a['backend-keepalive.yml'].includes("  schedule:\n    - cron: '17 3 * * 1'\n  workflow_dispatch:"));
});

test('trigger: worker renders every file without `schedule:`, with workflow_dispatch', () => {
  const w = files(cfg({ trigger: 'worker' }));
  for (const f of SCHED_FILES) {
    assert.ok(w[f], `${f} rendered`);
    assert.doesNotMatch(w[f], /^\s*schedule:|cron:|SCHED-CRON|STALL-CRON/m, f);
    assert.match(w[f], /^\s+workflow_dispatch:/m, f);
  }
  assert.match(w['setup-check.yml'], /^\s+label:\n/m); // the other triggers stay
});

test('an unknown trigger value fails the schema', () => assert.throws(() => cfg({ trigger: 'webhook' })));

test('stripSchedCron: missing markers are an error naming the file; other files are untouched', () => {
  assert.throws(() => stripSchedCron('on:\n  schedule:\n', 'workflows/x.yml'), /workflows\/x\.yml.*SCHED-CRON/);
  assert.equal(prepareSched('abc', 'other.yml', cfg({ trigger: 'worker' }), 'n'), 'abc');
});

test('the constants equal SCHED_JOBS and the opt-in label of the Worker (read as text; the Worker is a separate bundle)', () => {
  const src = read('worker/src/sched-jobs.mjs');
  const files = [...src.matchAll(/file: '([^']+)'/g)].map((m) => m[1]);
  assert.deepEqual([...SCHED_FILES], files);
  assert.equal(src.match(/SCHED_OPT_IN_LABEL = '([^']+)'/)[1], SCHED_WORKER_LABEL);
});

test('the schema default and values', () => {
  const p = JSON.parse(read('schemas/teamwain.config.schema.json')).properties.schedules.properties.trigger;
  assert.deepEqual(p.enum, ['cron', 'worker']);
  assert.equal(p['x-default'], 'cron');
});

// T69n3a: pr-health.yml and branches-cleanup.yml. The expected text is pinned here (the rendering of origin/main before this cut), not derived from the template.
const own = (cron, schedules) => { const c = cfg(schedules); return parseProjectConfig({ ...c, workflows: { ...(c.workflows ?? {}), branchesCleanup: { cron } } }); };
const PR_ON = "on:\n  workflow_run:\n    workflows: ['Captain - merge of ready PRs']\n    types: [completed]\n  workflow_dispatch:\n"; // T281 (#1642): after a push it is a step of the one small job
const BR_ON = "on:\n  workflow_dispatch:\n";

test('T69n3a: the two new files are in SCHED_FILES', () => assert.deepEqual(SCHED_FILES.slice(3), ['pr-health.yml', 'branches-cleanup.yml']));

test('T69n3a: without schedules / with cron the nightly run does both (pinned `on:` block, no marker); an own cron is kept', () => {
  for (const c of [cfg(), cfg({ trigger: 'cron' })]) {
    const f = files(c);
    assert.ok(f['pr-health.yml'].includes(PR_ON), 'pr-health on:');
    assert.ok(f['branches-cleanup.yml'].includes(BR_ON), 'branches-cleanup on:');
    for (const x of ['pr-health.yml', 'branches-cleanup.yml']) assert.doesNotMatch(f[x], /SCHED-CRON/, x);
  }
  assert.ok(files(own('5 4 * * *'))['branches-cleanup.yml'].includes("  schedule:\n    - cron: '5 4 * * *'\n  workflow_dispatch:"));
});

test('T69n3a: trigger worker drops `schedule:` of both, keeps workflow_dispatch (and workflow_run of pr-health); the YAML parses', () => {
  const w = files(cfg({ trigger: 'worker' }));
  for (const x of ['pr-health.yml', 'branches-cleanup.yml']) {
    assert.doesNotMatch(w[x], /^\s*schedule:|SCHED-CRON/m, x);
    const on = parse(w[x]).on;
    assert.ok('workflow_dispatch' in on && !('schedule' in on), x);
  }
  const on = parse(w['pr-health.yml']).on;
  assert.ok('workflow_run' in on && !('push' in on));
  assert.equal(parse(w['branches-cleanup.yml']).on.workflow_dispatch.inputs.dry_run.default, true); // the Worker sends dry_run=false itself
  assert.doesNotMatch(files(own('5 4 * * *', { trigger: 'worker' }))['branches-cleanup.yml'], /- cron:/); // a custom cron is irrelevant with the Worker, so it is dropped too
});

test('T107B: the flake hunt has a timer of its own only in a taken-over project without the nightly run (part `cleanup`)', () => {
  const hunt = (parts) => {
    const base = starterConfig({ repo: 'o/r', owner: 'o', deploy: 'none' });
    const plan = buildPlan(parseProjectConfig({ ...base, ...(parts ? { takeover: { parts } } : {}) }), { vars: { teamwainDir: '/srv/pin' }, ref: 'v1.2.3' });
    const get = (f) => plan.files.find((x) => x.path === `.github/workflows/${f}`)?.text;
    return [Boolean(parse(get('flake-hunt.yml')).on.schedule), get('teamwain-nightly.yml') !== undefined];
  };
  assert.deepEqual([hunt(), hunt(['reports', 'cleanup']), hunt(['reports'])], [[false, true], [false, true], [true, false]]);
});
