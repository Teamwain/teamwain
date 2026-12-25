// T12c (#267): `teamwain-update.yml` + its caller `update.yml` (safety rules pinned as text) and the task `update` against a FAKE GitHub API and a fake release API.
import { createHash } from 'node:crypto';
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { TASKS, resolveTask } from '../run-task.mjs';
import { fetchLatest, run } from '../update.mjs';
import { runInit } from '../../../core/init/init.mjs';
import { read as readFile, tmp, tree } from '../../../core/init/__tests__/helpers.mjs';
import { BEGINNER } from '../../../core/template/profile.mjs';
import { UPDATE_LABEL } from '../../../core/update/constants.mjs';
import { markerVersion } from '../../../core/update/plan.mjs';
import { TEMPLATE_DIR, WF_DIR, read, stripComments } from './wf-helpers.mjs';

const wf = read(join(WF_DIR, 'teamwain-lib-update.yml'));
const code = stripComments(wf);
const tplText = read(join(TEMPLATE_DIR, 'update.yml'));
const tpl = parse(tplText);

describe('reusable workflow', () => {
  test('workflow_call only, nothing granted at the top, three jobs (T31a: prepare, render, update), the update job has contents read + issues write, the only secret is the optional update token', () => {
    assert.deepEqual(Object.keys(parse(wf).on), ['workflow_call']);
    assert.match(code, /^permissions: \{\}$/m);
    assert.deepEqual(Object.keys(parse(wf).jobs), ['prepare', 'render', 'update']);
    for (const j of ['prepare', 'render']) assert.deepEqual(parse(wf).jobs[j].permissions, { contents: 'read' });
    assert.deepEqual(parse(wf).jobs.update.permissions, { contents: 'read', issues: 'write' });
    assert.deepEqual(parse(wf).on.workflow_call.secrets, { UPDATE_TOKEN: { required: false } });
  });
  test('only the schedule / a manual run of THIS repository from the default branch, never a fork; hosted runner from an input', () => {
    const job = parse(wf).jobs.prepare; // the first job holds the condition; the others depend on it (render needs it, update needs its success)
    for (const frag of ["github.event_name == 'schedule'", "github.event_name == 'workflow_dispatch'", 'github.repository == inputs.repo', 'github.event.repository.fork == false', "github.ref == format('refs/heads/{0}', inputs.default-branch)"]) assert.ok(job.if.includes(frag), frag);
    assert.match(job['runs-on'], /fromJSON\(inputs\.runs-on-hosted\)/);
    assert.doesNotMatch(code, /pull_request/);
  });
  test('the checkout is the default branch without credentials; no shell step; the task has no arguments; the update token reaches ONE step only, by name', () => {
    assert.match(code, /actions\/checkout@[0-9a-f]{40}\n {8}with:\n {10}ref: \$\{\{ inputs\.default-branch \}\}\n {10}persist-credentials: false/);
    assert.doesNotMatch(code, /^ {6}- run:|^ {8}run:/m);
    assert.doesNotMatch(code, /args:/);
    assert.deepEqual([...code.matchAll(/\$\{\{ ?(github\.token|secrets\.[A-Z_]+) ?\}\}/g)].map((m) => m[1]), ['github.token', 'secrets.UPDATE_TOKEN', 'github.token']); // T40: the 3rd = the model-eol step (workflow token only, never the update token)
    assert.doesNotMatch(code.split('- name: Check for AI models that end')[1], /UPDATE_TOKEN/);
    assert.doesNotMatch(code, /secrets: inherit/);
  });
  test('the task is on the allowlist of run-task', () => {
    assert.equal(TASKS.update, 'scripts/workflows/update.mjs');
    assert.equal(resolveTask('update', []).ok, true);
  });
});

