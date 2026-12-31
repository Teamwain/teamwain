// T59-G14 (#1145): the tests of a change made by an AI session start by themselves; `actions: write` stays out of the job with the AI and out of the job that handles its result.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { parse } from 'yaml';
import { resolveTask } from '../run-task.mjs';
import { isSessionBranch, run } from '../session-tests.mjs';
import { TEMPLATE_DIR, WF_DIR, evalIf, jobsOf, read } from './wf-helpers.mjs';

const KINDS = [{ kind: 'codex', ai: 'codex', branch: 'codex/issue-7-99' }, { kind: 'agent', ai: 'agent', branch: 'agent/gemini-issue-7-99' }];
const lib = (k) => parse(read(join(WF_DIR, `teamwain-lib-${k}-session.yml`)));
const tpl = (k) => parse(read(join(TEMPLATE_DIR, `${k}-session.yml`)));
/** The grant of the caller installed before this change; it must stay enough for the new library. */
const OLD_GRANT = { contents: 'write', 'pull-requests': 'write', issues: 'write' };
const RANK = { none: 0, read: 1, write: 2 };

function inTemp(fn) { const dir = mkdtempSync(join(tmpdir(), 'session-tests-')); try { return fn(dir); } finally { rmSync(dir, { recursive: true, force: true }); } }

