// T31a (#645): the steps around the full update: `update-prepare`, `update-render` (the new version's code runs on a COPY, without a token) and the safety rules of the workflow, pinned as text.
import { createHash } from 'node:crypto';
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, existsSync, readFileSync, symlinkSync, writeFileSync, mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { parse } from 'yaml';
import { TASKS, resolveTask } from '../run-task.mjs';
import { run as prepare } from '../update-prepare.mjs';
import { diffTrees, parseConflicts, run as render } from '../update-render.mjs';
import { run as update } from '../update.mjs';
import { runInit } from '../../../core/init/init.mjs';
import { tmp } from '../../../core/init/__tests__/helpers.mjs';
import { parseSyncResult } from '../../../core/update/sync-pr.mjs';
import { REPO, WF_DIR, read, stripComments } from './wf-helpers.mjs';
import { OLD } from '#core/rename/map.mjs';

const wf = read(join(WF_DIR, 'teamwain-lib-update.yml'));
const jobs = parse(wf).jobs;
const steps = jobs.update.steps;
const stepNamed = (re, job = 'update') => jobs[job].steps.find((s) => re.test(s.name ?? ''));
const RELEASE = { tag_name: 'v1.4.0', html_url: 'https://github.com/teamwain/teamwain/releases/tag/v1.4.0', body: '## Pro uživatele\nNová verze.\n' };
const fetchOf = (r) => async () => ({ ok: true, json: async () => r });

function project(ref) {
  const dir = tmp();
  assert.equal(runInit({ dir, repo: 'acme/demo', teamwainDir: '/srv/pin', ref }).code, 0);
  const git = (...a) => spawnSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { encoding: 'utf8' });
  git('init', '-q'); git('add', '-A'); assert.equal(git('commit', '-q', '-m', 'init').status, 0);
  symlinkSync(REPO, join(dir, '.teamwain-new')); // the "checkout of the new version" (untracked, not part of the copy)
  return dir;
}

