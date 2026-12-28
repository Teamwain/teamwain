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

  /** The repository with two versions and a project pinned to one of them; `fault` = a deliberate mistake in the hook: [what, by what]. */
  function setting(fault) {
    const base = tmp(), remote = join(base, 'acme', 'teamwain'), project = tmp(), target = join(tmp(), 'teamwain');
    mkdirSync(join(remote, 'bin'), { recursive: true });
    git(remote, 'init', '-q');
    for (const v of ['v1.2.3', 'v1.3.0']) { writeFileSync(join(remote, 'bin', 'teamwain.mjs'), `// ${v}\n`); git(remote, 'add', '.'); git(remote, 'commit', '-q', '-m', v); git(remote, 'tag', v); }
    assert.equal(runInit({ ...BASE, dir: project }).code, 0);
    rmSync(join(project, '.github', 'workflows'), { recursive: true, force: true }); // the repository of the calls is the only thing the hook reads from them
    mkdirSync(join(project, '.github', 'workflows'), { recursive: true });
    writeFileSync(join(project, '.github', 'workflows', 'x.yml'), 'jobs:\n  a:\n    uses: acme/teamwain/.github/workflows/teamwain-lib-window.yml@v1.2.3\n');
    fetchPart(project, target);
    if (fault) { const f = join(project, 'fetch.sh'), text = readFileSync(f, 'utf8'); assert.ok(text.includes(fault[0]), fault[0]); writeFileSync(f, text.replace(fault[0], fault[1])); }
    const pin = (ref) => { const f = join(project, '.teamwain', 'manifest.json'); writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, 'utf8')), ref })); };
    pin('v1.2.3');
    const there = () => { try { return readFileSync(join(target, 'bin', 'teamwain.mjs'), 'utf8').trim(); } catch { return null; } };
    return { target, pin, there, start: (from = base) => { const r = run(project, from); assert.equal(r.status, 0, `the session goes on: ${r.stderr}`); return r; }, nowhere: join(base, 'nowhere') };
  }

  test('clones the ref of the manifest from the repository named by the installed workflows; a missing one only warns', () => {
    const s = setting(), r = s.start();
    assert.equal(r.stderr, ''); assert.equal(s.there(), '// v1.2.3'); assert.match(r.stdout, /teamwain v1\.2\.3 from acme\/teamwain/);
    const bad = setting(); assert.match(bad.start(bad.nowhere).stderr, /WARNING: teamwain \(acme\/teamwain @ v1\.2\.3\) could not be fetched/); assert.equal(bad.there(), null);
    bad.start(); assert.equal(bad.there(), '// v1.2.3', 'the next session tries again');
  });

  test('T176: the folder an earlier session left behind never runs instead of the pin', () => {
    const check = (fault) => {
      const s = setting(fault); s.start(); rmSync(join(s.target, '.git', 'teamwain-pin')); // made by the hook of 0.7.2: no note about the version
      s.pin('v1.3.0'); s.start(); assert.equal(s.there(), '// v1.3.0', 'after an update');
      writeFileSync(join(s.target, 'bin', 'teamwain.mjs'), '// changed\n'); s.start(); assert.equal(s.there(), '// v1.3.0', 'what somebody changed in it does not live on');
      assert.doesNotMatch(s.start(s.nowhere).stderr, /WARNING/); assert.equal(s.there(), '// v1.3.0', 'no connection: the same version is good enough');
      s.pin('v1.2.3'); assert.match(s.start(s.nowhere).stderr, /WARNING/); assert.equal(s.there(), null, 'no connection: another version is not');
    };
    check();
    for (const fault of [['[ -d "$TEAMWAIN_DIR/.git" ] || ', ''], [' = "$TEAMWAIN_PIN" ]', ' != "" ]'], ['rm -rf "$TEAMWAIN_DIR" "$TEAMWAIN_NEW"', 'true']]) assert.throws(() => check(fault), assert.AssertionError, fault[0]);
  });

  test('T176: a folder somebody put there by hand (no repository of its own) stays', () => {
    const s = setting(); mkdirSync(join(s.target, 'bin'), { recursive: true }); writeFileSync(join(s.target, 'bin', 'teamwain.mjs'), '// own\n');
    const r = s.start(); assert.deepEqual([r.stdout, r.stderr, s.there()], ['', '', '// own']);
  });
});
