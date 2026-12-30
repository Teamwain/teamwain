// T38 (#493): the task `dead-code` with a fake knip and a fake GitHub client, and the shape of the reusable workflow. No network, no real knip run.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MARK_TAG } from '#core/checks/wiring-guard.mjs';
import { KNIP_VERSION } from '#core/checks/dead-code.mjs';
import { run, whySkipped } from '../dead-code.mjs';

const REPO = join(import.meta.dirname, '..', '..', '..');
const row = (file, o = {}) => ({ file, files: [], dependencies: [], devDependencies: [], ...o });
const report = { issues: [row('a.mjs', { files: [{ name: 'a.mjs' }] }), row('package.json', { dependencies: [{ name: 'left-pad' }], devDependencies: [{ name: 'chalk' }] }), row('b.mjs', { files: [{ name: 'b.mjs' }] }), row('c.mjs')] };

function project(files = {}, config = { schemaVersion: 1, project: { repo: 'o/r', defaultBranch: 'main', timezone: 'UTC', language: 'en' }, trust: { actors: ['o'] }, adapters: { deploy: 'none', approve: 'none', notify: 'console' } }) {
  const dir = mkdtempSync(join(tmpdir(), 'dead-code-'));
  writeFileSync(join(dir, 'teamwain.config.json'), JSON.stringify(config));
  for (const [f, text] of Object.entries(files)) { mkdirSync(join(dir, f, '..'), { recursive: true }); writeFileSync(join(dir, f), text); }
  return dir;
}
const lines = () => { const out = []; return { out, say: (l) => out.push(l) }; };

describe('the task', () => {
  test('whySkipped reads the profile of the config and the package.json', () => {
    assert.equal(whySkipped(project()), 'skip.noPackage');
    assert.equal(whySkipped(project({ 'package.json': '{}' })), null);
    assert.equal(whySkipped(project({ 'package.json': '{}' }, { app: { profile: 'python-data' } })), 'skip.python');
  });
  test('--scan writes the filtered result and ok=true; findings never fail the run', async () => {
    const root = project({ 'package.json': '{}', 'a.mjs': `// ${MARK_TAG}(#9): later\n`, 'b.mjs': 'export {};\n' });
    const gh = join(root, 'out.txt');
    const l = lines();
    const code = await run({ env: { GITHUB_WORKSPACE: root, RUNNER_TEMP: root, GITHUB_OUTPUT: gh }, argv: ['--scan'], out: l.say, knip: () => ({ ok: true, report, seconds: 3 }) });
    assert.equal(code, 0);
    const result = JSON.parse(readFileSync(join(root, 'dead-code.json'), 'utf8'));
    assert.deepEqual([result.files, result.dependencies, result.version], [['b.mjs'], ['chalk', 'left-pad'], KNIP_VERSION]);
    assert.match(readFileSync(gh, 'utf8'), /ok=true/);
  });
  test('--scan: a knip crash is a warning and exit 0; a skipped project does not call knip', async () => {
    const root = project({ 'package.json': '{}' });
    const l = lines();
    assert.equal(await run({ env: { GITHUB_WORKSPACE: root, RUNNER_TEMP: root }, argv: ['--scan'], out: l.say, knip: () => ({ ok: false, reason: 'boom' }) }), 0);
    assert.match(l.out.join('\n'), /::warning::dead-code: the scan did not finish \(boom\)/);
    let called = false;
    assert.equal(await run({ env: { GITHUB_WORKSPACE: project(), RUNNER_TEMP: root }, argv: ['--scan'], out: l.say, knip: () => { called = true; return { ok: false, reason: 'x' }; } }), 0);
    assert.equal(called, false);
  });
  test('--check says skip=true for a project without package.json', async () => {
    const root = project();
    const gh = join(root, 'out.txt');
    assert.equal(await run({ env: { GITHUB_WORKSPACE: root, GITHUB_OUTPUT: gh }, argv: ['--check'], out: () => {} }), 0);
    assert.match(readFileSync(gh, 'utf8'), /skip=true/);
  });
  test('--report creates the issue with both labels, then closes it when clean', async () => {
    const root = project({ 'dead-code-in/dead-code.json': JSON.stringify({ v: 1, files: ['b.mjs'], dependencies: [] }) });
    const calls = [];
    let existing = [];
    const client = {
      paginate: async () => existing,
      call: async (method, path, body) => { calls.push([method, path, body]); if (method === 'GET') { const e = new Error('nf'); e.status = 404; throw e; } return { number: 77 }; },
    };
    const env = { GITHUB_WORKSPACE: root, RUNNER_TEMP: root, GITHUB_REPOSITORY: 'o/r' };
    assert.equal(await run({ env, argv: ['--report'], out: () => {}, client }), 0);
    const post = calls.find(([m, p]) => m === 'POST' && p === '/repos/o/r/issues');
    assert.deepEqual(post[2].labels, ['teamwain:dead-code', 'teamwain:ceka-na-info']);
    assert.equal(post[2].title, 'Unused code: 1 file');
    writeFileSync(join(root, 'dead-code-in', 'dead-code.json'), JSON.stringify({ v: 1, files: [], dependencies: [] }));
    existing = [{ number: 77, state: 'open', title: post[2].title, body: post[2].body, user: { type: 'Bot' } }];
    calls.length = 0;
    assert.equal(await run({ env, argv: ['--report'], out: () => {}, client }), 0);
    assert.ok(calls.some(([m, p, b]) => m === 'PATCH' && p === '/repos/o/r/issues/77' && b.state === 'closed'));
  });
  test('--report: a wrong shape of the result is exit 2; a refused write is a warning and exit 0', async () => {
    const root = project({ 'dead-code-in/dead-code.json': JSON.stringify({ v: 1, files: 'x' }) });
    const env = { GITHUB_WORKSPACE: root, RUNNER_TEMP: root, GITHUB_REPOSITORY: 'o/r' };
    assert.equal(await run({ env, argv: ['--report'], out: () => {}, client: {} }), 2);
    writeFileSync(join(root, 'dead-code-in', 'dead-code.json'), JSON.stringify({ v: 1, files: ['b'], dependencies: [] }));
    const l = lines();
    assert.equal(await run({ env, argv: ['--report'], out: l.say, client: { paginate: async () => { throw new Error('403 forbidden'); } } }), 0);
    assert.match(l.out.join('\n'), /::warning::dead-code: nothing was written/);
  });
  test('no mode is exit 2', async () => assert.equal(await run({ env: { GITHUB_WORKSPACE: project() }, argv: [], out: () => {} }), 2));
});

describe('the workflow shape', () => {
  const wf = readFileSync(join(REPO, '.github', 'workflows', 'teamwain-lib-dead-code.yml'), 'utf8').split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
  const job = (id) => wf.split(new RegExp(`^  ${id}:$`, 'm'))[1]?.split(/^  \w[\w-]*:$/m)[0] ?? '';
  test('the scan job has no write permission and no secret; the report job runs no project code', () => {
    assert.match(job('scan'), /permissions:\n {6}contents: read\n/);
    assert.doesNotMatch(job('scan'), /secrets\.|issues: write|github\.token/);
    assert.match(job('report'), /issues: write/);
    assert.doesNotMatch(job('report'), /INSTALL_COMMAND|install-command/);
  });
  test('knip never fails the run: the workflow names no version and no exit-code flag (the task owns them)', () => assert.doesNotMatch(wf, /knip@|--no-exit-code/));
});