for (const { kind, ai, branch } of KINDS) {
  describe(`${kind}-session`, () => {
    test('no job of the library (the AI, publish) has `actions: write`; in the caller only the job `tests` has it', () => {
      const jobs = lib(kind).jobs;
      assert.ok(jobs[ai] && jobs.publish);
      for (const [id, j] of Object.entries(jobs)) { assert.equal(typeof j.permissions, 'object', id); assert.equal(j.permissions.actions, undefined, id); }
      const caller = tpl(kind).jobs;
      assert.deepEqual(Object.keys(caller), ['session', 'tests']);
      assert.deepEqual(caller.tests.permissions, { actions: 'write', contents: 'read', issues: 'write' });
    });

    test('an old caller stays valid: the library asks for nothing above the old grant, needs no new input or secret, and the session job still grants the same', () => {
      const doc = lib(kind);
      for (const [id, j] of Object.entries(doc.jobs)) for (const [k, v] of Object.entries(j.permissions)) assert.ok(RANK[v] <= RANK[OLD_GRANT[k] ?? 'none'], `${id}: ${k}: ${v}`);
      const session = tpl(kind).jobs.session;
      assert.deepEqual(session.permissions, OLD_GRANT);
      for (const [k, i] of Object.entries(doc.on.workflow_call.inputs)) if (i.required) assert.ok(k in session.with, k);
      assert.equal(doc.on.workflow_call.secrets, undefined);
      assert.equal(doc.on.workflow_call.outputs.branch.value, kind === 'codex' ? '${{ jobs.publish.outputs.branch || jobs.own-server.outputs.branch }}' : '${{ jobs.publish.outputs.branch }}');
    });

    test('the job `tests`: only with a branch, never fails the session, reads the default branch and only the name of the change', () => {
      const j = tpl(kind).jobs.tests;
      assert.equal(j.needs, 'session');
      assert.equal(j['continue-on-error'], true);
      const cond = j.if.replace(/^\$\{\{|\}\}$/g, '');
      assert.equal(evalIf(cond, { 'needs.session.outputs.branch': '' }), false);
      assert.equal(evalIf(cond, { 'needs.session.outputs.branch': branch }), true);
      assert.equal(evalIf(cond, { 'needs.session.outputs.branch': branch }, { cancelled: true }), false);
      const task = resolveTask(j.steps.at(-1).with.task);
      assert.ok(task.ok, task.reason); assert.match(task.script, /scripts\/workflows\/session-tests\.mjs$/);
      assert.deepEqual(j.steps[0].with, { ref: '__DEFAULT_BRANCH__', 'persist-credentials': false });
      assert.ok(j.steps.every((s) => !s.run));
      assert.deepEqual(j.steps.at(-1).env, { GITHUB_TOKEN: '${{ github.token }}', TEAMWAIN_SESSION_BRANCH: '${{ needs.session.outputs.branch }}', TEAMWAIN_SESSION_ISSUE: '${{ inputs.issue }}' });
      assert.doesNotMatch(jobsOf(read(join(TEMPLATE_DIR, `${kind}-session.yml`))).tests, /secrets\.|download-artifact/);
    });

    // RUNS the bash of the publish step on a real repository with a stub of `gh`; `listed` = the list of files the machine of the agent claims
    const publish = (file, listed, { submodule = false, moveFrom, linkAndFiles = 0 } = {}) => inTemp((dir) => {
      const work = join(dir, 'work'); const bin = join(dir, 'bin');
      const git = (...a) => { const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...a], { cwd: work, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout; };
      mkdirSync(join(work, 'result'), { recursive: true }); mkdirSync(bin);
      git('init', '-q', '-b', 'main');
      spawnSync('git', ['init', '-q', '--bare', join(dir, 'origin.git')]); git('remote', 'add', 'origin', join(dir, 'origin.git'));
      writeFileSync(join(work, 'teamwain.config.json'), '{}'); git('add', 'teamwain.config.json'); git('commit', '-qm', 'base');
      mkdirSync(dirname(join(work, file)), { recursive: true });
      if (moveFrom) { // the file is on the default branch under `moveFrom`, the patch only moves it
        mkdirSync(dirname(join(work, moveFrom)), { recursive: true }); writeFileSync(join(work, moveFrom), 'on: push\njobs: {}\n'); git('add', moveFrom); git('commit', '-qm', 'workflow');
        git('mv', moveFrom, file);
      } else { writeFileSync(join(work, file), 'x\n'); git('add', file); }
      if (linkAndFiles) { // a symlink that sorts first, then thousands of empty files
        symlinkSync('/etc/passwd', join(work, '0-link')); writeFileSync(join(work, 'empty'), ''); git('add', '0-link', 'empty');
        const blob = git('rev-parse', ':empty').trim();
        const r = spawnSync('git', ['update-index', '--add', '--index-info'], { cwd: work, input: Array.from({ length: linkAndFiles }, (_, i) => `100644 ${blob}\tmany/${i}\n`).join('') }); assert.equal(r.status, 0);
      }
      if (submodule) { // a submodule that its own `.gitmodules` hides from a plain `git diff`
        writeFileSync(join(work, '.gitmodules'), '[submodule "vendor"]\n\tpath = vendor\n\turl = https://example.invalid/x.git\n\tignore = all\n'); git('add', '.gitmodules');
        git('update-index', '--add', '--cacheinfo', `160000,${git('rev-parse', 'HEAD').trim()},vendor`);
      }
      const patch = git('diff', '--cached', '--binary', '--ignore-submodules=none'); git('reset', '-q', '--hard');
      writeFileSync(join(work, 'result', 'changes.patch'), patch); writeFileSync(join(work, 'result', 'files.nul'), `${listed}\0`); writeFileSync(join(work, 'result', 'final.clean.md'), 'done\n');
      writeFileSync(join(bin, 'gh'), '#!/bin/sh\ncase "$*" in *"/pulls "*) echo 5 ;; *--jq*) echo "[]" ;; esac\n'); chmodSync(join(bin, 'gh'), 0o755);
      const out = join(dir, 'out'); writeFileSync(out, '');
      const step = lib(kind).jobs.publish.steps.find((s) => s.id === 'publish');
      const env = { PATH: `${bin}:${process.env.PATH}`, HOME: dir, RUNNER_TEMP: dir, GITHUB_OUTPUT: out, GITHUB_REPOSITORY: 'o/r', GITHUB_RUN_ID: '99', GITHUB_SERVER_URL: 'https://github.com', ISSUE: '7', ROLE: 'implementer', AGENT: 'gemini', DEFAULT_BRANCH: 'main', LABEL_RUNNING: 'a', LABEL_READY: 'b', LABEL_REVIEW: 'c' };
      const r = spawnSync('bash', ['-c', step.run], { cwd: work, env, encoding: 'utf8', timeout: 20_000 });
      const pushed = spawnSync('git', ['--git-dir', join(dir, 'origin.git'), 'branch', '--list'], { encoding: 'utf8' }).stdout.trim();
      return { status: r.status, log: r.stdout + r.stderr, output: readFileSync(out, 'utf8'), pushed, refused: existsSync(join(work, 'result', 'refused.md')) };
    });

    test('publish hands over the branch of an ordinary change, and the name passes the check of the tests job', () => {
      const r = publish('src/a.txt', 'src/a.txt');
      assert.equal(r.status, 0, r.log);
      assert.equal(r.output, `branch=${branch}\n`);
      assert.equal(r.pushed, branch);
      assert.ok(isSessionBranch(branch, '7', '99'));
    });

    test('a change of `.github/**` is refused before any test can start, also when the list from the machine of the agent hides it', () => {
      for (const listed of ['.github/workflows/pr-tests.yml', 'src/a.txt']) {
        const r = publish('.github/workflows/pr-tests.yml', listed);
        assert.notEqual(r.status, 0); assert.ok(r.refused, r.log);
        assert.equal(r.output, ''); assert.equal(r.pushed, '');
      }
    });

    test('a submodule hidden by `ignore = all` in the `.gitmodules` of the same patch is refused; both lists of the change ask for submodules', () => {
      const r = publish('src/a.txt', 'src/a.txt', { submodule: true });
      assert.notEqual(r.status, 0); assert.match(r.log, /symlink or a submodule/);
      assert.equal(r.output, ''); assert.equal(r.pushed, '');
      const lists = lib(kind).jobs.publish.steps.find((s) => s.id === 'publish').run.split('\n').filter((l) => /git diff --cached/.test(l));
      assert.equal(lists.length, 2);
      for (const l of lists) assert.match(l, /--ignore-submodules=none/);
    });

    test('a workflow moved out of `.github/**` is refused: the list of files names the old path too', () => {
      const r = publish('src/x.yml', 'src/x.yml', { moveFrom: '.github/workflows/pr-tests.yml' });
      assert.notEqual(r.status, 0); assert.ok(r.refused, r.log);
      assert.equal(r.output, ''); assert.equal(r.pushed, '');
    });

    test('a symlink in front of thousands of files is refused; no `grep -q` reads from a pipe (SIGPIPE + pipefail = "not found")', () => {
      const r = publish('src/a.txt', 'src/a.txt', { linkAndFiles: 12_000 });
      assert.equal(r.status, 1, r.log); assert.match(r.log, /symlink or a submodule/);
      assert.equal(r.output, ''); assert.equal(r.pushed, '');
      assert.doesNotMatch(read(join(WF_DIR, `teamwain-lib-${kind}-session.yml`)), /\| *grep +-[A-Za-z]*q/);
    });
  });
}

