// T53 (#548): `teamwain-ai-stall.yml` + its caller `ai-stall.yml` (safety rules pinned as text) and the task `ai-stall` (scripts/workflows/ai-stall.mjs) against a FAKE GitHub API. Pure decisions: core/dispatch/__tests__/ai-stall.test.mjs.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { TASKS, resolveTask } from '../run-task.mjs';
import { run } from '../ai-stall.mjs';
import { runInit } from '../../../core/init/init.mjs';
import { read as readFile, tmp } from '../../../core/init/__tests__/helpers.mjs';
import { stallMarker } from '../../../core/dispatch/ai-stall.mjs';
import { CHAT_TASK_WORKFLOWS } from '../../../core/init/workflows.mjs';
import { TEMPLATE_DIR, WF_DIR, read, stripComments } from './wf-helpers.mjs';

const wf = read(join(WF_DIR, 'teamwain-lib-ai-stall.yml'));
const code = stripComments(wf);
const tplText = read(join(TEMPLATE_DIR, 'ai-stall.yml'));
const tpl = parse(tplText);

describe('reusable workflow', () => {
  test('workflow_call only, nothing granted at the top, ONE job: issues write + pull-requests read + contents read, no secrets, no shell', () => {
    assert.deepEqual(Object.keys(parse(wf).on), ['workflow_call']);
    assert.match(code, /^permissions: \{\}$/m);
    assert.doesNotMatch(code, /secrets:/);
    assert.deepEqual(Object.keys(parse(wf).jobs), ['stall']);
    const want = { contents: 'read', issues: 'write', 'pull-requests': 'read' };
    assert.deepEqual(parse(wf).jobs.stall.permissions, want);
    assert.deepEqual(tpl.jobs.stall.permissions, want);
    assert.doesNotMatch(code, /^ {6}- run:|^ {8}run:/m);
    assert.deepEqual([...code.matchAll(/\$\{\{ ?(github\.token|secrets\.[A-Z_]+) ?\}\}/g)].map((m) => m[1]), ['github.token']);
  });
  test('only schedule / manual runs of THIS repository (no fork) on the default branch; hosted runner; checkout without credentials; fixed task, no claude.ai call', () => {
    const job = parse(wf).jobs.stall;
    for (const frag of ["github.event_name == 'schedule'", "github.event_name == 'workflow_dispatch'", 'github.repository == inputs.repo', 'fork == false', 'inputs.default-branch']) assert.ok(job.if.includes(frag), frag);
    assert.match(job['runs-on'], /fromJSON\(inputs\.runs-on-hosted\)/);
    assert.match(code, /actions\/checkout@[0-9a-f]{40}\n {8}with:\n {10}ref: \$\{\{ inputs\.default-branch \}\}\n {10}persist-credentials: false/);
    assert.match(code, /task: ai-stall$/m);
    assert.doesNotMatch(code, /claude\.ai|anthropic/i);
  });
  test('the task is on the run-task allowlist; the caller is installed with the chat task', () => {
    assert.equal(TASKS['ai-stall'], 'scripts/workflows/ai-stall.mjs');
    assert.equal(resolveTask('ai-stall', []).ok, true);
    assert.ok(CHAT_TASK_WORKFLOWS.includes('ai-stall.yml'));
  });
});

