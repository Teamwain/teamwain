// T50d (#529): `teamwain-ack.yml` + its caller `ack.yml` (safety rules pinned as text) and the task `ack` (scripts/workflows/ack.mjs) against a FAKE GitHub API. The pure decisions are in core/dispatch/__tests__/ack.test.mjs.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { TASKS, resolveTask } from '../run-task.mjs';
import { run } from '../ack.mjs';
import { runInit, starterConfig } from '../../../core/init/init.mjs';
import { buildPlan } from '../../../core/init/plan.mjs';
import { parseProjectConfig } from '../../../core/config/index.mjs';
import { read as readFile, tmp, tree } from '../../../core/init/__tests__/helpers.mjs';
import { IDEA_ASK_MARK, IDEA_DONE_MARK } from '#core/human/constants.mjs';
import { ackMarker } from '../../../core/dispatch/ack.mjs';
import { TEMPLATE_DIR, WF_DIR, read, stripComments } from './wf-helpers.mjs';

const wf = read(join(WF_DIR, 'teamwain-lib-ack.yml'));
const code = stripComments(wf);
const tplText = read(join(TEMPLATE_DIR, 'ack.yml'));
const tpl = parse(tplText);

describe('reusable workflow', () => {
  test('workflow_call only, nothing granted at the top, one job with issues write + contents read, no secrets', () => {
    assert.deepEqual(Object.keys(parse(wf).on), ['workflow_call']);
    assert.match(code, /^permissions: \{\}$/m);
    assert.doesNotMatch(code, /secrets:/);
    assert.deepEqual(Object.keys(parse(wf).jobs), ['ack']);
    assert.deepEqual(parse(wf).jobs.ack.permissions, { contents: 'read', issues: 'write' });
    assert.deepEqual(tpl.jobs.ack.permissions, { contents: 'read', issues: 'write' });
  });
  test('only issue / issue_comment events of THIS repository (no fork); hosted runner; default branch checkout without credentials; the only token is the workflow token; fixed task, no shell', () => {
    const job = parse(wf).jobs.ack;
    for (const frag of ["github.event_name == 'issues'", "github.event_name == 'issue_comment'", 'github.repository == inputs.repo', 'fork == false']) assert.ok(job.if.includes(frag), frag);
    assert.match(job['runs-on'], /fromJSON\(inputs\.runs-on-hosted\)/);
    assert.match(code, /actions\/checkout@[0-9a-f]{40}\n {8}with:\n {10}ref: \$\{\{ inputs\.default-branch \}\}\n {10}persist-credentials: false/);
    assert.deepEqual([...code.matchAll(/\$\{\{ ?(github\.token|secrets\.[A-Z_]+) ?\}\}/g)].map((m) => m[1]), ['github.token']);
    assert.doesNotMatch(code, /^ {6}- run:|^ {8}run:/m);
    assert.doesNotMatch(code, /task: .*\$\{\{/);
  });
  test('the task is on the run-task allowlist', () => {
    assert.equal(TASKS.ack, 'scripts/workflows/ack.mjs');
    assert.equal(resolveTask('ack', []).ok, true);
  });
});

describe('caller template', () => {
  test('triggers: an opened / labeled issue and a created comment; concurrency per issue without cancelling (the second event finds the first comment); no pull_request', () => {
    assert.deepEqual(Object.keys(tpl.on).sort(), ['issue_comment', 'issues']);
    assert.deepEqual(tpl.on.issues.types, ['opened', 'labeled']);
    assert.deepEqual(tpl.on.issue_comment.types, ['created']);
    assert.match(tpl.concurrency.group, /github\.event\.issue\.number/);
    assert.equal(tpl.concurrency['cancel-in-progress'], false);
    assert.doesNotMatch(stripComments(tplText), /pull_request/);
  });
  test('the caller passes exactly the inputs of the workflow, pinned to the ONE ref placeholder, with no secrets', () => {
    assert.equal(tpl.jobs.ack.uses, 'teamwain/teamwain/.github/workflows/teamwain-lib-ack.yml@__TEAMWAIN_REF__');
    assert.deepEqual(Object.keys(tpl.jobs.ack.with).sort(), Object.keys(parse(wf).on.workflow_call.inputs).sort());
    assert.equal(tpl.jobs.ack.secrets, undefined);
  });
});

const chatTaskConfig = (c) => ({ ...c, ai: { mode: 'chat-task' } });
const planFor = (patch = (c) => c) => buildPlan(parseProjectConfig(patch(starterConfig({ repo: 'acme/demo', deploy: 'none', dispatch: 'actions' }))), { vars: { teamwainDir: '/srv/pin' }, ref: 'v0.1.0' });

describe('init / sync rendering', () => {
  test('chat-task: ack.yml is installed (no placeholder left); the Dispatcher tick caller has NO schedule, only the manual run', () => {
    const p = planFor(chatTaskConfig);
    const ack = p.files.find((f) => f.path === '.github/workflows/ack.yml');
    assert.ok(ack);
    assert.doesNotMatch(ack.text, /__[A-Z_]+__/);
    const tick = p.files.find((f) => f.path === '.github/workflows/dispatch-tick.yml');
    assert.ok(tick);
    assert.doesNotMatch(tick.text, /schedule:|cron:|TICK-CRON/);
    assert.ok(parse(tick.text).on.workflow_dispatch);
    assert.equal(parse(tick.text).on.schedule, undefined);
  });
  test('backward compatible: no `ai` (or routines-api) = no ack.yml and the tick keeps its cron', () => {
    for (const patch of [(c) => c, (c) => ({ ...c, ai: { mode: 'routines-api' } })]) {
      const p = planFor(patch);
      assert.ok(!p.files.some((f) => f.path === '.github/workflows/ack.yml'));
      const tick = p.files.find((f) => f.path === '.github/workflows/dispatch-tick.yml');
      assert.match(tick.text, /- cron: '\*\/15 \* \* \* \*'/);
    }
  });
  test('a fresh init writes no ack.yml', () => {
    const dir = tmp();
    assert.equal(runInit({ dir, repo: 'acme/demo', teamwainDir: '/srv/pin', ref: 'v1.2.3' }).code, 0);
    assert.ok(!tree(dir).includes('.github/workflows/ack.yml'));
    assert.ok(readFile(dir, 'teamwain.config.json'));
  });
});

/** A project directory with `ai.mode: chat-task` (and, optionally, the schedule file of the hourly task). */
function project({ ai = { mode: 'chat-task' }, schedule } = {}) {
  const dir = tmp();
  assert.equal(runInit({ dir, repo: 'acme/demo', teamwainDir: '/srv/pin', ref: 'v1.2.3' }).code, 0);
  const cfg = JSON.parse(readFile(dir, 'teamwain.config.json'));
  if (ai) cfg.ai = ai;
  cfg.project.timezone = 'Europe/Prague';
  writeFileSync(join(dir, 'teamwain.config.json'), JSON.stringify(cfg, null, 2));
  if (schedule !== undefined) { mkdirSync(join(dir, '.teamwain'), { recursive: true }); writeFileSync(join(dir, '.teamwain', 'ai-schedule.json'), schedule); }
  return dir;
}
const fakeClient = (existing = []) => {
  const posted = [];
  return { posted, paginate: async () => existing, call: async (m, path, body) => { if (m === 'GET') throw Object.assign(new Error('Not Found'), { status: 404 }); posted.push({ m, path, body }); return {}; } };
};
const ev = (event, name = 'issues') => ({ env: { GITHUB_EVENT_NAME: name, GITHUB_REPOSITORY: 'acme/demo' }, readEvent: () => event, out: () => {}, now: new Date('2026-12-17T13:10:00Z') });
const opened = { action: 'opened', issue: { number: 3, author_association: 'OWNER', labels: [{ name: 'teamwain:idea' }] } };

describe('task ack', () => {
  test('a new idea: ONE comment with the time of the next run in the time zone of the project', async () => {
    const dir = project({ schedule: '{"minute": 17}' });
    const client = fakeClient();
    assert.equal(await run({ ...ev(opened), env: { ...ev(opened).env, TEAMWAIN_PROJECT_ROOT: dir }, client }), 0);
    assert.equal(client.posted.length, 1);
    assert.equal(client.posted[0].path, '/repos/acme/demo/issues/3/comments');
    assert.ok(client.posted[0].body.body.startsWith(ackMarker('intake')));
    assert.match(client.posted[0].body.body, /14:17/);
  });
  test('T102c: Claude asks: GitHub tells nobody about their own comments and Claude writes as the person, so a bot calls them, once per question', async () => {
    const asks = (comments) => ({ action: 'labeled', label: { name: 'teamwain:ceka-na-info' }, issue: { number: 3, comments, user: { login: 'acme' }, author_association: 'OWNER', labels: [{ name: 'teamwain:idea' }, { name: 'teamwain:ceka-na-info' }] } });
    for (const ai of [{ mode: 'chat-task' }, { mode: 'person-start' }]) {
      const dir = project({ ai }), written = [], client = { paginate: async () => written, call: async (m, path, body) => { written.push({ user: { type: 'Bot' }, body: body.body }); return {}; } }, go = (event) => run({ ...ev(event), env: { ...ev(event).env, TEAMWAIN_PROJECT_ROOT: dir }, client });
      for (const event of [asks(2), asks(2), asks(6)]) assert.equal(await go(event), 0);
      assert.deepEqual(written.map((c) => c.body.split('\n')[0]), [ackMarker('waits:2'), ackMarker('waits:6')], ai.mode); assert.match(written[0].body, /\n@acme \*\*This waits for you\.\*\*/);
    }
  });
  test('T102c: another plan after "change it" calls the person too (the label is there already), their own words are received, "the tasks are made" gets nothing', async () => {
    const dir = project({ ai: { mode: 'chat-task' }, schedule: '{"minute": 17}' }), file = join(dir, 'teamwain.config.json'), cfg = JSON.parse(readFile(dir, 'teamwain.config.json')); cfg.trust = { ...cfg.trust, actors: ['acme', 'jana'] }; writeFileSync(file, JSON.stringify(cfg));
    const issue = { number: 3, comments: 1, user: { login: 'jana' }, author_association: 'OWNER', labels: [{ name: 'teamwain:idea' }] }, waits = { ...issue, labels: [...issue.labels, { name: 'teamwain:ceka-na-info' }] }, written = [];
    const says = (id, body, on = waits) => ({ action: 'created', issue: on, comment: { id, body, user: { login: 'jana', type: 'User' }, author_association: 'OWNER' } }), plan = `${IDEA_ASK_MARK}\n<!-- teamwain-plan v1 -->\n**This is what we will build**`;
    const client = { paginate: async () => written, call: async (m, path, body) => { written.push({ user: { type: 'Bot' }, body: body.body }); return {}; } }, go = async (event, name = 'issue_comment') => { const at = written.length, e = ev(event, name); assert.equal(await run({ ...e, env: { ...e.env, TEAMWAIN_PROJECT_ROOT: dir }, client }), 0); return written.slice(at).map((c) => c.body.split('\n').slice(0, 2).join(' ')); };
    assert.deepEqual(await go(says(10, plan, issue)), [], 'the first plan comes before the label'); assert.match((await go({ action: 'labeled', label: { name: 'teamwain:ceka-na-info' }, issue: waits }, 'issues'))[0], /key:waits:1 --> @jana \*\*This waits for you/);
    assert.match((await go(says(11, 'Change it, the store sees it too')))[0], /key:comment:11 --> ✓/); const again = await go(says(12, plan)); assert.equal(again.length, 1); assert.match(again[0], /key:waits:c12 --> @jana \*\*This waits for you/); assert.deepEqual(await go(says(12, plan)), [], 'the same event again');
    assert.match((await go(says(13, 'Yes, build it')))[0], /key:comment:13 --> ✓/); assert.deepEqual(await go(says(14, `${IDEA_DONE_MARK}\nTasks: #4, #5`)), []);
  });
  test('T109: in a company the colleague who hides the membership is received too, when GitHub says they may write here; on the project of a person nobody is asked about', async () => {
    const dir = project({ schedule: '{"minute": 17}' }), company = { owner: { type: 'Organization' } }, idea = (who, repository = company) => ({ action: 'opened', repository, issue: { number: 3, user: { login: 'jana', type: 'User' }, author_association: who, labels: [{ name: 'teamwain:idea' }] } });
    const go = async (event, right, name = 'issues') => { const client = fakeClient(), asked = [], { call } = client; client.call = async (m, path, body) => { if (!/\/collaborators\//.test(path)) return call(m, path, body); asked.push(path); if (right instanceof Error) throw right; return { permission: right }; }; const e = ev(event, name); assert.equal(await run({ ...e, env: { ...e.env, TEAMWAIN_PROJECT_ROOT: dir }, client }), 0); assert.ok(asked.every((x) => x === '/repos/acme/demo/collaborators/jana/permission'), `${asked}`); return [client.posted.length, asked.length]; };
    assert.deepEqual(await go(idea('CONTRIBUTOR'), 'admin'), [1, 1]); assert.deepEqual(await go(idea('NONE'), 'write'), [1, 1]); assert.deepEqual(await go(idea('MEMBER'), 'read'), [1, 0], 'as before');
    for (const right of ['read', 'none', new Error('no answer')]) assert.deepEqual(await go(idea('CONTRIBUTOR'), right), [0, 1]); assert.deepEqual(await go(idea('CONTRIBUTOR', { owner: { type: 'User' } }), 'admin'), [0, 0]); assert.deepEqual(await go(idea('CONTRIBUTOR', undefined), 'admin'), [1, 1], 'the default is the company');
    const says = (type) => ({ action: 'created', repository: company, issue: { number: 3, user: { login: 'acme' }, labels: [{ name: 'teamwain:ceka-na-info' }] }, comment: { id: 9, body: 'Yes', user: { login: 'jana', type }, author_association: 'NONE' } }); assert.deepEqual(await go(says('User'), 'write', 'issue_comment'), [1, 1], 'the author of the comment is asked about, not the one of the idea'); assert.deepEqual(await go(says('Bot'), 'write', 'issue_comment'), [0, 0]);
  });
  test('T114: an idea or an answer of somebody whose words do not start work: no start is promised, the comment says who can do it', async () => {
    const dir = project({ schedule: '{"minute": 17}' }), file = join(dir, 'teamwain.config.json'), cfg = JSON.parse(readFile(dir, 'teamwain.config.json')), idea = (login, labels = ['teamwain:idea'], type = 'User') => ({ action: 'opened', issue: { number: 3, user: { login, type }, author_association: 'MEMBER', labels: labels.map((name) => ({ name })) } });
    const go = async (event, actors, name) => { cfg.trust = { ...cfg.trust, actors }; writeFileSync(file, JSON.stringify(cfg)); const client = fakeClient(), e = ev(event, name); assert.equal(await run({ ...e, env: { ...e.env, TEAMWAIN_PROJECT_ROOT: dir }, client }), 0); return client.posted[0].body.body; }, NOT = /will not start on this by itself[^]*only by petr_acme, jana\./, YES = /on it at 14:17|14:17/;
    assert.match(await go(idea('eva'), ['petr_acme', 'jana']), NOT); assert.match(await go(idea('Jana'), ['petr_acme', 'jana']), YES); assert.match(await go(idea('github-actions[bot]', undefined, 'Bot'), ['petr_acme']), YES, 'the first idea of the installation'); assert.match(await go(idea('eva', ['prompt:ready', 'prompt:pripraveno']), ['petr_acme', 'jana']), YES, 'a task has a rule of its own');
    const says = (login) => ({ action: 'created', issue: { number: 3, user: { login: 'jana' }, labels: [{ name: 'teamwain:idea' }, { name: 'teamwain:ceka-na-info' }] }, comment: { id: 9, body: 'Yes', user: { login, type: 'User' }, author_association: 'MEMBER' } }); assert.match(await go(says('eva'), ['petr_acme', 'jana'], 'issue_comment'), NOT); assert.match(await go(says('jana'), ['petr_acme', 'jana'], 'issue_comment'), YES);
  });
  test('T50f: created at night with `ai.window` 7-22: the comment names the morning run; without a window the old sentence', async () => {
    const night = { ...ev(opened), now: new Date('2026-12-17T02:16:00Z') }; // 03:16 in Prague
    const dir = project({ ai: { mode: 'chat-task', window: { from: 7, to: 22 } }, schedule: '{"minute": 24}' });
    const client = fakeClient();
    assert.equal(await run({ ...night, env: { ...night.env, TEAMWAIN_PROJECT_ROOT: dir }, client }), 0);
    assert.match(client.posted[0].body.body, /on it at 07:24 \(your time\)/);
    const open = project({ schedule: '{"minute": 24}' });
    const client2 = fakeClient();
    assert.equal(await run({ ...night, env: { ...night.env, TEAMWAIN_PROJECT_ROOT: open }, client: client2 }), 0);
    assert.match(client2.posted[0].body.body, /by 03:24 at the latest/);
  });
  test('no schedule file: "within an hour"; the second event of the same issue finds the comment of a bot and writes nothing (no spam)', async () => {
    const dir = project();
    const env = { ...ev(opened).env, TEAMWAIN_PROJECT_ROOT: dir };
    const first = fakeClient();
    await run({ ...ev(opened), env, client: first });
    assert.match(first.posted[0].body.body, /(within the hour|do hodiny)/);
    const again = fakeClient([{ user: { type: 'Bot' }, body: first.posted[0].body.body }]);
    assert.equal(await run({ ...ev({ ...opened, action: 'labeled', label: { name: 'teamwain:idea' } }), env, client: again }), 0);
    assert.equal(again.posted.length, 0);
    // a marker pasted by a person is not a dedupe
    const human = fakeClient([{ user: { type: 'User' }, body: first.posted[0].body.body }]);
    await run({ ...ev(opened), env, client: human });
    assert.equal(human.posted.length, 1);
  });
  test('a project without chat-task gets nothing; a refused write is a warning, not a red run', async () => {
    const plain = project({ ai: null });
    const client = fakeClient();
    assert.equal(await run({ ...ev(opened), env: { ...ev(opened).env, TEAMWAIN_PROJECT_ROOT: plain }, client }), 0);
    assert.equal(client.posted.length, 0);
    const lines = [];
    const refusing = { paginate: async () => { throw new Error('403'); }, call: async () => {} };
    const dir = project();
    assert.equal(await run({ ...ev(opened), env: { ...ev(opened).env, TEAMWAIN_PROJECT_ROOT: dir }, client: refusing, out: (l) => lines.push(l) }), 0);
    assert.match(lines.join('\n'), /::warning::ack: nothing was written/);
  });
  test('a repository other than the config is refused (exit 2)', async () => {
    const dir = project();
    assert.equal(await run({ ...ev(opened), env: { ...ev(opened).env, GITHUB_REPOSITORY: 'evil/other', TEAMWAIN_PROJECT_ROOT: dir }, client: fakeClient() }), 2);
  });
});
