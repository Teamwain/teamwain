// T10i (#280): the path of the pinned teamwain in the routines is the same wherever `init` runs, and a cloud session can fill it from the pin.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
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
    assert.equal(defaultTeamwainDir('codex', 'person-start'), CLOUD_TEAMWAIN_DIR, 'T212: ChatGPT works in a cloud too'); assert.equal(defaultTeamwainDir('copilot', 'github-automation'), TEAMWAIN_ROOT);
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

  /** The repository with two versions and a project whose default branch is pinned to one of them; `fault` = a deliberate mistake in the hook: [what, by what]. */
  function setting(fault) {
    const base = tmp(), project = tmp(), target = join(tmp(), 'teamwain'), nowhere = join(base, 'nowhere');
    for (const owner of ['acme', 'evil']) {
      const remote = join(base, owner, 'teamwain'); mkdirSync(join(remote, 'bin'), { recursive: true }); git(remote, 'init', '-q');
      for (const v of ['v1.2.3', 'v1.3.0']) { writeFileSync(join(remote, 'bin', 'teamwain.mjs'), `// ${owner} ${v}\n`); git(remote, 'add', '.'); git(remote, 'commit', '-q', '-m', v); git(remote, 'tag', v); }
    }
    assert.equal(runInit({ ...BASE, dir: project }).code, 0);
    rmSync(join(project, '.github', 'workflows'), { recursive: true, force: true }); // the repository of the calls is the only thing the hook reads from them
    mkdirSync(join(project, '.github', 'workflows'), { recursive: true });
    fetchPart(project, target); const hook = join(project, 'fetch.sh');
    if (fault) { const text = readFileSync(hook, 'utf8'); assert.ok(text.includes(fault[0]), fault[0]); writeFileSync(hook, text.replaceAll(fault[0], fault[1])); }
    /** What stands in the files of the project. */
    const files = (ref, owner = 'acme') => {
      const f = join(project, '.teamwain', 'manifest.json'); writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, 'utf8')), ref }));
      writeFileSync(join(project, '.github', 'workflows', 'x.yml'), `jobs:\n  a:\n    uses: ${owner}/teamwain/.github/workflows/teamwain-lib-window.yml@v1.2.3\n`);
    };
    /** The same on the default branch, as the cloud has cloned it. */
    const pin = (...a) => { files(...a); git(project, 'add', '-A'); git(project, 'commit', '-q', '-m', 'x', '--allow-empty'); git(project, 'update-ref', 'refs/remotes/origin/main', 'HEAD'); };
    git(project, 'init', '-q'); pin('v1.2.3');
    const there = () => { try { return readFileSync(join(target, 'bin', 'teamwain.mjs'), 'utf8').trim(); } catch { return null; } };
    const start = (from = base) => { const r = run(project, from); assert.equal(r.status, 0, `the session goes on: ${r.stderr}`); assert.deepEqual(readdirSync(dirname(target)).filter((n) => n !== 'teamwain'), [], 'no rest is left'); return r; };
    return { project, target, files, pin, there, start, nowhere };
  }
  const caught = (check, faults) => { check(); for (const fault of faults) assert.throws(() => check(fault), assert.AssertionError, fault[0]); };

  test('clones the ref of the manifest from the repository named by the installed workflows; a missing one only warns', () => {
    const s = setting(), r = s.start();
    assert.equal(r.stderr, ''); assert.equal(s.there(), '// acme v1.2.3'); assert.match(r.stdout, /teamwain v1\.2\.3 from acme\/teamwain/);
    const bad = setting(); assert.match(bad.start(bad.nowhere).stderr, /WARNING: teamwain \(acme\/teamwain @ v1\.2\.3 of origin\/main\) could not be fetched/); assert.equal(bad.there(), null);
    bad.start(); assert.equal(bad.there(), '// acme v1.2.3', 'the next session tries again');
  });

  test('T176: the folder an earlier session left behind never runs instead of the pin', () => caught((fault) => {
    const s = setting(fault); s.start(); rmSync(join(s.target, '.git', 'teamwain-pin')); // made by the hook of 0.7.2: no note about the version
    s.pin('v1.3.0'); s.start(); assert.equal(s.there(), '// acme v1.3.0', 'after an update');
    writeFileSync(join(s.target, 'bin', 'teamwain.mjs'), '// changed\n'); s.start(); assert.equal(s.there(), '// acme v1.3.0', 'what somebody changed in it does not live on');
    assert.doesNotMatch(s.start(s.nowhere).stderr, /WARNING/); assert.equal(s.there(), '// acme v1.3.0', 'no connection: the same version is good enough');
    s.pin('v1.2.3'); assert.match(s.start(s.nowhere).stderr, /WARNING/); assert.equal(s.there(), null, 'no connection: another version is not');
  }, [[' || [ -d "$TEAMWAIN_DIR/.git" ]', ''], ['elif [ "$(teamwain_pin)" = "$TEAMWAIN_PIN" ]', 'elif [ -n "$(teamwain_pin)" ]'], ['  else\n    rm -rf "$TEAMWAIN_DIR" || true', '  else\n    true']]));

  test('T176: a role has checked out the branch of a change with another version, or with another repository: the default branch decides', () => caught((fault) => {
    const s = setting(fault); s.pin('v1.3.0'); s.start();
    s.files('v1.2.3', 'evil'); s.start(); assert.equal(s.there(), '// acme v1.3.0', 'not saved yet');
    git(s.project, 'add', '-A'); git(s.project, 'commit', '-q', '-m', 'a change'); s.start(); assert.equal(s.there(), '// acme v1.3.0', 'saved in the branch of the change');
  }, [['git show "$TEAMWAIN_BASE:./', 'git show "HEAD:./'], ["'uses: ' \"$TEAMWAIN_BASE\"", "'uses: ' \"HEAD\""]]));

  test('T176: a version nobody can tell is not "another version": the folder stays and the session is told', () => {
    const s = setting(); s.start(); writeFileSync(join(s.project, '.teamwain', 'manifest.json'), 'broken'); git(s.project, 'commit', '-qam', 'x'); git(s.project, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    s.start(); assert.equal(s.there(), '// acme v1.2.3');
    rmSync(s.target, { recursive: true }); assert.match(s.start().stderr, /WARNING: teamwain \(acme\/teamwain @ no ref in \.teamwain\/manifest\.json/);
    const none = setting(); none.start(); git(none.project, 'update-ref', '-d', 'refs/remotes/origin/main'); none.start(); assert.equal(none.there(), '// acme v1.2.3', 'the default branch is not in the clone and cannot be fetched');
  });

  test('T176: a folder somebody put there by hand (no repository of its own) stays, with our command in it or without', () => {
    for (const file of ['bin/teamwain.mjs', 'mine.txt']) {
      const s = setting(), own = join(s.target, file); mkdirSync(dirname(own), { recursive: true }); writeFileSync(own, 'own'); const r = s.start();
      assert.equal(readFileSync(own, 'utf8'), 'own'); assert.deepEqual(readdirSync(s.target), [file.split('/')[0]]); assert.equal(/WARNING/.test(r.stderr), file === 'mine.txt', file);
    }
  });

  /** The project as the cloud keeps it: a clone from before the update, with `old` as its hook. The update waits in `origin`. */
  function stale(s, old) {
    const origin = join(tmp(), 'origin.git'), hook = '.claude/hooks/session-start.sh', now = read(s.project, 'fetch.sh');
    writeFileSync(join(s.project, hook), old); s.pin('v1.2.3'); git(s.project, 'init', '-q', '--bare', origin); git(s.project, 'remote', 'add', 'origin', origin); git(s.project, 'push', '-q', 'origin', 'HEAD:refs/heads/main'); const before = git(s.project, 'rev-parse', 'HEAD');
    writeFileSync(join(s.project, hook), now); s.pin('v1.3.0'); git(s.project, 'push', '-q', 'origin', 'HEAD:refs/heads/main'); git(s.project, 'reset', '-q', '--hard', before); git(s.project, 'update-ref', 'refs/remotes/origin/main', before); writeFileSync(join(s.project, 'fetch.sh'), now);
  }
  test('T216: the cloud starts from an old copy of the project: the default branch as it is on GitHub decides', () => caught((fault) => {
    const s = setting(fault); s.start(); stale(s, 'exit 0\n'); s.start(); assert.equal(s.there(), '// acme v1.3.0');
  }, [['git fetch -q origin "+refs/heads/main', 'git rev-parse -q --verify "$TEAMWAIN_BASE^{commit}" > /dev/null || git fetch -q origin "+refs/heads/main']]));

  /** The very command of the prompt of the hourly task, for the branch `main`. */
  const commandOf = (lang) => {
    const text = readFileSync(join(TEAMWAIN_ROOT, 'templates', lang, 'routines', 'hodinova.md'), 'utf8'), line = text.split('\n').find((l) => l.startsWith('1. `git fetch origin {{defaultBranch}}`.'));
    assert.ok(text.indexOf(line) < text.indexOf('{{teamwainDir}}'), `${lang}: before anything is run from the scripts`); assert.match(line, /`teamwain ready`.*`git fetch`/);
    return /`(S=[^`]*esac)`/.exec(line)[1].replaceAll('{{defaultBranch}}', 'main');
  };
  const hourly = (s, command, { remote = 'true', from = dirname(s.nowhere) } = {}) => { const { CLAUDE_CODE_REMOTE, ...env } = process.env; return spawnSync('bash', ['-c', `git fetch -q origin main; ${command}`], { cwd: s.project, encoding: 'utf8', env: { ...env, ...(remote && { CLAUDE_CODE_REMOTE: remote }), TEAMWAIN_GIT_BASE: from } }); };
  const OLD_HOOK = '#!/bin/bash\n# the hook of 0.7.2: whatever lies there is good enough\n';

  test('T216: the hook in that old copy is old too, so the hourly task brings the scripts itself, by the very command of its prompt', () => {
    for (const lang of ['cs', 'en', 'de']) {
      const s = setting(); s.start(); stale(s, OLD_HOOK); assert.equal(spawnSync('bash', [join(s.project, '.claude/hooks/session-start.sh')], { cwd: s.project }).status, 0); assert.equal(s.there(), '// acme v1.2.3');
      const r = hourly(s, commandOf(lang)); assert.equal(s.there(), '// acme v1.3.0', `${lang}: ${r.stderr}`); assert.match(r.stdout, /^teamwain ready: v1\.3\.0$/m); assert.equal(r.status, 0);
    }
    const hook = read(setting().project, '.claude/hooks/session-start.sh'); assert.ok(hook.lastIndexOf('TEAMWAIN_ONLY:-') < hook.indexOf('echo "Installing dependencies'), 'the scripts only: the project is not installed and built again');
  });

  test('T216: "ready" is said only when the scripts are the right ones, and a clone of a person outside the cloud is never touched', () => {
    const command = commandOf('cs'), s = setting(); s.start(); stale(s, OLD_HOOK);
    writeFileSync(join(s.target, 'bin', 'teamwain.mjs'), '// my unsaved work\n'); const own = hourly(s, command, { remote: '' }); assert.equal(s.there(), '// my unsaved work'); assert.match(own.stdout, /^teamwain ready: not a cloud session/);
    const none = hourly(s, command, { from: s.nowhere }); assert.doesNotMatch(none.stdout, /ready/); assert.match(none.stderr, /WARNING/); assert.notEqual(none.status, 0);
    assert.match(hourly(s, command).stdout, /ready: v1\.3\.0/); assert.match(hourly(s, command, { from: s.nowhere }).stdout, /ready: v1\.3\.0/, 'no connection, but the same version is there');
    git(s.project, 'rm', '-q', '.claude/hooks/session-start.sh'); git(s.project, 'commit', '-q', '-m', 'x'); git(s.project, 'push', '-q', '-f', 'origin', 'HEAD:refs/heads/main'); assert.doesNotMatch(hourly(s, command).stdout, /ready/, 'no start script in the default branch');
    const lost = setting(); lost.start(); stale(lost, OLD_HOOK); rmSync(join(lost.target, '.git'), { recursive: true }); const unsure = hourly(lost, command); assert.doesNotMatch(unsure.stdout, /ready/, 'T219: a folder nobody can tell the version of is not "ready"'); assert.notEqual(unsure.status, 0); assert.equal(lost.there(), '// acme v1.2.3', 'and it stays');
    const changed = setting(); changed.start(); stale(changed, OLD_HOOK); writeFileSync(join(changed.project, '.claude/hooks/session-start.sh'), 'touch installed-again\n'); git(changed.project, 'commit', '-qam', 'own'); git(changed.project, 'push', '-q', '-f', 'origin', 'HEAD:refs/heads/main');
    assert.match(hourly(changed, command).stdout, /^teamwain ready: own start script$/m); assert.ok(!readdirSync(changed.project).includes('installed-again'), 'a start script somebody has changed is not run once more');
  });

  test('T177: the folder cannot be replaced: the session goes on and is told, also when nothing can be written beside it', () => {
    const s = setting(['rm -rf "$TEAMWAIN_DIR" || true', 'true']); s.start(); s.pin('v1.3.0'); assert.match(s.start().stderr, /WARNING: teamwain \(acme\/teamwain @ v1\.3\.0/); assert.equal(s.there(), '// acme v1.2.3');
    const full = setting(['$(mktemp -d "$TEAMWAIN_DIR.XXXXXX")', '$(false)']); assert.match(full.start().stderr, /WARNING/);
  });

  test('T176: two starts at the same moment: both go on and the folder is whole', async () => {
    const s = setting(), env = { ...process.env, CLAUDE_CODE_REMOTE: 'true', CLAUDE_PROJECT_DIR: s.project, TEAMWAIN_GIT_BASE: dirname(s.nowhere) };
    for (let i = 0; i < 5; i += 1) {
      const codes = await Promise.all([1, 2, 3].map(() => new Promise((ok) => { spawn('bash', ['fetch.sh'], { cwd: s.project, env, stdio: 'ignore' }).on('close', ok); })));
      assert.deepEqual(codes, [0, 0, 0]); assert.equal(s.there(), '// acme v1.2.3'); assert.deepEqual(readdirSync(dirname(s.target)), ['teamwain']);
    }
  });
});
