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