describe('session-tests', () => {
  const start = async (env = {}, { failOn, language = 'en', refs = {} } = {}) => {
    const dir = mkdtempSync(join(tmpdir(), 'session-tests-'));
    try {
      const config = JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', '..', 'teamwain.config.json'), 'utf8'));
      config.project = { ...config.project, repo: 'o/r', language };
      writeFileSync(join(dir, 'teamwain.config.json'), JSON.stringify(config));
      const calls = []; const lines = [];
      const client = { call: async (method, path, body) => { calls.push({ method, path, body }); if (failOn?.test(path)) throw new Error('HTTP 403'); const sha = refs[path.split('/git/ref/')[1]]; return sha ? { object: { sha } } : null; } };
      const code = await run({ env: { TEAMWAIN_PROJECT_ROOT: dir, GITHUB_REPOSITORY: 'o/r', GITHUB_RUN_ID: '99', TEAMWAIN_SESSION_ISSUE: '7', TEAMWAIN_SESSION_BRANCH: 'codex/issue-7-99', ...env }, client, out: (l) => lines.push(l) });
      return { code, calls, log: lines.join('\n') };
    } finally { rmSync(dir, { recursive: true, force: true }); }
  };

  test('starts pr-tests.yml on the branch, one call, no comment', async () => {
    const r = await start();
    assert.equal(r.code, 0);
    assert.deepEqual(r.calls, [{ method: 'POST', path: '/repos/o/r/actions/workflows/pr-tests.yml/dispatches', body: { ref: 'codex/issue-7-99' } }]);
  });

  test('the branch of every agent starts the tests', async () => {
    for (const a of ['codex', 'opencode', 'gemini', 'aider', 'muse']) {
      const r = await start({ TEAMWAIN_SESSION_BRANCH: `agent/${a}-issue-7-99` });
      assert.deepEqual(r.calls.map((c) => c.body), [{ ref: `agent/${a}-issue-7-99` }], a);
    }
  });

  test('a branch of another shape, issue or run is never started; the comment does not repeat it', async () => {
    for (const b of ['main', 'codex/issue-8-99', 'codex/issue-7-98', 'agent/evil-issue-7-99', 'codex/issue-7-99/../main', 'codex/issue-7-99-x', 'codex/issue-7-99x', 'codex/issue-7-991', 'agent/aider-issue-7-99-x', 'codex/issue-7-99\nmain', 'refs/heads/codex/issue-7-99', '']) {
      const r = await start({ TEAMWAIN_SESSION_BRANCH: b });
      assert.equal(r.code, 0);
      const writes = r.calls.filter((c) => c.method !== 'GET'); // T257: a branch of another run is compared with the head of the pull request first
      assert.deepEqual(writes.map((c) => c.path), ['/repos/o/r/issues/7/comments'], b);
      assert.match(writes[0].body.body, /`issue-7-99`/);
    }
  });

  test('T257: after a repair the branch of an earlier run starts the tests only when it is the head of that pull request right now', async () => {
    const branch = 'agent/aider-issue-3-55', [a, b] = ['a', 'b'].map((c) => c.repeat(40)), env = { TEAMWAIN_SESSION_BRANCH: branch };
    const posts = (r) => r.calls.filter((c) => c.method === 'POST').map((c) => c.path.split('/repos/o/r/')[1]);
    assert.deepEqual(posts(await start(env, { refs: { 'pull/7/head': a, [`heads/${branch}`]: a } })), ['actions/workflows/pr-tests.yml/dispatches']);
    for (const refs of [{ 'pull/7/head': a, [`heads/${branch}`]: b }, { [`heads/${branch}`]: a }, { 'pull/7/head': a }]) assert.deepEqual(posts(await start(env, { refs })), ['issues/7/comments']);
    assert.deepEqual(posts(await start({ TEAMWAIN_SESSION_BRANCH: 'main' }, { refs: { 'pull/7/head': a, 'heads/main': a } })), ['issues/7/comments']);
  });

  test('tests that did not start: one sentence in the issue in the language of the project, the session stays successful', async () => {
    for (const [language, re] of [['en', /did not start/], ['cs', /nespustily/], ['de', /nicht von selbst gestartet/]]) {
      const r = await start({}, { failOn: /dispatches/, language });
      assert.equal(r.code, 0);
      assert.equal(r.calls.length, 2);
      assert.match(r.calls[1].body.body, re);
      assert.match(r.calls[1].body.body, /PR Tests/);
      assert.doesNotMatch(r.calls[1].body.body, /\n|\{/);
    }
  });

  test('nothing makes the run fail: the comment is refused, the issue number or the config is wrong', async () => {
    assert.equal((await start({}, { failOn: /./ })).code, 0);
    for (const env of [{ TEAMWAIN_SESSION_ISSUE: '7; x' }, { GITHUB_REPOSITORY: 'o/other' }, { TEAMWAIN_PROJECT_ROOT: '/nonexistent' }]) {
      const r = await start(env);
      assert.equal(r.code, 0); assert.deepEqual(r.calls, []); assert.match(r.log, /::warning::/);
    }
  });
});
