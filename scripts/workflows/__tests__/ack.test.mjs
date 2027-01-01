// T50d (#529): `teamwain-ack.yml` + its caller `ack.yml` (safety rules pinned as text) and the task `ack` (scripts/workflows/ack.mjs) against a FAKE GitHub API. The pure decisions are in core/dispatch/__tests__/ack.test.mjs.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { TASKS, resolveTask } from '../run-task.mjs';
import { run } from '../ack.mjs';
import { runInit, starterConfig } from '../../../core/init/init.mjs';
import { buildPlan } from '../../../core/init/plan.mjs';
import { parseProjectConfig } from '../../../core/config/index.mjs';
import { read as readFile, tmp, tree } from '../../../core/init/__tests__/helpers.mjs';
import { IDEA_ASK_MARK, IDEA_DONE_MARK, LISTENS_MARK } from '#core/human/constants.mjs';
import { ackDecision, ackMarker } from '../../../core/dispatch/ack.mjs';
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
    assert.doesNotMatch(stripComments(tplText), /pull_request(?:_\w+)?:/); // no trigger; the gate only reads that a comment is not under a PR
  });
  test('the caller passes exactly the inputs of the workflow, pinned to the ONE ref placeholder, with no secrets', () => {
    assert.equal(tpl.jobs.ack.uses, 'teamwain/teamwain/.github/workflows/teamwain-lib-ack.yml@__TEAMWAIN_REF__');
    assert.deepEqual(Object.keys(tpl.jobs.ack.with).sort(), Object.keys(parse(wf).on.workflow_call.inputs).sort());
    assert.equal(tpl.jobs.ack.secrets, undefined);
  });
});

/** The condition of a job as GitHub reads it, for the few functions it uses (they ignore the case of letters). */
function condition(text) {
  const low = (x) => String(x ?? '').toLowerCase(), read = (o, path) => path.split('.').reduce((x, k) => (k === '*' ? x ?? [] : Array.isArray(x) ? x.map((y) => y?.[k]) : x?.[k]), o);
  const js = text.replace(/github(?:\.(?:\w+|\*))+/g, (p) => `read(github, '${p.slice(7)}')`);
  const run = new Function('github', 'read', 'contains', 'startsWith', 'fromJSON', `return Boolean(${js});`);
  return (eventName, event) => run({ event_name: eventName, event }, read, (list, x) => (Array.isArray(list) ? list.some((y) => low(y) === low(x)) : low(list).includes(low(x))), (x, start) => low(x).startsWith(low(start)), JSON.parse);
}

