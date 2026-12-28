// T10i (#280): the path of the pinned teamwain in the routines is the same wherever `init` runs, and a cloud session can fill it from the pin.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { runInit } from '../init.mjs';
import { stagedInit } from '#core/setup/ci.mjs';
import { CLOUD_TEAMWAIN_DIR, defaultTeamwainDir } from '../teamwain-dir.mjs';
import { TEAMWAIN_ROOT } from '../plan.mjs';
import { tmp, tree, read } from './helpers.mjs';

const BASE = { repo: 'acme/demo', ref: 'v1.2.3', sessions: 'claude-routines', packageJson: 'create' };
const RENDERED = (dir) => tree(dir).filter((f) => f.startsWith('.claude/') || f === 'teamwain.templates.json');

describe('teamwainDir default', () => {
  test('claude-routines = the fixed cloud path, other sessions = the package; an explicit value wins', () => {
    assert.equal(CLOUD_TEAMWAIN_DIR, '/tmp/teamwain');
    assert.equal(defaultTeamwainDir('claude-routines'), CLOUD_TEAMWAIN_DIR);
    for (const s of [undefined, 'none', 'codex', 'copilot']) assert.equal(defaultTeamwainDir(s), TEAMWAIN_ROOT);
    const d = tmp();
    assert.equal(runInit({ ...BASE, dir: d, teamwainDir: '/srv/pin' }).code, 0);
    assert.deepEqual(JSON.parse(read(d, 'teamwain.templates.json')).vars, { teamwainDir: '/srv/pin', 'files.reviewChecklist': 'REVIEW.md' });
  });

  test('local init and `--ci` (staged init) render the same routines, hook, settings and vars; no runner path leaks', () => {
    const local = tmp();
    const ci = tmp();
    assert.equal(runInit({ ...BASE, dir: local }).code, 0);
    assert.equal(stagedInit({ ...BASE, dir: ci }).code, 0);
    const files = RENDERED(local);
    assert.ok(files.length >= 10);
    assert.deepEqual(RENDERED(ci), files);
    for (const f of files) {
      assert.equal(read(ci, f), read(local, f), f);
      assert.ok(!read(local, f).includes(TEAMWAIN_ROOT), `${f} names the package path`);
    }
    assert.deepEqual(JSON.parse(read(ci, 'teamwain.templates.json')).vars, { teamwainDir: CLOUD_TEAMWAIN_DIR, 'files.reviewChecklist': 'REVIEW.md' });
    assert.match(read(local, '.claude/routines/implementator.md'), /node \/tmp\/teamwain\/core\/dispatch\/bin\/claim-input\.mjs/);
  });
});

describe('session-start.sh fetches the pin', () => {
  const git = (cwd, ...a) => { const r = spawnSync('git', a, { cwd, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
  // the fetch part of the rendered hook only (the install / build commands of the project are not under test)
  const fetchPart = (project, dir) => {
    const text = read(project, '.claude/hooks/session-start.sh').split('echo "Installing dependencies')[0].replace(/"\/tmp\/teamwain"/, `"${dir}"`);
    writeFileSync(join(project, 'fetch.sh'), text);
  };
  const run = (project, base) => spawnSync('bash', ['fetch.sh'], { cwd: project, encoding: 'utf8', env: { ...process.env, CLAUDE_CODE_REMOTE: 'true', CLAUDE_PROJECT_DIR: project, TEAMWAIN_GIT_BASE: base } });

  test('clones the ref of the manifest from the repository named by the installed workflows; a present checkout is left alone; a missing ref only warns', () => {
    const base = tmp();
    const remote = join(base, 'acme', 'teamwain');
    mkdirSync(join(remote, 'bin'), { recursive: true });
    git(remote, 'init', '-q');
    writeFileSync(join(remote, 'bin', 'teamwain.mjs'), '// pinned\n');
    git(remote, 'add', '.');
    git(remote, 'commit', '-q', '-m', 'x');
    git(remote, 'tag', 'v1.2.3');
    const project = tmp();
    assert.equal(runInit({ ...BASE, dir: project }).code, 0);
    rmSync(join(project, '.github', 'workflows'), { recursive: true, force: true }); // the repository of the calls is the only thing the hook reads from them
    mkdirSync(join(project, '.github', 'workflows'), { recursive: true });
    writeFileSync(join(project, '.github', 'workflows', 'x.yml'), 'jobs:\n  a:\n    uses: acme/teamwain/.github/workflows/teamwain-lib-window.yml@v1.2.3\n');
    const target = join(tmp(), 'teamwain');
    fetchPart(project, target);
    const r = run(project, base);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stderr, '');
    assert.equal(readFileSync(join(target, 'bin', 'teamwain.mjs'), 'utf8'), '// pinned\n');
    assert.match(r.stdout, /teamwain v1\.2\.3 from acme\/teamwain/);
    const again = run(project, join(base, 'nowhere'));
    assert.equal(again.status, 0);
    assert.equal(again.stdout, '', 'present checkout: nothing fetched');
    const missing = join(tmp(), 'teamwain');
    fetchPart(project, missing);
    const bad = run(project, join(base, 'nowhere'));
    assert.equal(bad.status, 0, 'the session goes on');
    assert.match(bad.stderr, /WARNING: teamwain \(acme\/teamwain @ v1\.2\.3\) could not be fetched/);
  });
});