describe('caller template', () => {
  test('triggers: ONE cron inside the STALL-CRON block (the template of teamwain-start drops it) + the manual run, no issue / PR events; one concurrency group without cancelling; ONE job, no gate job', () => {
    assert.deepEqual(Object.keys(tpl.on).sort(), ['schedule', 'workflow_dispatch']);
    assert.equal(tpl.on.schedule.length, 1);
    assert.equal(tpl.on.schedule[0].cron, '__STALL_CRON__');
    assert.match(tplText, /# STALL-CRON-BEGIN[^\n]*\n {2}schedule:\n {4}- cron: '__STALL_CRON__'\n {2}# STALL-CRON-END/);
    assert.equal(tpl.concurrency['cancel-in-progress'], false);
    assert.deepEqual(Object.keys(tpl.jobs), ['stall']);
    assert.equal(tpl.jobs.stall.needs, undefined);
    assert.equal(tpl.jobs.stall.if, undefined); // the task itself ends at once outside `ai.mode: chat-task`
    assert.doesNotMatch(stripComments(tplText), /\bgate\b|runs-on:/);
  });
  test('the caller passes exactly the inputs of the workflow, pinned to the ONE ref placeholder, with no secrets', () => {
    assert.equal(tpl.jobs.stall.uses, 'teamwain/teamwain/.github/workflows/teamwain-lib-ai-stall.yml@__TEAMWAIN_REF__');
    assert.deepEqual(Object.keys(tpl.jobs.stall.with).sort(), Object.keys(parse(wf).on.workflow_call.inputs).sort());
    assert.equal(tpl.jobs.stall.secrets, undefined);
  });
});

/** A project directory (time zone Prague, language cs) with the given `ai` and schedule file. */
function project({ ai = { mode: 'chat-task' }, schedule } = {}) {
  const dir = tmp();
  assert.equal(runInit({ dir, repo: 'acme/demo', teamwainDir: '/srv/pin', ref: 'v1.2.3' }).code, 0);
  const cfg = JSON.parse(readFile(dir, 'teamwain.config.json'));
  if (ai) cfg.ai = ai;
  cfg.project.timezone = 'Europe/Prague';
  cfg.project.language = 'cs'; // the work queue of a new project names the ready label `prompt:ready`
  writeFileSync(join(dir, 'teamwain.config.json'), JSON.stringify(cfg, null, 2));
  if (schedule !== undefined) { mkdirSync(join(dir, '.teamwain'), { recursive: true }); writeFileSync(join(dir, '.teamwain', 'ai-schedule.json'), schedule); }
  return dir;
}
/** Fake GitHub: issue #7 got the ready label at 10:05Z; `existing` = comments already under it. Records the writes. */
const fakeClient = (existing = []) => {
  const posted = [];
  return {
    posted,
    paginate: async () => existing,
    call: async (m, path, body) => {
      if (m === 'POST') { posted.push({ path, body }); return {}; }
      if (path.includes('/events')) return [{ event: 'labeled', label: { name: 'prompt:ready' }, created_at: '2026-12-17T10:05:00Z' }];
      if (path.includes('labels=prompt%3Aready')) return [{ number: 7 }];
      return [];
    },
  };
};
const ctx = (dir, now) => ({ env: { GITHUB_REPOSITORY: 'acme/demo', TEAMWAIN_PROJECT_ROOT: dir }, out: () => {}, now: new Date(now) });

describe('task ai-stall', () => {
  test('the promise (10:17Z) is more than 20 minutes behind and the work waits: ONE comment under the item, with the last known usage', async () => {
    const dir = project({ schedule: '{"minute": 17, "usagePct": 97}' });
    const client = fakeClient();
    assert.equal(await run({ ...ctx(dir, '2026-12-17T10:45:00Z'), client }), 0);
    assert.equal(client.posted.length, 1);
    assert.equal(client.posted[0].path, '/repos/acme/demo/issues/7/comments');
    assert.ok(client.posted[0].body.body.startsWith(stallMarker()));
    assert.match(client.posted[0].body.body, /97 % týdne/);
    assert.match(client.posted[0].body.body, /claude\.ai\/code\/routines/);
  });
  test('not late yet, or a fresh lastRun, or outside the window: nothing is written', async () => {
    for (const [schedule, now, ai] of [
      ['{"minute": 17}', '2026-12-17T10:30:00Z'],
      ['{"minute": 17, "lastRun": "2026-12-17T10:20:00Z"}', '2026-12-17T10:45:00Z'],
      ['{"minute": 17}', '2026-12-17T10:45:00Z', { mode: 'chat-task', window: { from: 7, to: 11 } }], // 11:45 in Prague = outside 7-11
    ]) {
      const client = fakeClient();
      assert.equal(await run({ ...ctx(project({ schedule, ...(ai ? { ai } : {}) }), now), client }), 0);
      assert.equal(client.posted.length, 0, `${schedule} ${now}`);
    }
  });
  test('one-time: a comment of a bot with the marker stops the next hourly run; the same words from a person do not', async () => {
    const dir = project({ schedule: '{"minute": 17}' });
    const again = fakeClient([{ user: { type: 'Bot' }, body: `${stallMarker()}\nold` }]);
    assert.equal(await run({ ...ctx(dir, '2026-12-17T11:45:00Z'), client: again }), 0);
    assert.equal(again.posted.length, 0);
    const human = fakeClient([{ user: { type: 'User' }, body: `${stallMarker()}\nfake` }]);
    await run({ ...ctx(dir, '2026-12-17T11:45:00Z'), client: human });
    assert.equal(human.posted.length, 1);
  });
  test('routines-api (the Dispatcher watches) and a project without `ai`: a no-op that does not even read the queue', async () => {
    for (const ai of [{ mode: 'routines-api' }, null]) {
      const client = fakeClient();
      let calls = 0;
      const spy = { ...client, call: async (...a) => { calls++; return client.call(...a); } };
      assert.equal(await run({ ...ctx(project({ ai, schedule: '{"minute": 17}' }), '2026-12-17T10:45:00Z'), client: spy }), 0);
      assert.equal(calls, 0);
      assert.equal(client.posted.length, 0);
    }
  });
  test('a refused write is a warning, not a red run; a foreign repository is an error', async () => {
    const dir = project({ schedule: '{"minute": 17}' });
    const lines = [];
    const refuse = { ...fakeClient(), call: async (m, p) => { if (m === 'POST') throw new Error('403 Resource not accessible'); return fakeClient().call(m, p); } };
    assert.equal(await run({ ...ctx(dir, '2026-12-17T10:45:00Z'), client: refuse, out: (l) => lines.push(l) }), 0);
    assert.match(lines.join('\n'), /::warning::ai-stall: nothing was written/);
    assert.equal(await run({ ...ctx(dir, '2026-12-17T10:45:00Z'), env: { GITHUB_REPOSITORY: 'other/repo', TEAMWAIN_PROJECT_ROOT: dir }, client: fakeClient() }), 2);
  });
});
