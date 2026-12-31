// T12b (#266): `teamwain-undo.yml` + its caller `undo.yml` (safety rules pinned as text) and the task `undo` against a FAKE GitHub API.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { TASKS, resolveTask } from '../run-task.mjs';
import { UNDO_MARKER, cleanTitle, lastMerged, parseChoice, run, undoBody } from '../undo.mjs';
import { runInit } from '../../../core/init/init.mjs';
import { read as readFile, tmp, tree } from '../../../core/init/__tests__/helpers.mjs';
import { LANGUAGES, missingKeys, resetMissing, t } from '../../../core/i18n/index.mjs';
import { TEMPLATE_DIR, WF_DIR, read, stripComments } from './wf-helpers.mjs';

const wf = read(join(WF_DIR, 'teamwain-lib-undo.yml'));
const code = stripComments(wf);
const tpl = parse(read(join(TEMPLATE_DIR, 'undo.yml')));

describe('reusable workflow', () => {
  test('workflow_call only, nothing at the top, one job, contents + pull-requests + actions write (the gate dispatch), one OPTIONAL secret (UNDO_TOKEN)', () => {
    assert.deepEqual(Object.keys(parse(wf).on), ['workflow_call']);
    assert.match(code, /^permissions: \{\}$/m);
    assert.deepEqual(Object.keys(parse(wf).jobs), ['undo']);
    assert.deepEqual(parse(wf).jobs.undo.permissions, { contents: 'write', 'pull-requests': 'write', actions: 'write' });
    assert.deepEqual(Object.keys(parse(wf).on.workflow_call.secrets), ['UNDO_TOKEN']);
    assert.equal(parse(wf).on.workflow_call.secrets.UNDO_TOKEN.required, false);
    assert.deepEqual([...code.matchAll(/secrets\.(\w+)/g)].map((m) => m[1]), ['UNDO_TOKEN']);
    assert.match(code, /TEAMWAIN_UNDO_TOKEN: \$\{\{ secrets\.UNDO_TOKEN \}\}/);
  });
  test('only a manual run of THIS repository from the default branch, never a fork or a pull request; hosted runner from an input', () => {
    const job = parse(wf).jobs.undo;
    for (const frag of ["github.event_name == 'workflow_dispatch'", 'github.repository == inputs.repo', 'github.event.repository.fork == false', "github.ref == format('refs/heads/{0}', inputs.default-branch)"]) assert.ok(job.if.includes(frag), frag);
    assert.match(job['runs-on'], /fromJSON\(inputs\.runs-on-hosted\)/);
    assert.doesNotMatch(code, /pull_request/);
  });
  test('no shell step, no git push / force; the input reaches the task only as an ENV value; the checkout is the default branch without credentials', () => {
    assert.doesNotMatch(code, /^ {6}- run:|^ {8}run:/m);
    assert.doesNotMatch(code, /git push|--force|force-with-lease/);
    assert.doesNotMatch(code, /args:/);
    assert.match(code, /TEAMWAIN_UNDO_PR: \$\{\{ inputs\.pr \}\}/);
    assert.deepEqual([...code.matchAll(/\$\{\{ ?(inputs\.pr|github\.token) ?\}\}/g)].map((m) => m[1]).sort(), ['github.token', 'inputs.pr']);
    assert.doesNotMatch(code, /UNDO_TOKEN[^\n]*(run|echo)/, 'the token only goes to the task env');
    assert.match(code, /actions\/checkout@[0-9a-f]{40}\n {8}with:\n {10}ref: \$\{\{ inputs\.default-branch \}\}\n {10}persist-credentials: false/);
  });
  test('the task is on the allowlist; the script never writes a branch or a ref itself', () => {
    assert.equal(TASKS.undo, 'scripts/workflows/undo.mjs');
    assert.equal(resolveTask('undo', []).ok, true);
    const src = readFileSync(new URL('../undo.mjs', import.meta.url), 'utf8');
    assert.doesNotMatch(src, /git\/refs|\/merges|'PUT'|'DELETE'|spawn|exec\(/);
  });
});

describe('caller template', () => {
  test('manual run only with one optional text input, concurrency without cancelling, the permissions of the job, same inputs as the reusable workflow', () => {
    assert.deepEqual(Object.keys(tpl.on), ['workflow_dispatch']);
    assert.deepEqual(tpl.on.workflow_dispatch.inputs.pr, { description: 'Number of the change to undo (empty = the last merged change)', type: 'string', required: false, default: '' });
    assert.equal(tpl.concurrency['cancel-in-progress'], false);
    assert.deepEqual(tpl.jobs.undo.permissions, { contents: 'write', 'pull-requests': 'write', actions: 'write' });
    assert.equal(tpl.jobs.undo.uses, 'teamwain/teamwain/.github/workflows/teamwain-lib-undo.yml@__TEAMWAIN_REF__');
    assert.deepEqual(tpl.jobs.undo.secrets, { UNDO_TOKEN: '${{ secrets.TEAMWAIN_UNDO_TOKEN }}' }, 'the optional secret of the project is handed over by name, never `secrets: inherit`');
    assert.deepEqual(Object.keys(tpl.jobs.undo.with).sort(), Object.keys(parse(wf).on.workflow_call.inputs).sort());
    assert.equal(tpl.jobs.undo.with.pr, '${{ inputs.pr }}');
  });
  test('init installs it without a placeholder, pinned to the ref', () => {
    const dir = tmp();
    assert.equal(runInit({ dir, repo: 'acme/demo', teamwainDir: '/srv/pin', ref: 'v1.2.3' }).code, 0);
    assert.ok(tree(dir).includes('.github/workflows/undo.yml'));
    const text = readFile(dir, '.github/workflows/undo.yml');
    assert.doesNotMatch(text, /__[A-Z_]+__/);
    assert.match(text, /teamwain-lib-undo\.yml@v1\.2\.3/);
  });
});

describe('pure helpers', () => {
  test('parseChoice: empty / latest / digits only; anything else is refused (never guessed)', () => {
    assert.deepEqual(parseChoice(undefined), { kind: 'latest' });
    assert.deepEqual(parseChoice('  Latest '), { kind: 'latest' });
    assert.deepEqual(parseChoice('#42'), { kind: 'number', number: 42 });
    for (const bad of ['0', '-1', '4 2', '42; rm -rf /', '$(id)', '1e3', '0x10', '1234567890', 'abc', '../1']) assert.equal(parseChoice(bad), null, bad);
  });
  test('lastMerged: the newest merge time on the default branch; closed-unmerged and other bases are ignored', () => {
    const list = [
      { number: 5, merged_at: null, base: { ref: 'main' } },
      { number: 4, merged_at: '2026-12-10T10:00:00Z', base: { ref: 'main' } },
      { number: 6, merged_at: '2026-12-12T10:00:00Z', base: { ref: 'other' } },
      { number: 3, merged_at: '2026-12-11T10:00:00Z', base: { ref: 'main' } },
    ];
    assert.equal(lastMerged(list, 'main').number, 3);
    assert.equal(lastMerged([], 'main'), null);
    assert.equal(lastMerged(null, 'main'), null);
  });
  test('cleanTitle: one line, cut, no HTML, no backtick, a @mention is broken; the body carries the marker', () => {
    const c = cleanTitle('Hi @bob <img src=x>\n`run`' + 'x'.repeat(200));
    assert.ok(c.length <= 90 && !/[<>`\n]/.test(c) && !c.includes('@bob'));
    const body = undoBody({ number: 7, html_url: 'https://github.com/acme/demo/pull/7', title: 'Fix @team' }, 'en');
    assert.ok(body.startsWith(UNDO_MARKER(7)));
    assert.ok(!body.includes('@team'));
  });
  test('the catalogs: every key in en and cs, no key missing', () => {
    resetMissing();
    const keys = Object.keys(JSON.parse(readFileSync(new URL('../../../locales/en/undo.json', import.meta.url), 'utf8')));
    for (const l of LANGUAGES) for (const k of keys) assert.notEqual(t(`undo.${k}`, { number: 1, undo: 2, url: 'u', branch: 'main', why: 'w', link: 'l', title: 't', status: 's' }, l), `undo.${k}`, `${l} ${k}`);
    assert.deepEqual(missingKeys(), []);
    assert.deepEqual(Object.keys(JSON.parse(readFileSync(new URL('../../../locales/cs/undo.json', import.meta.url), 'utf8'))), keys);
  });
});

// ---- the task against a fake GitHub -----------------------------------------------------------------------------------------------------------------------------------------------------------------
const bot = { type: 'Bot' };
const REVERT_OK = { data: { revertPullRequest: { revertPullRequest: { number: 21, url: 'https://github.com/acme/demo/pull/21', headRefName: 'revert-4-fix-colors' } } } };
const GATE_PATH = '/repos/acme/demo/actions/workflows/pr-tests.yml/dispatches';
const PR3 = { number: 3, node_id: 'PR_3', title: 'Add login', html_url: 'https://github.com/acme/demo/pull/3', merged_at: '2026-12-11T10:00:00Z', merge_commit_sha: 'a'.repeat(40), base: { ref: 'main' } };
const PR4 = { number: 4, node_id: 'PR_4', title: 'Fix colors', html_url: 'https://github.com/acme/demo/pull/4', merged_at: '2026-12-12T10:00:00Z', merge_commit_sha: 'b'.repeat(40), base: { ref: 'main' } };

function fakeGh({ closed = [PR3, PR4], open = [], revert = REVERT_OK, revertThrows, dispatchThrows, login = 'filip', userThrows, extraPulls = {} } = {}) {
  const st = { calls: [] };
  const call = async (method, path, b) => {
    st.calls.push({ method, path, body: b });
    let m;
    if (method === 'GET' && path === '/user') { if (userThrows) throw userThrows; return { login }; }
    if (method === 'POST' && path === GATE_PATH) { if (dispatchThrows) throw dispatchThrows; return {}; }
    if (method === 'GET' && (m = /\/pulls\/(\d+)$/.exec(path)) && extraPulls[m[1]]) return extraPulls[m[1]];
    if (method === 'GET' && (m = /\/pulls\/(\d+)$/.exec(path))) { const pr = closed.find((p) => String(p.number) === m[1]); if (!pr) { const e = new Error('404'); e.status = 404; throw e; } return pr; }
    if (method === 'GET' && /\/pulls\?state=closed&base=main/.test(path)) { const page = Number(/&page=(\d+)/.exec(path)[1]); return closed.slice((page - 1) * 50, page * 50); }
    if (method === 'POST' && path === '/graphql') { if (revertThrows) throw revertThrows; return revert; }
    if (method === 'POST' && /\/issues\/\d+\/comments$/.test(path)) return {};
    throw new Error(`unexpected ${method} ${path}`);
  };
  const paginate = async (path) => { assert.match(path, /\/pulls\?state=open/); return open; };
  return { call, paginate, st, writes: () => st.calls.filter((c) => c.method !== 'GET') };
}
function project() {
  const dir = tmp();
  assert.equal(runInit({ dir, repo: 'acme/demo', teamwainDir: '/srv/pin', ref: 'v1.2.3' }).code, 0);
  return dir;
}
const go = async (client, { pr, env = {} } = {}, patClient) => {
  const out = []; const sum = [];
  const code = await run({ env: { GITHUB_WORKSPACE: project(), GITHUB_REPOSITORY: 'acme/demo', GITHUB_TOKEN: 'x', ...(pr === undefined ? {} : { TEAMWAIN_UNDO_PR: pr }), ...env }, client, patClient, out: (l) => out.push(l), summary: (s) => sum.push(s) });
  return { code, out, sum };
};

describe('task undo', () => {
  test('the LAST merged change: ONE revert via the GraphQL revert (a pull request, no push), a comment under the original, the text in plain words', async () => {
    const gh = fakeGh();
    const r = await go(gh, { pr: '' });
    assert.equal(r.code, 0, r.out.join('\n'));
    const w = gh.writes();
    assert.equal(w.length, 3);
    assert.equal(w[0].path, '/graphql');
    assert.equal(w[0].body.variables.id, 'PR_4', 'the newest merge, not the highest number order of the list');
    assert.match(w[0].body.query, /revertPullRequest/);
    assert.match(w[0].body.query, /draft: false/);
    assert.ok(w[0].body.variables.body.startsWith(UNDO_MARKER(4)));
    assert.ok(w[0].body.variables.body.includes('Fix colors'));
    assert.match(w[1].path, /\/issues\/4\/comments$/);
    assert.ok(w.every((c) => !/git\/refs|\/merges|contents/.test(c.path)), 'nothing but the revert, the comment and the gate dispatch is written');
    assert.equal(w[2].path, GATE_PATH);
    assert.deepEqual(w[2].body, { ref: 'revert-4-fix-colors' }, 'the gate is started on the revert branch');
    assert.match(r.out.join('\n'), /pull request #21.*checks have been started/);
    assert.match(r.sum.join(''), /Undo|Vrácení/);
  });
  test('comments under many old changes do not hide the last merged one, and an older merge is never taken for it', async () => {
    const at = (min) => new Date(Date.parse('2026-12-01T00:00:00Z') + min * 60_000).toISOString();
    const touched = (n, merged) => ({ ...PR3, number: 1000 + n, node_id: `PR_${1000 + n}`, merged_at: merged, updated_at: at(1000 - n) });
    const last = { ...PR4, merged_at: at(500), updated_at: at(500) };
    for (const old of [null, at(1)]) { // 60 changes touched after the last merge: closed without a merge, or merged long ago
      const gh = fakeGh({ closed: [...Array.from({ length: 60 }, (_, n) => touched(n, old)), last] });
      assert.equal((await go(gh)).code, 0);
      assert.equal(gh.writes()[0].body.variables.id, 'PR_4');
    }
    const gh = fakeGh({ closed: Array.from({ length: 600 }, (_, n) => touched(n, null)) });
    const r = await go(gh);
    assert.equal(r.code, 1);
    assert.match(r.out.join(), /cannot be told for sure|nejde s jistotou/);
    assert.deepEqual(gh.writes(), [], 'it cannot be told = nothing is undone');
  });
  test('a given number: that PR is reverted; a number that is not merged / does not exist / is of another branch changes NOTHING', async () => {
    let gh = fakeGh();
    assert.equal((await go(gh, { pr: '3' })).code, 0);
    assert.equal(gh.writes()[0].body.variables.id, 'PR_3');
    for (const [pr, list] of [['99', [PR3]], ['5', [{ ...PR3, number: 5, merged_at: null }]], ['6', [{ ...PR3, number: 6, base: { ref: 'dev' } }]]]) {
      gh = fakeGh({ closed: list });
      const r = await go(gh, { pr });
      assert.equal(r.code, 1, pr);
      assert.deepEqual(gh.writes(), [], pr);
      assert.ok(!r.out.join('').includes('undefined'));
    }
  });
  test('a bad input (a free text, a shell word) is refused before any call; nothing merged yet = a calm message, exit 0, nothing written', async () => {
    for (const bad of ['$(id)', '4 5', '../4']) { const gh = fakeGh(); const r = await go(gh, { pr: bad }); assert.equal(r.code, 1, bad); assert.equal(gh.st.calls.length, 0, bad); }
    const gh = fakeGh({ closed: [] });
    const r = await go(gh, { pr: 'latest' });
    assert.equal(r.code, 0);
    assert.deepEqual(gh.writes(), []);
  });
  test('a second tap while the revert PR is open: no second PR (only a PR of a bot with the marker counts)', async () => {
    let gh = fakeGh({ open: [{ number: 30, user: bot, html_url: 'https://github.com/acme/demo/pull/30', body: `${UNDO_MARKER(4)}\ntext` }] });
    let r = await go(gh);
    assert.equal(r.code, 0);
    assert.deepEqual(gh.writes(), []);
    assert.match(r.out.join(''), /#30/);
    gh = fakeGh({ open: [{ number: 31, user: { type: 'User' }, html_url: 'https://github.com/acme/demo/pull/31', body: UNDO_MARKER(4) }] });
    r = await go(gh);
    assert.equal(gh.writes().filter((c) => c.path === '/graphql').length, 1, 'a marker pasted by a person is ignored');
  });
  test('a CONFLICT: a human message, exit 1, no comment, nothing else written', async () => {
    const gh = fakeGh({ revert: { data: { revertPullRequest: null }, errors: [{ message: 'Pull request could not be reverted because of merge conflicts' }] } });
    const r = await go(gh);
    assert.equal(r.code, 1);
    assert.deepEqual(gh.writes().map((c) => c.path), ['/graphql']);
    assert.match(r.out.join('\n'), /collide/);
    assert.match(r.sum.join(''), /collide/);
  });
  test('GitHub refuses (the setting is off / HTTP 403): the way out is named, exit 1, nothing written; the token never appears in the output', async () => {
    const e = new Error('POST /graphql → HTTP 403: Resource not accessible by integration'); e.status = 403;
    const gh = fakeGh({ revertThrows: e });
    const r = await go(gh, { env: { GITHUB_TOKEN: 'ghp_SECRETSECRETSECRET1234' } });
    assert.equal(r.code, 1);
    assert.match(r.out.join('\n'), /Allow GitHub Actions to create and approve pull requests/);
    assert.ok(!r.out.join('').includes('ghp_SECRET') && !r.sum.join('').includes('ghp_SECRET'));
    assert.equal(gh.writes().length, 1);
  });
  test('setup errors: a wrong repository or no token = exit 2 (nothing called)', async () => {
    const gh = fakeGh();
    assert.equal((await go(gh, { env: { GITHUB_REPOSITORY: 'evil/other' } })).code, 2);
    assert.equal((await go(undefined, { env: { GITHUB_TOKEN: '' } })).code, 2);
    assert.equal(gh.st.calls.length, 0);
  });
});

describe('task undo: the gate of the revert PR (T12b2, #299)', () => {
  test('the dispatch cannot start (no right / no gate caller): the revert PR is still made, exit 0, the message names the way out; a bad branch name is never sent', async () => {
    const e = new Error('POST dispatches -> HTTP 404'); e.status = 404;
    const gh = fakeGh({ dispatchThrows: e });
    const r = await go(gh);
    assert.equal(r.code, 0, r.out.join('\n'));
    assert.match(r.out.join('\n'), /pull request #21/);
    assert.match(r.out.join('\n'), /close the pull request and reopen/);
    assert.equal(gh.writes().filter((c) => c.path === '/graphql').length, 1);
    const evil = fakeGh({ revert: { data: { revertPullRequest: { revertPullRequest: { number: 21, url: 'u', headRefName: '../x; rm -rf' } } } } });
    assert.equal((await go(evil)).code, 0);
    assert.ok(!evil.writes().some((c) => c.path === GATE_PATH), 'a branch name outside [A-Za-z0-9_./-] is not dispatched');
  });
  test('GraphQL without the branch name: the branch is read from the created PR (GET), then dispatched', async () => {
    const gh = fakeGh({ revert: { data: { revertPullRequest: { revertPullRequest: { number: 21, url: 'u' } } } }, extraPulls: { 21: { head: { ref: 'revert-4-x' } } } });
    assert.equal((await go(gh)).code, 0);
    assert.deepEqual(gh.writes().find((c) => c.path === GATE_PATH)?.body, { ref: 'revert-4-x' });
  });
  test('with TEAMWAIN_UNDO_TOKEN the PR is made BY THE TOKEN (checks start by themselves): no dispatch, the comment comes from the workflow token, the token never appears in the output', async () => {
    const pat = fakeGh();
    const gh = fakeGh();
    const r = await go(gh, { env: { TEAMWAIN_UNDO_TOKEN: 'ghp_TOKENTOKENTOKEN9999' } }, pat);
    assert.equal(r.code, 0, r.out.join('\n'));
    assert.deepEqual(pat.writes().map((c) => c.path), ['/graphql']);
    assert.deepEqual(gh.writes().map((c) => c.path.replace(/\d+/, 'N')), ['/repos/acme/demo/issues/N/comments']);
    assert.ok(!r.out.join('').includes('ghp_TOKEN') && !r.sum.join('').includes('ghp_TOKEN'));
    assert.match(r.out.join('\n'), /pull request #21/);
    assert.doesNotMatch(r.out.join('\n'), /checks have been started/);
  });
  test('the token user\'s own open PR with the marker counts as "already there" (a second tap), another person\'s does not', async () => {
    const mine = { number: 30, user: { type: 'User', login: 'filip' }, html_url: 'https://github.com/acme/demo/pull/30', body: UNDO_MARKER(4) };
    let pat = fakeGh(); let gh = fakeGh({ open: [mine] });
    let r = await go(gh, { env: { TEAMWAIN_UNDO_TOKEN: 'ghp_T' } }, pat);
    assert.equal(r.code, 0); assert.match(r.out.join(''), /#30/); assert.deepEqual(pat.writes(), []); assert.deepEqual(gh.writes(), []);
    pat = fakeGh(); gh = fakeGh({ open: [{ ...mine, user: { type: 'User', login: 'stranger' } }] });
    r = await go(gh, { env: { TEAMWAIN_UNDO_TOKEN: 'ghp_T' } }, pat);
    assert.equal(pat.writes().length, 1, 'a marker pasted by another person is ignored');
  });
  test('a broken token (HTTP 401 with the token in the message) falls back to the workflow token + the dispatch; a CONFLICT is not retried', async () => {
    const e = new Error('POST /graphql -> HTTP 401: Bad credentials ghp_TOKENTOKENTOKEN9999'); e.status = 401;
    const pat = fakeGh({ revertThrows: e });
    const gh = fakeGh();
    const r = await go(gh, { env: { TEAMWAIN_UNDO_TOKEN: 'ghp_TOKENTOKENTOKEN9999' } }, pat);
    assert.equal(r.code, 0, r.out.join('\n'));
    assert.match(r.out.join('\n'), /::warning::undo: .*workflow token/);
    assert.ok(!r.out.join('').includes('ghp_TOKEN') && !r.sum.join('').includes('ghp_TOKEN'));
    assert.ok(gh.writes().some((c) => c.path === GATE_PATH));
    const conflict = fakeGh({ revert: { data: { revertPullRequest: null }, errors: [{ message: 'could not be reverted: merge conflicts' }] } });
    const gh2 = fakeGh();
    assert.equal((await go(gh2, { env: { TEAMWAIN_UNDO_TOKEN: 'ghp_T' } }, conflict)).code, 1);
    assert.deepEqual(gh2.writes(), [], 'the workflow token does not try again after a conflict');
  });
});

describe('the gate can be started by dispatch on a branch (T12b2, #299)', () => {
  const gate = read(join(WF_DIR, 'teamwain-lib-pr-tests.yml'));
  const gateCode = stripComments(gate);
  const gateTpl = parse(read(join(TEMPLATE_DIR, 'pr-tests.yml')));
  test('the caller keeps the pull_request trigger as it was and adds workflow_dispatch (no inputs: the ref is the branch)', () => {
    assert.deepEqual(Object.keys(gateTpl.on), ['pull_request', 'workflow_dispatch']);
    assert.deepEqual(gateTpl.on.pull_request, { branches: ['__DEFAULT_BRANCH__'], types: ['opened', 'synchronize', 'reopened', 'ready_for_review'] });
    assert.deepEqual(gateTpl.permissions, { contents: 'read' });
  });
  test('the reusable gate: PR event unchanged (own-repo head only), a dispatch checks the branch HEAD, same job name, no secret, contents: read, one run per PR or per ref', () => {
    const job = parse(gate).jobs['pr-tests'];
    assert.equal(job.name, 'PR testy', 'the check name the Dispatcher and the branch protection look at');
    assert.match(job.if, /github\.event_name == 'pull_request' \|\| github\.event_name == 'workflow_dispatch'/);
    assert.match(job.if, /github\.event_name == 'workflow_dispatch' \|\| github\.event\.pull_request\.head\.repo\.full_name == github\.repository/, 'a PR from a fork is still skipped');
    for (const frag of ['github.repository == inputs.repo', 'github.event.repository.fork == false']) assert.ok(job.if.includes(frag), frag);
    assert.match(gateCode, /ref: \$\{\{ github\.event\.pull_request\.head\.sha \|\| github\.sha \}\}/);
    assert.match(gateCode, /group: teamwain-pr-tests-\$\{\{ github\.event\.pull_request\.number \|\| github\.ref \}\}/);
    assert.deepEqual(parse(gate).permissions, { contents: 'read' });
    assert.doesNotMatch(gateCode, /secrets\.|pull_request_target/);
  });
  test('the undo task dispatches exactly the gate caller the template installs', () => {
    const src = readFileSync(new URL('../undo.mjs', import.meta.url), 'utf8');
    assert.match(src, /GATE_FILE = 'pr-tests\.yml'/);
    assert.ok(existsSync(join(TEMPLATE_DIR, 'pr-tests.yml')));
  });
});
