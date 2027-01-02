// T10g2 (#264): `teamwain-help.yml` + its caller `help.yml` (safety rules pinned as text) and the task `help` (scripts/workflows/help.mjs) against a FAKE GitHub API:
// the plan create / update / close, one comment, redaction before anything is written, bot-only markers. The logic of the texts is tested in core/human/__tests__.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { parse } from 'yaml';
import { TASKS, resolveTask } from '../run-task.mjs';
import { run } from '../help.mjs';
import { runInit } from '../../../core/init/init.mjs';
import { read as readFile, tmp, tree } from '../../../core/init/__tests__/helpers.mjs';
import { EXPLAIN_MARKER, FAILURE_LABEL, HELP_LABEL, HELP_MARKER } from '../../../core/human/constants.mjs';
import { TEMPLATE_DIR, WF_DIR, read, stripComments, templateFiles } from './wf-helpers.mjs';

const wf = read(join(WF_DIR, 'teamwain-lib-help.yml'));
const code = stripComments(wf);
const tplText = read(join(TEMPLATE_DIR, 'help.yml'));
const tpl = parse(tplText);

describe('reusable workflow', () => {
  test('workflow_call only, nothing granted at the top, two jobs, no PR trigger, no secrets at all', () => {
    assert.match(code, /^on:\n {2}workflow_call:/m);
    assert.deepEqual(Object.keys(parse(wf).on), ['workflow_call']);
    assert.doesNotMatch(code, /secrets:/);
    assert.match(code, /^permissions: \{\}$/m);
    assert.deepEqual(Object.keys(parse(wf).jobs), ['help', 'explain']);
  });
  test('each job grants exactly actions read + contents read + issues write', () => {
    for (const [id, job] of Object.entries(parse(wf).jobs)) assert.deepEqual(job.permissions, { actions: 'read', contents: 'read', issues: 'write' }, id);
    assert.deepEqual(tpl.jobs.help.permissions, { actions: 'read', contents: 'read', issues: 'write' });
  });
  test('help: only a NEW issue with the help label of this repository; explain: only a finished run of the default branch of this repository, never a pull request or a fork', () => {
    const { help, explain } = parse(wf).jobs;
    assert.match(help.if, /github\.event_name == 'issues' && github\.event\.action == 'opened' && github\.repository == inputs\.repo/);
    assert.match(help.if, new RegExp(`contains\\(github\\.event\\.issue\\.labels\\.\\*\\.name, '${HELP_LABEL}'\\)`));
    assert.match(help.if, /fork == false/);
    for (const frag of ["github.event_name == 'workflow_run'", 'github.repository == inputs.repo', 'workflow_run.head_repository.full_name == github.repository', 'workflow_run.head_branch == inputs.default-branch', "workflow_run.event != 'pull_request'", 'fork == false']) assert.ok(explain.if.includes(frag), frag);
    for (const j of [help, explain]) assert.match(j['runs-on'], /fromJSON\(inputs\.runs-on-hosted\)/);
  });
  test('the checkout is the default branch without credentials; nothing of the event is interpolated into the task; the only token is the one of the workflow', () => {
    assert.equal([...code.matchAll(/actions\/checkout@[0-9a-f]{40}\n {8}with:\n {10}ref: \$\{\{ inputs\.default-branch \}\}\n {10}persist-credentials: false/g)].length, 2);
    assert.deepEqual([...code.matchAll(/\$\{\{ ?(github\.token|secrets\.[A-Z_]+) ?\}\}/g)].map((m) => m[1]), ['github.token', 'github.token']);
    assert.doesNotMatch(code, /^ {6}- run:|^ {8}run:/m, 'no shell step at all');
    assert.doesNotMatch(code, /args:.*\$\{\{/, 'the arguments of the task are fixed text');
    assert.deepEqual([...code.matchAll(/args: (--mode=[a-z]+)/g)].map((m) => m[1]), ['--mode=help', '--mode=explain']);
  });
  test('the task is on the allowlist of run-task and accepts the two fixed modes', () => {
    assert.equal(TASKS.help, 'scripts/workflows/help.mjs');
    assert.equal(resolveTask('help', ['--mode=help']).ok, true);
    assert.equal(resolveTask('help', ['--mode=explain']).ok, true);
  });
});

describe('caller template', () => {
  test('triggers: an opened issue and a finished workflow run; no pull_request; concurrency without cancelling', () => {
    assert.deepEqual(Object.keys(tpl.on).sort(), ['issues', 'workflow_run']);
    assert.deepEqual(tpl.on.issues.types, ['opened']);
    assert.deepEqual(tpl.on.workflow_run.types, ['completed']);
    assert.equal(tpl.concurrency['cancel-in-progress'], false);
    assert.doesNotMatch(stripComments(tplText), /pull_request/);
  });
  test('the watched workflows are display names of the templates of this repository (a renamed template would silently stop the explanation)', () => {
    const names = new Set(templateFiles().map((f) => /^name: (.+)$/m.exec(read(join(TEMPLATE_DIR, f)))?.[1]?.trim()));
    for (const n of tpl.on.workflow_run.workflows) assert.ok(names.has(n), n);
  });
  test('the caller passes exactly the inputs of the workflow, pinned to the ONE ref placeholder, with no secrets', () => {
    assert.equal(tpl.jobs.help.uses, 'teamwain/teamwain/.github/workflows/teamwain-lib-help.yml@__TEAMWAIN_REF__');
    assert.deepEqual(Object.keys(tpl.jobs.help.with).sort(), Object.keys(parse(wf).on.workflow_call.inputs).sort());
    assert.equal(tpl.jobs.help.secrets, undefined);
  });
});

describe('init installs it with the issue form', () => {
  test('workflow rendered without a placeholder; the form lands in .github/ISSUE_TEMPLATE/ and carries the help label', () => {
    const dir = tmp();
    const r = runInit({ dir, repo: 'acme/demo', teamwainDir: '/srv/pin', ref: 'v1.2.3' });
    assert.equal(r.code, 0, r.lines.join('\n'));
    const files = tree(dir);
    assert.ok(files.includes('.github/workflows/help.yml') && files.includes('.github/ISSUE_TEMPLATE/help.yml'));
    const text = readFile(dir, '.github/workflows/help.yml');
    assert.doesNotMatch(text, /__[A-Z_]+__/);
    assert.match(text, /teamwain-lib-help\.yml@v1\.2\.3/);
    assert.deepEqual(parse(readFile(dir, '.github/ISSUE_TEMPLATE/help.yml')).labels, [HELP_LABEL]);
  });
});

// ---- the task against a fake GitHub ---------------------------------------------------------------------------------------------------------------------------------------------------------------------
const TOKEN = `ghp_${'a1B2'.repeat(9)}`; // built at run time: the secret scan of the tree must not find a literal token in this file
const bot = { type: 'Bot', login: 'github-actions[bot]' };
const human = { type: 'User', login: 'someone' };

function fakeGh({ runs = [], jobs = {}, logs = {}, issues = [], comments = {}, labels = [], writeFails = false } = {}) {
  const st = { calls: [], issues: issues.map((i) => ({ ...i })), comments: structuredClone(comments), labels: [...labels], next: 100 };
  const body = (b) => JSON.stringify(b ?? '');
  const call = async (method, path, b) => {
    st.calls.push({ method, path, body: b });
    if (writeFails && method !== 'GET') { const e = new Error(`${method} ${path} → HTTP 403: nope`); e.status = 403; throw e; }
    let m;
    if (method === 'GET' && path.startsWith('/repos/acme/demo/actions/runs?')) return { workflow_runs: runs };
    if (method === 'GET' && (m = /\/actions\/runs\/(\d+)$/.exec(path))) { const r = runs.find((x) => String(x.id) === m[1]); if (r) return r; const e = new Error('404'); e.status = 404; throw e; }
    if (method === 'GET' && (m = /\/actions\/workflows\/(\d+)\/runs\?/.exec(path))) return { workflow_runs: runs.filter((x) => String(x.workflow_id) === m[1]) };
    if (method === 'GET' && (m = /\/actions\/runs\/(\d+)\/jobs/.exec(path))) return { jobs: jobs[m[1]] ?? [] };
    if (method === 'GET' && (m = /\/actions\/jobs\/(\d+)\/logs/.exec(path))) { if (logs[m[1]] === undefined) { const e = new Error('gone'); e.status = 410; throw e; } return logs[m[1]]; }
    if (method === 'GET' && (m = /\/labels\/([^/]+)$/.exec(path))) { if (st.labels.includes(decodeURIComponent(m[1]))) return {}; const e = new Error('404'); e.status = 404; throw e; }
    if (method === 'POST' && path.endsWith('/labels')) { st.labels.push(b.name); return {}; }
    if (method === 'POST' && path.endsWith('/issues')) { const n = st.next++; st.issues.push({ number: n, state: 'open', user: bot, labels: b.labels.map((name) => ({ name })), title: b.title, body: b.body }); return { number: n }; }
    if (method === 'POST' && (m = /\/issues\/(\d+)\/comments$/.exec(path))) { (st.comments[m[1]] ??= []).push({ id: st.next++, user: bot, body: b.body }); return {}; }
    if (method === 'PATCH' && (m = /\/issues\/comments\/(\d+)$/.exec(path))) { for (const l of Object.values(st.comments)) { const c = l.find((x) => String(x.id) === m[1]); if (c) c.body = b.body; } return {}; }
    if (method === 'PATCH' && (m = /\/issues\/(\d+)$/.exec(path))) { Object.assign(st.issues.find((i) => String(i.number) === m[1]), b); return {}; }
    throw new Error(`unexpected ${method} ${path} ${body(b)}`);
  };
  const paginate = async (path) => {
    let m;
    if ((m = /\/issues\/(\d+)\/comments$/.exec(path))) return st.comments[m[1]] ?? [];
    if (/\/issues\?state=open&labels=/.test(path)) return st.issues.filter((i) => i.state === 'open' && i.labels.some((l) => path.includes(encodeURIComponent(l.name))));
    throw new Error(`unexpected paginate ${path}`);
  };
  return { call, paginate, st, writes: () => st.calls.filter((c) => c.method !== 'GET') };
}

const dir = tmp();
assert.equal(runInit({ dir, repo: 'acme/demo', teamwainDir: '/srv/pin', ref: 'v1.2.3' }).code, 0);
const go = async (mode, event, client) => { const out = []; const code = await run({ argv: [`--mode=${mode}`], env: { GITHUB_WORKSPACE: dir, GITHUB_REPOSITORY: 'acme/demo', GITHUB_TOKEN: 'x' }, client, out: (l) => out.push(l), readEvent: () => event }); return { code, out }; };
const failedJobs = [{ id: 7, name: 'deploy', conclusion: 'failure', steps: [{ name: 'Set up', conclusion: 'success' }, { name: 'Push', conclusion: 'failure' }] }];
const LOG = `2026-12-13T10:00:00.0000000Z start\n2026-12-13T10:00:01.0000000Z GITHUB_TOKEN=${TOKEN}\n2026-12-13T10:00:02.0000000Z Error: Unable to resolve action teamwain/teamwain@v9, unable to find version v9\n`;
const wr = (o = {}) => ({ workflow_run: { id: 11, name: 'Deploy window', conclusion: 'failure', head_branch: 'main', event: 'push', html_url: 'https://github.com/acme/demo/actions/runs/11', head_repository: { full_name: 'acme/demo' }, ...o } });
const issueEvent = (o = {}) => ({ issue: { number: 5, labels: [{ name: HELP_LABEL }], ...o } });

describe('task help --mode=help', () => {
  test('one comment: a known cause in plain words, the log tail redacted; the token never reaches a write', async () => {
    const gh = fakeGh({ runs: [{ id: 11, html_url: 'https://github.com/acme/demo/actions/runs/11' }], jobs: { 11: failedJobs }, logs: { 7: LOG } });
    const r = await go('help', issueEvent(), gh);
    assert.equal(r.code, 0, r.out.join('\n'));
    const w = gh.writes();
    assert.equal(w.length, 1);
    assert.equal(w[0].path, '/repos/acme/demo/issues/5/comments');
    assert.ok(w[0].body.body.includes(HELP_MARKER));
    assert.match(w[0].body.body, /version/i);
    assert.ok(!JSON.stringify(gh.st.calls).includes(TOKEN) && !r.out.join('\n').includes(TOKEN), 'no token anywhere');
    assert.ok(w[0].body.body.includes('[redacted]'));
  });
  test('a second run rewrites the bot comment instead of adding one; a comment of a person with the marker is not touched', async () => {
    const gh = fakeGh({ runs: [{ id: 11 }], jobs: { 11: failedJobs }, logs: { 7: LOG }, comments: { 5: [{ id: 1, user: human, body: HELP_MARKER }, { id: 2, user: bot, body: HELP_MARKER }] } });
    await go('help', issueEvent(), gh);
    assert.deepEqual(gh.writes().map((c) => `${c.method} ${c.path}`), ['PATCH /repos/acme/demo/issues/comments/2']);
  });
  test('no failed run: an honest comment; an issue without the label or a pull request: nothing is written', async () => {
    const none = fakeGh();
    assert.equal((await go('help', issueEvent(), none)).code, 0);
    assert.equal(none.writes().length, 1);
    for (const ev of [issueEvent({ labels: [{ name: 'bug' }] }), issueEvent({ pull_request: {} })]) { const g = fakeGh(); await go('help', ev, g); assert.equal(g.writes().length, 0); }
  });
  test('an unreadable log still gives where it failed; a write refused by GitHub is a warning, not a red run', async () => {
    const g = fakeGh({ runs: [{ id: 11 }], jobs: { 11: failedJobs } });
    await go('help', issueEvent(), g);
    assert.match(g.writes()[0].body.body, /Push/);
    const refused = await go('help', issueEvent(), fakeGh({ writeFails: true }));
    assert.equal(refused.code, 0);
    assert.ok(refused.out.some((l) => l.startsWith('::warning::help:')));
  });
});

describe('task help --mode=explain', () => {
  test('a failure creates ONE issue (label created first); a second failing workflow updates it; a re-run of the same workflow keeps one row', async () => {
    const gh = fakeGh({ jobs: { 11: failedJobs, 12: failedJobs }, logs: { 7: LOG } });
    await go('explain', wr(), gh);
    assert.deepEqual(gh.writes().map((c) => `${c.method} ${c.path}`), ['POST /repos/acme/demo/labels', 'POST /repos/acme/demo/issues']);
    assert.ok(gh.st.issues[0].body.includes(EXPLAIN_MARKER));
    assert.ok(!JSON.stringify(gh.st.calls).includes(TOKEN));
    await go('explain', wr({ id: 12, name: 'Deploy functions' }), gh);
    await go('explain', wr({ id: 13, name: 'Deploy window' }), gh);
    assert.equal(gh.st.issues.length, 1);
    const body = gh.st.issues[0].body;
    assert.equal((body.match(/^#### /gm) ?? []).length, 2);
  });
  test('when every tracked workflow passes the issue is closed with a comment; a success of an unknown workflow changes nothing', async () => {
    const gh = fakeGh({ jobs: { 11: failedJobs }, logs: { 7: LOG } });
    await go('explain', wr(), gh);
    const before = gh.writes().length;
    await go('explain', wr({ id: 20, name: 'Something else', conclusion: 'success' }), gh);
    assert.equal(gh.writes().length, before);
    await go('explain', wr({ id: 21, conclusion: 'success' }), gh);
    assert.equal(gh.st.issues[0].state, 'closed');
    assert.equal(gh.st.comments[gh.st.issues[0].number].length, 1);
  });
  test('only the default branch of this repository, never a pull request, a fork or a cancelled run; an issue of a person with the marker is not adopted', async () => {
    for (const o of [{ head_branch: 'feature' }, { event: 'pull_request' }, { head_repository: { full_name: 'evil/demo' } }, { conclusion: 'cancelled' }]) { const g = fakeGh({ jobs: { 11: failedJobs } }); assert.equal((await go('explain', wr(o), g)).code, 0); assert.equal(g.writes().length, 0, JSON.stringify(o)); }
    const g = fakeGh({ jobs: { 11: failedJobs }, issues: [{ number: 3, state: 'open', user: human, labels: [{ name: FAILURE_LABEL }], body: EXPLAIN_MARKER }], labels: [FAILURE_LABEL] });
    await go('explain', wr(), g);
    assert.ok(g.writes().some((c) => c.method === 'POST' && c.path.endsWith('/issues')), 'a new issue, the foreign one stays');
  });
  test('hostile names from the run cannot break the markdown or the hidden state', async () => {
    const gh = fakeGh({ jobs: { 11: [{ id: 7, name: 'x --> <script>', conclusion: 'failure', steps: [] }] }, logs: { 7: 'boom' } });
    await go('explain', wr({ name: '`--> </details> [x](javascript:alert(1))' }), gh);
    const body = gh.st.issues[0].body;
    assert.doesNotMatch(body, /<script>|\]\(javascript/);
    assert.equal(body.split('-->').length - 1, 2, 'only the two markers close a comment');
  });
});

describe('input errors', () => {
  test('a bad mode, a repository mismatch and a missing token are exit 2', async () => {
    const out = [];
    assert.equal(await run({ argv: ['--mode=other'], env: {}, out: (l) => out.push(l) }), 2);
    assert.equal(await run({ argv: ['--mode=help'], env: { GITHUB_WORKSPACE: dir, GITHUB_REPOSITORY: 'x/y' }, readEvent: () => ({}), out: (l) => out.push(l) }), 2);
    assert.equal(await run({ argv: ['--mode=help'], env: { GITHUB_WORKSPACE: dir, GITHUB_REPOSITORY: 'acme/demo' }, readEvent: () => ({}), out: (l) => out.push(l) }), 2);
    assert.ok(out.every((l) => l.startsWith('::error::help:')));
  });
});

describe('T107 (#1235): a good run starts no runner, the night closes the issue', () => {
  const at = (id, workflow_id, conclusion, o = {}) => ({ id, workflow_id, conclusion, head_branch: 'main', event: 'push', html_url: `https://github.com/acme/demo/actions/runs/${id}`, ...o });
  const failing = async (runs) => {
    const known = []; // the runs of the time after the failures are added afterwards: a failure itself drops settled rows
    const gh = fakeGh({ runs: known, jobs: { 11: failedJobs, 21: failedJobs }, labels: [FAILURE_LABEL] });
    await go('explain', wr(), gh);
    await go('explain', wr({ id: 21, name: 'Deploy hosting' }), gh);
    known.push(...runs);
    assert.ok(gh.st.issues[0].body.includes('#### Deploy window') && gh.st.issues[0].body.includes('#### Deploy hosting'));
    gh.st.calls.length = 0;
    return gh;
  };
  test('the job explain asks for the conclusion `failure` only; the nightly step is the one that settles, only in a project with help.yml and only on the schedule', () => {
    const cond = parse(wf).jobs.explain.if;
    assert.match(cond, /workflow_run\.conclusion == 'failure' \}\}$/);
    assert.doesNotMatch(cond, /'success'/);
    const night = parse(read(join(WF_DIR, 'teamwain-lib-night-summary.yml'))).jobs.summary;
    const step = night.steps.at(-1);
    assert.deepEqual(step.with, { task: 'help', args: '--mode=settle' });
    assert.equal(step['continue-on-error'], true);
    assert.ok(step.if.includes("hashFiles('.github/workflows/help.yml') != ''") && step.if.includes("github.event_name == 'schedule'"));
    for (const [right, level] of Object.entries(parse(wf).jobs.explain.permissions)) assert.equal(night.permissions[right], level, `the night already has ${right}: no new right`);
  });
  test('all newest runs good: rows dropped, one closing comment, the issue is closed', async () => {
    const gh = await failing([at(31, 1, 'success'), at(11, 1, 'failure'), at(41, 2, 'success'), at(21, 2, 'failure')]);
    const r = await go('settle', null, gh);
    assert.equal(r.code, 0);
    assert.equal(gh.st.issues[0].state, 'closed');
    assert.equal(gh.st.comments[gh.st.issues[0].number].length, 1);
  });
  test('one of two is good: its row goes, the issue stays open', async () => {
    const gh = await failing([at(31, 1, 'success'), at(11, 1, 'failure'), at(21, 2, 'failure')]);
    await go('settle', null, gh);
    assert.equal(gh.st.issues[0].state, 'open');
    assert.ok(!gh.st.issues[0].body.includes('#### Deploy window') && gh.st.issues[0].body.includes('#### Deploy hosting'));
  });
  test('the train was switched off: only skipped timers follow the failure, the issue closes and says why; a skipped run started otherwise proves nothing', async () => {
    const off = (event) => fakeGh({ runs: [at(33, 1, 'skipped', { event }), at(32, 1, 'skipped', { event }), at(11, 1, 'failure')], jobs: { 11: failedJobs }, labels: [FAILURE_LABEL] });
    const gh = off('schedule');
    await go('explain', wr(), gh);
    await go('settle', null, gh);
    assert.equal(gh.st.issues[0].state, 'closed');
    assert.match(gh.st.comments[gh.st.issues[0].number][0].body, /switched off|vypnut/);
    const other = off('workflow_run');
    await go('explain', wr(), other);
    await go('settle', null, other);
    assert.equal(other.st.issues[0].state, 'open');
  });
  test('T107B: a run by hand failed while the train is off: the skipped timers prove nothing about it, the issue stays', async () => {
    const gh = fakeGh({ runs: [at(33, 1, 'skipped', { event: 'schedule' }), at(11, 1, 'failure', { event: 'workflow_dispatch' })], jobs: { 11: failedJobs }, labels: [FAILURE_LABEL] });
    await go('explain', wr(), gh);
    await go('settle', null, gh);
    assert.equal(gh.st.issues[0].state, 'open');
  });
  test('T107B: another failure is written while this one is being explained: both rows are in the issue', async () => {
    const gh = fakeGh({ runs: [at(11, 1, 'failure'), at(21, 2, 'failure')], jobs: { 11: failedJobs, 21: failedJobs }, labels: [FAILURE_LABEL] });
    let reads = 0;
    const racing = { ...gh, paginate: async (path) => {
      if (path.includes('/issues?state=open') && ++reads === 2) await go('explain', wr(), gh); // between the first read and the write
      return gh.paginate(path);
    } };
    await go('explain', wr({ id: 21, name: 'Deploy hosting' }), racing);
    assert.equal(gh.st.issues.length, 1, 'one issue, never two');
    assert.ok(gh.st.issues[0].body.includes('#### Deploy window') && gh.st.issues[0].body.includes('#### Deploy hosting'));
  });
  test('switched on again and failing: the newest verdict counts, not the skipped runs before it', async () => {
    const gh = await failing([at(34, 1, 'failure'), at(33, 1, 'skipped', { event: 'schedule' }), at(11, 1, 'failure'), at(21, 2, 'failure')]);
    await go('settle', null, gh);
    assert.equal(gh.writes().length, 0);
  });
  test('the list of runs lags behind and shows only an OLDER good run: the row stays', async () => {
    const gh = fakeGh({ runs: [at(9, 1, 'success')], jobs: { 11: failedJobs }, labels: [FAILURE_LABEL] });
    await go('explain', wr(), gh);
    const call = gh.call;
    gh.call = async (m, path, b) => (path.endsWith('/actions/runs/11') ? { workflow_id: 1 } : call(m, path, b));
    await go('settle', null, gh);
    assert.equal(gh.st.issues[0].state, 'open');
  });
  test('a pull request run that is newer than the failure, on a branch of the same name, never counts', async () => {
    const gh = await failing([at(31, 1, 'success', { event: 'pull_request' }), at(11, 1, 'failure'), at(21, 2, 'failure')]);
    await go('settle', null, gh);
    assert.equal(gh.writes().length, 0);
  });
  test('both rows settled at once: ONE body write (each row is taken from the body the previous one left)', async () => {
    const gh = await failing([at(31, 1, 'success'), at(11, 1, 'failure'), at(41, 2, 'success'), at(21, 2, 'failure')]);
    await go('settle', null, gh);
    assert.deepEqual(gh.writes().map((c) => c.method), ['PATCH', 'POST', 'PATCH']);
    assert.equal(gh.st.issues[0].state, 'closed');
  });
  test('a failure written between the reading and the writing is not lost', async () => {
    const gh = await failing([at(31, 1, 'success'), at(11, 1, 'failure'), at(21, 2, 'failure')]);
    const paginate = gh.paginate;
    let reads = 0;
    gh.paginate = async (path) => { reads += 1; return (await paginate(path)).map((i) => (reads === 2 ? { ...i, body: `${i.body}\nnew` } : i)); };
    await go('settle', null, gh);
    assert.equal(gh.writes().length, 0);
  });
  test('nothing proves a repair: a still failing, a cancelled, a pull-request, a foreign-branch or an older good run and a deleted run change nothing', async () => {
    for (const extra of [[at(31, 1, 'cancelled')], [at(31, 1, 'success', { event: 'pull_request' })], [at(31, 1, 'success', { head_branch: 'x' })], []]) {
      const gh = await failing([...extra, at(11, 1, 'failure'), at(9, 1, 'success')]); // the run 21 is gone (404)
      await go('settle', null, gh);
      assert.equal(gh.writes().length, 0, JSON.stringify(extra));
    }
  });
  test('no open issue: one read, no write', async () => {
    const gh = fakeGh();
    assert.equal((await go('settle', null, gh)).code, 0);
    assert.equal(gh.st.calls.length, 0);
  });
  test('a new failure drops the rows that run well again in the same write, never its own row (the list of runs may lag), and keeps the log of the new failure', async () => {
    const gh = fakeGh({ runs: [at(31, 1, 'success'), at(11, 1, 'failure'), at(29, 2, 'success'), at(21, 2, 'failure')], jobs: { 11: failedJobs, 21: failedJobs }, logs: { 7: LOG }, labels: [FAILURE_LABEL] });
    await go('explain', wr(), gh);
    await go('explain', wr({ id: 21, name: 'Deploy hosting' }), gh);
    gh.st.calls.length = 0;
    await go('explain', wr({ id: 21, name: 'Deploy hosting' }), gh); // the same workflow fails again while the list already shows a good run of it
    const { state, body } = gh.st.issues[0];
    assert.equal(state, 'open');
    assert.ok(!body.includes('#### Deploy window') && body.includes('#### Deploy hosting'));
    assert.match(body, /<details>[\s\S]*Unable to resolve action/);
    assert.equal(gh.writes().length, 1);
    assert.ok(!gh.st.calls.some((c) => c.path.endsWith('/actions/runs/21')), 'the standing of the workflow that has just failed is not even asked');
  });
});