describe('caller template', () => {
  test('weekly schedule + manual run, no pull_request, concurrency without cancelling, maps the optional secret by name', () => {
    assert.deepEqual(Object.keys(tpl.on).sort(), ['schedule', 'workflow_dispatch']);
    assert.match(tpl.on.schedule[0].cron, /^\d+ \d+ \* \* \d$/);
    assert.equal(tpl.concurrency['cancel-in-progress'], false);
    assert.equal(tpl.jobs.update.uses, 'teamwain/teamwain/.github/workflows/teamwain-lib-update.yml@__TEAMWAIN_REF__');
    assert.deepEqual(tpl.jobs.update.secrets, { UPDATE_TOKEN: '${{ secrets.TEAMWAIN_UPDATE_TOKEN }}' });
    assert.deepEqual(Object.keys(tpl.jobs.update.with).sort(), Object.keys(parse(wf).on.workflow_call.inputs).sort());
  });
  test('init installs it without a placeholder, pinned to the ref', () => {
    const dir = tmp();
    assert.equal(runInit({ dir, repo: 'acme/demo', teamwainDir: '/srv/pin', ref: 'v1.2.3' }).code, 0);
    assert.ok(tree(dir).includes('.github/workflows/update.yml'));
    const text = readFile(dir, '.github/workflows/update.yml');
    assert.doesNotMatch(text, /__[A-Z_]+__/);
    assert.match(text, /teamwain-lib-update\.yml@v1\.2\.3/);
  });
});

// ---- the task against a fake GitHub -----------------------------------------------------------------------------------------------------------------------------------------------------------------
const bot = { type: 'Bot' };
const RELEASE = { tag_name: 'v1.4.0', html_url: 'https://github.com/teamwain/teamwain/releases/tag/v1.4.0', body: '## Pro uživatele\nNová verze umí víc.\n\n## Technicky\nx\n' };
const fetchOf = (r, ok = true) => async () => ({ ok, json: async () => r });