describe('T152 (#1338): only an event the workflow answers starts a job', () => {
  const gate = condition(tpl.jobs.ack.if), PERSON = { login: 'jana', type: 'User' }, BOT = { login: 'x[bot]', type: 'Bot' };
  const LABELS = ['prompt', 'prompt:navrh', 'prompt:draft', 'prompt:pripraveno', 'prompt:ready', 'prompt:bezi', 'prompt:review', 'prompt:slouceno', 'prompt:ve-fronte', 'teamwain:idea', 'teamwain:ceka-na-info', 'teamwain:help', 'bug'];
  const issue = (labels, over = {}) => ({ number: 5, comments: 1, author_association: 'OWNER', user: PERSON, labels: labels.map((name) => ({ name })), ...over });
  const same = (name, event) => { const answered = ['prompt:pripraveno', 'prompt:ready'].some((readyLabel) => ackDecision({ eventName: name, event, readyLabel, proven: true })); assert.equal(gate(name, event), answered, JSON.stringify([name, event])); return answered; };
  test('exactly the events `ackDecision` answers, one by one', () => {
    let yes = 0, all = 0; const count = (x) => { all += 1; if (x) yes += 1; };
    for (const label of LABELS) for (const action of ['opened', 'labeled']) count(same('issues', { action, issue: issue([label]), ...(action === 'labeled' ? { label: { name: label } } : {}) }));
    const words = ['Ano, postavit', 'ano', '1: jen vedoucí', 'Ano, postavit\n[01234567]', '<!-- teamwain-idea v1 ask -->\nx', '<!-- teamwain-idea v1 done -->\nx', ''];
    for (const labels of [['teamwain:idea', 'teamwain:ceka-na-info'], ['prompt', 'prompt:bezi', 'teamwain:ceka-na-info'], ['teamwain:idea'], ['prompt', 'prompt:pripraveno'], []]) for (const user of [PERSON, BOT]) for (const body of words) for (const over of [{}, { pull_request: {} }]) count(same('issue_comment', { action: 'created', issue: issue(labels, over), comment: { id: 9, user, author_association: 'NONE', body } }));
    assert.deepEqual([yes, all], [19, 166]);
  });
  test('no answer of a person is lost: written by hand, or through the wizard', () => {
    for (const comment of [{ id: 9, user: PERSON, body: 'Ano' }, { id: 9, user: PERSON, body: 'Ano, postavit\n[01234567]', performed_via_github_app: { id: 1 } }]) assert.equal(gate('issue_comment', { action: 'created', issue: issue(['teamwain:idea', 'teamwain:ceka-na-info']), comment }), true);
  });
  test('five new steps: five labels `prompt` and five of a draft cost nothing', () => {
    for (const label of ['prompt', 'prompt:navrh']) assert.equal(gate('issues', { action: 'labeled', label: { name: label }, issue: issue(['prompt', 'prompt:pripraveno']) }), false);
  });
  test('T281 (#1642): one event = at most one job; the condition stands on the job that writes', () => { assert.deepEqual(Object.keys(tpl.jobs), ['ack']); assert.equal(tpl.jobs.ack.needs, undefined); assert.doesNotMatch(tpl.jobs.ack.if, /always\(|cancelled\(|failure\(/); });
  test('T281: before the installation (no config yet) the task writes nothing and stays green', async () => {
    const lines = [];
    assert.equal(await run({ env: { GITHUB_WORKSPACE: mkdtempSync(join(tmpdir(), 'ack-none-')) }, client: { call: () => assert.fail('no call') }, out: (l) => lines.push(l) }), 0);
    assert.match(lines.join('\n'), /not installed here yet/);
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

describe('CH12: a step of an idea whose run is at work', () => {
  const step = (body) => ({ action: 'labeled', label: { name: 'prompt:ready' }, issue: { number: 5, author_association: 'OWNER', labels: [{ name: 'prompt:ready' }], body } }), OF = 'x\n<!-- teamwain-idea-source: #4 -->';
  const by = (login, mark) => ({ user: { login, type: 'User' }, created_at: '2026-12-17T13:02:00Z', body: `${mark}\nplan\n${LISTENS_MARK}\nx` });
  const said = async (body, idea, over = {}) => {
    const dir = project({ schedule: '{"minute": 57}' }), file = join(dir, 'teamwain.config.json'), cfg = JSON.parse(readFile(dir, 'teamwain.config.json')); cfg.trust.actors = ['jana']; writeFileSync(file, JSON.stringify(cfg)); const client = fakeClient(), asked = [], get = client.call;
    client.call = async (m, path, b) => (m === 'GET' && path.endsWith('/issues/4') ? { number: 4 } : get(m, path, b)); client.paginate = async (path) => { asked.push(path); if (!path.includes('/issues/4/')) return []; if (!idea) throw new Error('500'); return idea; };
    const { name, ...rest } = over, e = ev(step(body), name); assert.equal(await run({ ...e, ...rest, env: { ...e.env, TEAMWAIN_PROJECT_ROOT: dir }, client }), 0); return { text: client.posted[0].body.body, asked };
  };
  test('it says that Claude is at work and sends nobody to press anything', async () => { const { text } = await said(OF, [by('jana', IDEA_ASK_MARK)]); assert.match(text, /is working on your app right now/); assert.doesNotMatch(text, /claude\.ai|\d\d:\d\d/); });
  test('otherwise the time of the next run as before: no idea behind it, a stranger asked, GitHub does not answer, the time is over', async () => {
    for (const [body, idea, over] of [['x', [by('jana', IDEA_ASK_MARK)]], [OF, [by('eve', IDEA_ASK_MARK)]], [OF, null], [OF, []], [OF, [by('jana', IDEA_ASK_MARK)], { now: new Date('2026-12-17T14:10:00Z') }]]) assert.match((await said(body, idea, over)).text, /claude\.ai\/code\/routines/);
    const answer = { action: 'created', issue: { ...step(OF).issue, labels: [{ name: 'teamwain:ceka-na-info' }] }, comment: { id: 9, user: { login: 'jana', type: 'User' }, author_association: 'OWNER', body: 'ano' } };
    assert.doesNotMatch((await said(OF, [by('jana', IDEA_ASK_MARK)], { readEvent: () => answer, name: 'issue_comment' })).text, /is working on your app/, 'an answer in a task waits for another role');
    assert.equal((await said('x', [])).asked.length, 1, 'a task without an idea costs no other question');
  });
});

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
  test('CH8: one question = one call, though GitHub reports it twice (the comment and the label); after the answer nobody is called, another plan calls again', async () => {
    const dir = project({ ai: { mode: 'chat-task' }, schedule: '{"minute": 17}' }), all = [], labels = [{ name: 'teamwain:idea' }, { name: 'teamwain:ceka-na-info' }];
    const issue = () => ({ number: 3, comments: all.length, user: { login: 'acme' }, author_association: 'OWNER', labels }), client = { paginate: async () => all, call: async (m, path, body) => { all.push({ user: { login: 'github-actions[bot]', type: 'Bot' }, body: body.body }); return {}; } };
    const says = (id, body) => { const c = { id, body, user: { login: 'acme', type: 'User' }, author_association: 'OWNER', created_at: 'a', updated_at: 'a' }; all.push(c); return [{ action: 'created', issue: issue(), comment: c }, 'issue_comment']; }, label = () => [{ action: 'labeled', label: { name: 'teamwain:ceka-na-info' }, issue: issue() }, 'issues'];
    const go = async ([event, name]) => { const e = ev(event, name); assert.equal(await run({ ...e, env: { ...e.env, TEAMWAIN_PROJECT_ROOT: dir }, client }), 0); return all.filter((c) => /key:waits:/.test(c.body)).length; }, plan = `${IDEA_ASK_MARK}\nthe plan`;
    const first = says(10, plan), marked = label(); assert.equal(await go(first), 1); assert.equal(await go(marked), 1, 'the label of the same question');
    const again = says(11, plan), late = label(); says(12, 'Yes, build it'); assert.equal(await go(again), 1, 'answered before the run came to it'); assert.equal(await go(late), 1);
    assert.equal(await go(says(13, plan)), 2, 'another plan');
    const stranger = (body) => all.push({ user: { login: 'stranger', type: 'User' }, body, created_at: 'a', updated_at: 'a' }), fake = '<!-- teamwain-ack v1 key:waits:9 -->', quiet = says(14, plan); stranger(fake); stranger('nice idea!'); stranger('Yes, build it');
    assert.equal(await go(quiet), 4, 'a stranger silences nothing: one more real call beside the fake one');
    const signed = says(15, plan); all.push({ user: { login: 'acme', type: 'User' }, created_at: 'a', updated_at: 'a', body: 'I am looking at the files.\n\n---\n_Generated by [Claude Code](https://claude.ai/code)_' }); assert.equal(await go(signed), 5, 'the AI writes under the name of the owner: that is no answer');
    says(16, 'Yes, build it'); all.push({ user: { login: 'helper[bot]', type: 'Bot' }, body: plan }); assert.equal(await go(label()), 6, 'a question of a robot after an answered one');
  });
  test('T154: an answer while the task that asked still listens: no time and no link; hours later, or to a task of an older version, the next run is named', async () => {
    const dir = project({ schedule: '{"minute": 17}' }), file = join(dir, 'teamwain.config.json'), cfg = JSON.parse(readFile(dir, 'teamwain.config.json')); cfg.trust = { ...cfg.trust, actors: ['jana'] }; writeFileSync(file, JSON.stringify(cfg));
    const event = { action: 'created', issue: { number: 3, state: 'open', user: { login: 'jana' }, author_association: 'OWNER', labels: [{ name: 'teamwain:idea' }, { name: 'teamwain:ceka-na-info' }] }, comment: { id: 20, body: 'Yes, build it', user: { login: 'jana', type: 'User' }, author_association: 'OWNER' } };
    const go = async (at, minute, mark = `${LISTENS_MARK}\n`) => { writeFileSync(join(dir, '.teamwain', 'ai-schedule.json'), JSON.stringify({ minute })); const client = fakeClient([{ user: { login: 'jana', type: 'User' }, created_at: at, body: `${IDEA_ASK_MARK}\nWho will see it?\n${mark}I am waiting.` }, { ...event.comment, created_at: '2026-12-17T13:09:30Z' }]), e = ev(event, 'issue_comment'); assert.equal(await run({ ...e, env: { ...e.env, TEAMWAIN_PROJECT_ROOT: dir }, client }), 0); return client.posted[0].body.body; };
    assert.doesNotMatch(await go('2026-12-17T13:05:00Z', 40), /Run now|\d\d:\d\d/); // it is 13:10, the task listens until 13:30
    for (const [at, minute, next, mark] of [['2026-12-17T12:25:00Z', 17, /14:17/], ['2026-12-17T09:05:00Z', 40, /14:40/], ['2026-12-17T13:05:00Z', 40, /14:40/, '']]) assert.match(await go(at, minute, mark), next, at);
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
    assert.match(first.posted[0].body.body, /(usually starts on it within an hour|obvykle do hodiny)/);
    const again = fakeClient([{ user: { type: 'Bot' }, body: first.posted[0].body.body }]);
    assert.equal(await run({ ...ev({ ...opened, action: 'labeled', label: { name: 'teamwain:idea' } }), env, client: again }), 0);
    assert.equal(again.posted.length, 0);
    // a marker pasted by a person is not a dedupe
    const human = fakeClient([{ user: { type: 'User' }, body: first.posted[0].body.body }]);
    await run({ ...ev(opened), env, client: human });
    assert.equal(human.posted.length, 1);
  });
  test('T213: the message an installation with a personal token wrote (the login of somebody from `trust.actors`) is not written again; the copy of a stranger does not silence it', async () => {
    for (const mode of ['chat-task', 'person-start']) {
      const dir = project({ ai: { mode } }), cfg = JSON.parse(readFile(dir, 'teamwain.config.json'));
      writeFileSync(join(dir, 'teamwain.config.json'), JSON.stringify({ ...cfg, trust: { ...cfg.trust, actors: ['Jana'] } }));
      const event = { action: 'labeled', label: { name: 'teamwain:idea' }, sender: { login: 'jana', type: 'User' }, issue: { ...opened.issue, user: { login: 'jana', type: 'User' } } };
      for (const [login, count] of [['jana', 0], ['stranger', 1]]) {
        const client = fakeClient([{ user: { login, type: 'User' }, body: `${ackMarker('intake')}\nx` }]);
        assert.equal(await run({ ...ev(event), env: { ...ev(event).env, TEAMWAIN_PROJECT_ROOT: dir }, client }), 0);
        assert.equal(client.posted.length, count, `${mode} ${login}`);
      }
    }
  });
  test('CH30: words of a trusted person under an open change get the time; words of an AI, thanks and a change nobody repairs any more do not', async () => {
    const dir = project({ schedule: '{"minute": 57}' }), cfg = JSON.parse(readFile(dir, 'teamwain.config.json')); cfg.trust.actors = ['jana']; writeFileSync(join(dir, 'teamwain.config.json'), JSON.stringify(cfg));
    const go = async (comment, labels = []) => { const client = fakeClient(), e = ev({ action: 'created', issue: { number: 22, state: 'open', labels, pull_request: {} }, comment: { id: 5, body: 'Oprav: písmo je moc malé.', user: { login: 'jana', type: 'User' }, author_association: 'OWNER', performed_via_github_app: null, ...comment } }, 'issue_comment'); assert.equal(await run({ ...e, env: { ...e.env, TEAMWAIN_PROJECT_ROOT: dir }, client }), 0); return client.posted.map((x) => x.body.body); };
    const [body, more] = await go({}); assert.equal(more, undefined); assert.ok(body.startsWith(`${ackMarker('comment:5')}\n`)); assert.match(body, /:57/);
    for (const x of [await go({ performed_via_github_app: { id: 1 } }), await go({ body: 'Děkuji' }), await go({ body: 'Zatím neschvaluji. Oprav písmo.' }), await go({ user: { login: 'cizi', type: 'User' } }), await go({}, [{ name: 'opravar-2' }]), await go({}, [{ name: 'needs-human' }])]) assert.deepEqual(x, []);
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