describe('the workflow keeps the new code away from the token', () => {
  test('three jobs: prepare -> render (the only one that runs the new code) -> update (the only one with the token)', () => {
    assert.deepEqual(Object.keys(jobs), ['prepare', 'render', 'update']);
    assert.deepEqual(jobs.render.needs, 'prepare');
    assert.deepEqual(jobs.update.needs, ['prepare', 'render']);
    assert.match(jobs.render.if, /outputs\.ok == 'true'/);
    assert.match(jobs.update.if, /!cancelled\(\)/); // a skipped / failed render must not stop the plain update
    assert.match(jobs.update.if, /needs\.prepare\.result == 'success'/);
  });
  test('the render JOB has no secret, no token, no environment and only read rights (the whole job is read as text)', () => {
    assert.doesNotMatch(JSON.stringify(jobs.render), /secrets\.|github\.token|TOKEN|GITHUB_TOKEN/i);
    assert.equal(jobs.render.environment, undefined);
    assert.deepEqual(jobs.render.permissions, { contents: 'read' });
    const s = stepNamed(/Fetch the new version/, 'render');
    assert.equal(s.with['persist-credentials'], false);
    assert.equal(s.with.repository, 'teamwain/teamwain');
    assert.equal(s.with.ref, '${{ needs.prepare.outputs.target }}');
    for (const st of jobs.render.steps.filter((x) => /actions\/checkout/.test(x.uses ?? ''))) assert.equal(st.with['persist-credentials'], false);
  });
  test('the list of changes travels as a pinned artifact; the job with the token reads it and nothing of the new version', () => {
    for (const [job, re] of [['render', /upload-artifact@[0-9a-f]{40}$/], ['update', /download-artifact@[0-9a-f]{40}$/]]) assert.ok(jobs[job].steps.some((x) => re.test(x.uses ?? '')), job);
    assert.doesNotMatch(JSON.stringify(jobs.update), /teamwain-new|update-render|actions\/checkout"?,"with":\{[^}]*teamwain\/teamwain/);
    assert.ok(!jobs.update.steps.some((x) => x.with?.repository === 'teamwain/teamwain'), 'no checkout of the new version in the token job');
    assert.equal(jobs.update.steps.filter((x) => JSON.stringify(x).includes('secrets.UPDATE_TOKEN')).length, 1);
  });
  test('prepare gets only the boolean (no value), runs only pinned-version code', () => {
    assert.deepEqual(stepNamed(/Find out whether/, 'prepare').env, { HAS_UPDATE_TOKEN: "${{ secrets.UPDATE_TOKEN != '' }}" });
    assert.ok(!JSON.stringify(jobs.prepare).includes('secrets.UPDATE_TOKEN }}'));
  });
  test('no shell step was added, the tasks are on the allowlist', () => {
    assert.doesNotMatch(stripComments(wf), /^ {6}- run:|^ {8}run:/m);
    for (const task of ['update-prepare', 'update-render']) { assert.ok(TASKS[task]); assert.equal(resolveTask(task, []).ok, true); }
  });
  test('the render process gets a minimal environment (source rule: no spread of process.env)', () => {
    const src = read(join(REPO, 'scripts', 'workflows', 'update-render.mjs'));
    assert.match(src, /const cleanEnv = \(home\) => \(\{ PATH:/);
    assert.doesNotMatch(src, /\.\.\.process\.env|\.\.\.env\b/);
  });
});

describe('update-prepare', () => {
  const go = async (env, release = RELEASE, dir = project('v1.2.3')) => {
    const set = {}; const out = [];
    const code = await prepare({ env: { GITHUB_WORKSPACE: dir, ...env }, fetchImpl: fetchOf(release), out: (l) => out.push(l), setOutput: (k, v) => { set[k] = v; } });
    return { code, set, out };
  };
  test('token + a newer release -> ok and the exact tag', async () => {
    assert.deepEqual((await go({ HAS_UPDATE_TOKEN: 'true' })).set, { ok: 'true', target: 'v1.4.0' });
  });
  test('no token, up to date or an unreadable release -> no output, exit 0', async () => {
    assert.deepEqual((await go({ HAS_UPDATE_TOKEN: 'false' })).set, {});
    assert.deepEqual((await go({})).set, {});
    assert.deepEqual((await go({ HAS_UPDATE_TOKEN: 'true' }, { ...RELEASE, tag_name: 'v1.2.3' })).set, {});
    assert.deepEqual((await go({ HAS_UPDATE_TOKEN: 'true' }, { tag_name: 'latest' })).set, {});
  });
});

describe('update-render (the real migrate + sync of this repository as the "new version")', () => {
  test('the changes of the copy as JSON; the project itself is not touched; the secrets of the parent env do not reach the child', () => {
    const dir = project('v0.1.0');
    const file = join(tmp(), 'sync.json');
    const out = [];
    process.env.SECRET_FOR_TEST = 'sekret-hodnota';
    try { assert.equal(render({ env: { GITHUB_WORKSPACE: dir, TEAMWAIN_UPDATE_TAG: 'v0.9.0', TEAMWAIN_SYNC_JSON: file, RUNNER_TEMP: tmp() }, out: (l) => out.push(l) }), 0, out.join('\n')); } finally { delete process.env.SECRET_FOR_TEST; }
    assert.ok(existsSync(file), out.join('\n'));
    const r = parseSyncResult(readFileSync(file, 'utf8'), 'v0.9.0');
    assert.ok(r.changes.some((c) => c.path === '.github/workflows/update.yml' && c.status === 'modified' && c.text.includes('@v0.9.0')), 'the pins move');
    assert.ok(!readFileSync(join(dir, '.github/workflows/update.yml'), 'utf8').includes('v0.9.0'), 'the project is untouched');
    assert.ok(!JSON.stringify(r).includes('sekret-hodnota'));
    assert.deepEqual(r.conflicts, []);
  });
  test('a workflow the user changed is a conflict: not in the changes, with the original text for the pins', () => {
    const dir = project('v0.1.0');
    const p = join(dir, '.github/workflows/update.yml');
    writeFileSync(p, `${readFileSync(p, 'utf8')}# mine\n`);
    spawnSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qam', 'mine']);
    const file = join(tmp(), 'sync.json');
    render({ env: { GITHUB_WORKSPACE: dir, TEAMWAIN_UPDATE_TAG: 'v0.9.0', TEAMWAIN_SYNC_JSON: file, RUNNER_TEMP: tmp() }, out: () => {} });
    const r = JSON.parse(readFileSync(file, 'utf8'));
    assert.deepEqual(r.conflicts.map((c) => c.path), ['.github/workflows/update.yml']);
    assert.ok(r.conflicts[0].text.includes('# mine'));
    assert.ok(!r.changes.some((c) => c.path === '.github/workflows/update.yml'));
  });
  test('files of the person with the old product name in them are not in the changes', () => {
    const dir = project('v0.1.0'), file = join(tmp(), 'sync.json');
    writeFileSync(join(dir, `${OLD}.js`), `export const ${OLD} = 1;\n`);
    spawnSync('git', ['-C', dir, 'add', '-A']); spawnSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 'mine']);
    render({ env: { GITHUB_WORKSPACE: dir, TEAMWAIN_UPDATE_TAG: 'v0.9.0', TEAMWAIN_SYNC_JSON: file, RUNNER_TEMP: tmp() }, out: () => {} });
    const { changes } = JSON.parse(readFileSync(file, 'utf8'));
    assert.ok(changes.length && !changes.some((c) => [`${OLD}.js`, 'teamwain.js'].includes(c.path)));
  });
  test('a missing tag / a broken copy -> a warning, no file, exit 0 (the update step falls back)', () => {
    const file = join(tmp(), 'sync.json'); const out = [];
    assert.equal(render({ env: { GITHUB_WORKSPACE: tmp(), TEAMWAIN_UPDATE_TAG: 'main', TEAMWAIN_SYNC_JSON: file }, out: (l) => out.push(l) }), 0);
    assert.equal(render({ env: { GITHUB_WORKSPACE: tmp(), TEAMWAIN_UPDATE_TAG: 'v0.9.0', TEAMWAIN_SYNC_JSON: file, RUNNER_TEMP: tmp() }, out: (l) => out.push(l) }), 0);
    assert.ok(!existsSync(file));
    assert.equal(out.filter((l) => l.startsWith('::warning::update-render')).length, 2);
  });
  test('pure parts: conflict lines in three languages with their diff; a rename = added + deleted; binary files refuse the full update', () => {
    assert.deepEqual(parseConflicts(['update: a', 'konflikt: x.yml byl změněn', '--- x.yml', '+++ x.yml', '@@', '-a', '+b', 'sync: 3 files']), [{ path: 'x.yml', diff: '--- x.yml\n+++ x.yml\n@@\n-a\n+b' }]);
    assert.equal(parseConflicts(['Konflikt: y.yml weicht ab', 'conflict: z.yml was changed']).length, 2);
    const base = new Map([['old.yml', Buffer.from('a')], ['same', Buffer.from('s')]]);
    const next = new Map([['new.yml', Buffer.from('a')], ['same', Buffer.from('s')]]);
    assert.deepEqual(diffTrees(base, next, 'v1.0.0', []).changes, [{ path: 'old.yml', status: 'deleted' }, { path: 'new.yml', status: 'added', text: 'a' }]);
    assert.throws(() => diffTrees(new Map(), new Map([['b.bin', Buffer.from([1, 0, 2])]]), 'v1.0.0', []), /small text file/);
  });
});

describe('task update with the prepared JSON', () => {
  const bot = { type: 'Bot' };
  const SECRET = 'ghp_SECRETSECRETSECRET1234';
  function gh({ failPut = false } = {}) {
    const calls = [];
    return { calls, paginate: async () => [], call: async (method, path, body) => {
      calls.push({ method, path, body });
      if (method === 'GET' && path.includes('/pulls?')) return [];
      if (method === 'GET' && path.includes('/compare/')) return { ahead_by: 0, behind_by: 0, files: calls.filter((c) => c.method === 'PUT').map((c) => { const data = Buffer.from(c.body.content, 'base64'); return { filename: c.path.split('/contents/')[1], status: 'added', sha: createHash('sha1').update(`blob ${data.length}\0`).update(data).digest('hex') }; }) };
      if (method === 'GET' && path.includes('/git/ref/')) return { object: { sha: 's' } };
      if (method === 'GET' && path.includes('/contents/.github')) return { sha: 'b' };
      if (method === 'GET' && path.includes('/contents/')) { const e = new Error('404'); e.status = 404; throw e; }
      if (method === 'PUT' && failPut) throw new Error(`PUT ${path} → HTTP 500: Bearer ${SECRET}`);
      if (method === 'POST' && path.endsWith('/pulls')) return { number: 5 };
      if (method === 'POST' && path.endsWith('/issues')) return { number: 6 };
      if (method === 'GET' && /\/labels\//.test(path)) { const e = new Error('404'); e.status = 404; throw e; }
      return {};
    } };
  }
  const prep = (dir, over = {}) => { const f = join(tmp(), 'sync.json'); writeFileSync(f, JSON.stringify({ version: 1, tag: 'v1.4.0', changes: [{ path: 'a.yml', status: 'added', text: 'a' }], conflicts: [], ...over })); return f; };
  const go = async (dir, { client, patClient, json }) => { const out = []; const code = await update({ env: { GITHUB_WORKSPACE: dir, GITHUB_REPOSITORY: 'acme/demo', GITHUB_TOKEN: 'x', TEAMWAIN_UPDATE_TOKEN: SECRET, ...(json ? { TEAMWAIN_SYNC_JSON: json } : {}) }, client, patClient, fetchImpl: fetchOf(RELEASE), out: (l) => out.push(l) }); return { code, out }; };
  test('token + JSON -> the full sync PR (the Contents API puts the files of the JSON)', async () => {
    const dir = project('v1.2.3'); const pat = gh();
    const r = await go(dir, { client: gh(), patClient: pat, json: prep(dir) });
    assert.equal(r.code, 0, r.out.join('\n'));
    assert.ok(pat.calls.some((c) => c.method === 'PUT' && c.path.endsWith('/contents/a.yml')));
  });
  test('token without JSON (the render step did not run / failed) -> the pins-only PR as before', async () => {
    const dir = project('v1.2.3'); const pat = gh();
    await go(dir, { client: gh(), patClient: pat });
    assert.ok(pat.calls.some((c) => c.method === 'PUT' && c.path.includes('/contents/.github/workflows/')));
    assert.ok(!pat.calls.some((c) => c.path.endsWith('/contents/a.yml')));
  });
  test('a JSON for another release or a broken one is ignored with a warning (pins only)', async () => {
    const dir = project('v1.2.3');
    for (const json of [prep(dir, { tag: 'v1.3.0' }), prep(dir, { changes: 'x' })]) {
      const pat = gh();
      const r = await go(dir, { client: gh(), patClient: pat, json });
      assert.equal(r.code, 0);
      assert.ok(!pat.calls.some((c) => c.path.endsWith('/contents/a.yml')));
    }
  });
  test('an API error of the full sync -> the issue as today; the token is in no text and no log line', async () => {
    const dir = project('v1.2.3'); const main = gh();
    const r = await go(dir, { client: main, patClient: gh({ failPut: true }), json: prep(dir) });
    assert.equal(r.code, 0);
    const issue = main.calls.find((c) => c.method === 'POST' && c.path.endsWith('/issues'));
    assert.ok(issue, 'the fallback issue');
    assert.ok(!JSON.stringify([issue, r.out, main.calls]).includes(SECRET));
  });
  test('a refused file name (accent, space) or too many files -> the issue NAMES the file and the reason; no silent pins-only PR', async () => {
    const dir = project('v1.2.3');
    for (const [over, re] of [[{ changes: [{ path: 'Příliš žlutý.yml', status: 'added', text: 'a' }] }, /Příliš žlutý\.yml/], [{ changes: Array.from({ length: 81 }, (_, i) => ({ path: `f${i}.yml`, status: 'added', text: 'x' })) }, /limit is 80/]]) {
      const main = gh(); const pat = gh();
      const r = await go(dir, { client: main, patClient: pat, json: prep(dir, over) });
      assert.equal(r.code, 0);
      assert.ok(!pat.calls.some((c) => c.method === 'PUT'), 'no pins-only PR either');
      assert.match(main.calls.find((c) => c.method === 'POST' && c.path.endsWith('/issues')).body.body, re);
    }
  });
});