function fakeGh(issues = []) {
  const st = { calls: [], issues: issues.map((i) => ({ ...i })), labels: [], next: 50 };
  const call = async (method, path, b) => {
    st.calls.push({ method, path, body: b });
    let m;
    if (method === 'GET' && /\/labels\//.test(path)) { const e = new Error('404'); e.status = 404; throw e; }
    if (method === 'POST' && path.endsWith('/labels')) { st.labels.push(b.name); return {}; }
    if (method === 'POST' && path.endsWith('/issues')) { const n = st.next++; st.issues.push({ number: n, state: 'open', user: bot, title: b.title, body: b.body }); return { number: n }; }
    if (method === 'POST' && /\/comments$/.test(path)) return {};
    if (method === 'PATCH' && (m = /\/issues\/(\d+)$/.exec(path))) { Object.assign(st.issues.find((i) => String(i.number) === m[1]), b); return {}; }
    throw new Error(`unexpected ${method} ${path}`);
  };
  const paginate = async (path) => { assert.match(path, /issues\?state=all&labels=/); return st.issues; };
  return { call, paginate, st, writes: () => st.calls.filter((c) => c.method !== 'GET') };
}

function project(ref) {
  const dir = tmp();
  assert.equal(runInit({ dir, repo: 'acme/demo', teamwainDir: '/srv/pin', ref }).code, 0);
  return dir;
}
const go = async (dir, { client, fetchImpl = fetchOf(RELEASE), env = {}, patClient } = {}) => {
  const out = [];
  const code = await run({ env: { GITHUB_WORKSPACE: dir, GITHUB_REPOSITORY: 'acme/demo', GITHUB_TOKEN: 'x', ...env }, client, patClient, fetchImpl, out: (l) => out.push(l) });
  return { code, out };
};

describe('task update', () => {
  test('a NEWER release: one issue with the changelog in plain words and the files; label created; the latest is read without a token', async () => {
    const dir = project('v1.2.3');
    const gh = fakeGh();
    let sent;
    const r = await go(dir, { client: gh, fetchImpl: async (url, o) => { sent = { url, headers: o.headers }; return { ok: true, json: async () => RELEASE }; } });
    assert.equal(r.code, 0, r.out.join('\n'));
    assert.equal(sent.url, 'https://api.github.com/repos/teamwain/teamwain/releases/latest');
    assert.equal(sent.headers.Authorization, undefined);
    const created = gh.writes().filter((c) => c.path.endsWith('/issues'));
    assert.equal(created.length, 1);
    assert.deepEqual(created[0].body.labels, [UPDATE_LABEL]);
    assert.ok(created[0].body.body.includes('Nová verze umí víc.'));
    assert.ok(!created[0].body.body.includes('Technicky'));
    assert.match(created[0].body.body, /\.github\/workflows\/update\.yml/);
    assert.equal(markerVersion(created[0].body.body), 'v1.4.0');
  });
  test('T88d (#823): the project of a beginner gets the way that works with a locked main branch (no edit links)', async () => {
    const dir = tmp();
    assert.equal(runInit({ ...BEGINNER, dir, repo: 'acme/demo', owner: 'acme', ref: 'v1.2.3' }).code, 0);
    const gh = fakeGh();
    assert.equal((await go(dir, { client: gh })).code, 0);
    assert.match(gh.st.issues[0].body, /chore\(teamwain\)/);
    assert.doesNotMatch(gh.st.issues[0].body, /\/edit\//);
  });
  test('run again with the same release: no second issue (nothing written); a still newer release updates the SAME issue', async () => {
    const dir = project('v1.2.3');
    const gh = fakeGh();
    await go(dir, { client: gh });
    const before = gh.writes().length;
    assert.equal((await go(dir, { client: gh })).code, 0);
    assert.equal(gh.writes().length, before, 'the second run wrote nothing');
    await go(dir, { client: gh, fetchImpl: fetchOf({ ...RELEASE, tag_name: 'v1.5.0' }) });
    assert.equal(gh.st.issues.length, 1);
    assert.equal(markerVersion(gh.st.issues[0].body), 'v1.5.0');
  });
  test('the SAME version or an OLDER release: nothing is written; a leftover open issue is closed with a thank-you', async () => {
    const dir = project('v1.4.0');
    for (const tag of ['v1.4.0', 'v1.3.0']) {
      const gh = fakeGh();
      assert.equal((await go(dir, { client: gh, fetchImpl: fetchOf({ ...RELEASE, tag_name: tag }) })).code, 0);
      assert.deepEqual(gh.writes(), [], tag);
    }
    const gh = fakeGh([{ number: 7, state: 'open', user: bot, title: 't', body: '<!-- teamwain-update v1 for=v1.3.0 -->' }]);
    await go(dir, { client: gh });
    assert.equal(gh.st.issues[0].state, 'closed');
  });
  test('an unreadable release / a broken API answer: a warning, exit 0, nothing written; a person\'s issue with the marker is ignored', async () => {
    const dir = project('v1.2.3');
    for (const f of [fetchOf({}, false), fetchOf({ tag_name: 'latest' }), async () => { throw new Error('offline'); }]) {
      const gh = fakeGh();
      const r = await go(dir, { client: gh, fetchImpl: f });
      assert.equal(r.code, 0);
      assert.ok(r.out.some((l) => l.startsWith('::warning::')));
      assert.deepEqual(gh.writes(), []);
    }
    const gh = fakeGh([{ number: 3, state: 'open', user: { type: 'User' }, title: 'x', body: '<!-- teamwain-update v1 for=v1.4.0 -->' }]);
    await go(dir, { client: gh });
    assert.equal(gh.writes().filter((c) => c.path.endsWith('/issues')).length, 1, 'a marker pasted by a person does not count');
  });
  test('a write refused by GitHub is a warning and exit 0; bad input (no token, wrong repo) is exit 2', async () => {
    const dir = project('v1.2.3');
    const bad = { ...fakeGh(), call: async () => { const e = new Error('POST x → HTTP 403: nope'); e.status = 403; throw e; } };
    const r = await go(dir, { client: bad });
    assert.equal(r.code, 0);
    assert.ok(r.out.some((l) => /nothing was written/.test(l)));
    assert.equal((await go(dir, { env: { GITHUB_TOKEN: '' } })).code, 2);
    assert.equal((await go(dir, { client: fakeGh(), env: { GITHUB_REPOSITORY: 'x/y' } })).code, 2);
  });
  test('with the optional token: a PR instead of an issue; when the PR fails, the issue (the token never appears in an output)', async () => {
    const dir = project('v1.2.3');
    const SECRET = `ghp_${'zZ9y'.repeat(9)}`;
    const gh = fakeGh();
    const calls = [];
    const pat = { call: async (m, p, b) => { calls.push([m, p, b]); if (m === 'GET' && p.includes('/pulls?')) return []; if (m === 'GET' && p.includes('/git/ref/')) return { object: { sha: 's' } }; if (p.includes('/compare/')) return { ahead_by: 0, behind_by: 0, files: calls.filter(([x]) => x === 'PUT').map(([, path, body]) => ({ filename: path.split('/contents/')[1], status: 'modified', sha: createHash('sha1').update(`blob ${Buffer.from(body.content, 'base64').length}\0${Buffer.from(body.content, 'base64')}`).digest('hex') })) }; if (m === 'GET') return { sha: 'b' }; if (p.endsWith('/pulls')) return { number: 12 }; return {}; } };
    const ok = await go(dir, { client: gh, patClient: pat, env: { TEAMWAIN_UPDATE_TOKEN: SECRET } });
    assert.equal(ok.code, 0);
    assert.equal(gh.writes().filter((c) => c.path.endsWith('/issues')).length, 0);
    assert.ok(calls.some(([m, p]) => m === 'POST' && p.endsWith('/pulls')));
    const broken = { call: async () => { throw new Error(`HTTP 403 token ${SECRET} refused`); } };
    const gh2 = fakeGh();
    const r = await go(dir, { client: gh2, patClient: broken, env: { TEAMWAIN_UPDATE_TOKEN: SECRET } });
    assert.equal(gh2.writes().filter((c) => c.path.endsWith('/issues')).length, 1);
    assert.ok(!r.out.join('\n').includes(SECRET) && !JSON.stringify(gh2.st.calls).includes(SECRET));
    assert.match(gh2.st.issues[0].body, /\*\*\*|pull request/i);
  });
  test('no exact pin in the project (moving tag only): nothing to compare, nothing written', async () => {
    const dir = tmp();
    assert.equal(runInit({ dir, repo: 'acme/demo', teamwainDir: '/srv/pin', ref: 'v1' }).code, 0);
    const gh = fakeGh();
    const r = await go(dir, { client: gh });
    assert.equal(r.code, 0);
    assert.deepEqual(gh.writes(), []);
    mkdirSync(join(dir, '.github', 'workflows'), { recursive: true });
    writeFileSync(join(dir, '.github', 'workflows', 'x.yml'), 'name: x\n');
  });
  test('T24a (#565): a project pinned to a SHA gets the SHA of the release (annotated tag peeled, without a token); unreadable commit = warning, nothing written', async () => {
    const [OLD, NEW] = ['a'.repeat(40), 'b'.repeat(40)];
    const dir = project(OLD);
    const urls = [];
    const api = { 'git/ref/tags/v1.4.0': { object: { type: 'tag', sha: 't1' } }, 'git/tags/t1': { object: { type: 'commit', sha: NEW } }, 'tags?per_page=100&page=1': [{ name: 'v1.3.0', commit: { sha: OLD } }] };
    const f = async (url, o) => { urls.push([url, o.headers.Authorization]); const k = Object.keys(api).find((x) => url.endsWith(x)); return { ok: true, json: async () => (url.endsWith('/releases/latest') ? RELEASE : api[k]) }; };
    const gh = fakeGh();
    assert.equal((await go(dir, { client: gh, fetchImpl: f })).code, 0);
    const body = gh.writes().find((c) => c.path.endsWith('/issues')).body.body;
    assert.ok(body.includes(`\`${OLD}\``) && body.includes(`\`${NEW}\``) && !body.includes('teamwain sync'), body);
    assert.ok(urls.every(([, auth]) => auth === undefined) && urls.length === 4);
    // a SHA that no release tag names, or an unreadable list: nothing written, an open issue stays open
    for (const list of [[], null]) {
      const gh3 = fakeGh([{ number: 7, state: 'open', user: bot, title: 't', body: '<!-- teamwain-update v1 for=v1.4.0 -->' }]);
      const r3 = await go(dir, { client: gh3, fetchImpl: async (url) => (url.includes('tags?') ? { ok: !!list, json: async () => list } : f(url, { headers: {} })) });
      assert.ok(r3.out.some((l) => /not the commit of a known release|older releases cannot be read/.test(l)), r3.out.join());
      assert.deepEqual(gh3.writes(), []);
    }
    const gh2 = fakeGh();
    const r = await go(dir, { client: gh2, fetchImpl: async (url) => ({ ok: url.endsWith('/releases/latest'), json: async () => RELEASE }) });
    assert.ok(r.out.some((l) => /commit of v1\.4\.0 cannot be read/.test(l)));
    assert.deepEqual(gh2.writes(), []);
    // an open issue stays open, and no PR is made with the token: the state of the SHA pins is unknown
    const open = fakeGh([{ number: 7, state: 'open', user: bot, title: 't', body: '<!-- teamwain-update v1 for=v1.4.0 -->' }]);
    const pat = { call: async () => { throw new Error('must not be called'); } };
    await go(dir, { client: open, patClient: pat, env: { TEAMWAIN_UPDATE_TOKEN: 'x' }, fetchImpl: async (url) => ({ ok: url.endsWith('/releases/latest'), json: async () => RELEASE }) });
    assert.deepEqual(open.writes(), []);
    assert.equal(open.st.issues[0].state, 'open');
    // with the token: the pins-only PR moves the SHA of the older release
    const puts = [];
    const prPat = { call: async (m, p, b) => { if (m === 'PUT') puts.push([p.split('/contents/')[1], Buffer.from(b.content, 'base64')]); if (m === 'GET' && p.includes('/pulls?')) return []; if (p.includes('/git/ref/')) return { object: { sha: 's' } }; if (p.includes('/compare/')) return { ahead_by: puts.length, behind_by: 0, files: puts.map(([filename, c]) => ({ filename, status: 'modified', sha: createHash('sha1').update(`blob ${c.length}\0${c}`).digest('hex') })) }; if (m === 'GET') return { sha: 'b' }; return p.endsWith('/pulls') ? { number: 12 } : {}; } };
    await go(dir, { client: fakeGh(), patClient: prPat, fetchImpl: f, env: { TEAMWAIN_UPDATE_TOKEN: 'x' } });
    assert.ok(puts.length > 0 && puts.every(([, c]) => c.toString().includes(`@${NEW} # v1.4.0`)));
    // an unreadable list writes nothing even when a tag pin beside the SHA is outdated
    const mixed = project(OLD);
    writeFileSync(join(mixed, '.github', 'workflows', 'zz.yml'), 'jobs:\n  a:\n    uses: teamwain/teamwain/.github/workflows/teamwain-lib-help.yml@v1.0.0\n');
    const gh4 = fakeGh();
    await go(mixed, { client: gh4, fetchImpl: async (url) => (url.includes('tags?') ? { ok: false } : f(url, { headers: {} })) });
    assert.deepEqual(gh4.writes(), []);
    const tagOnly = [];
    await go(project('v1.2.3'), { client: fakeGh(), fetchImpl: async (url) => { tagOnly.push(url); return { ok: true, json: async () => RELEASE }; } });
    assert.equal(tagOnly.length, 1, 'no SHA pin = no extra public call');
  });
  test('fetchLatest accepts only an exact tag', async () => {
    assert.deepEqual(await fetchLatest(fetchOf({ tag_name: 'v2.0.1', html_url: 'u', body: 'b' })), { tag: 'v2.0.1', url: 'u', body: 'b' });
    assert.equal(await fetchLatest(fetchOf({ tag_name: 'v2' })), null);
  });
});
