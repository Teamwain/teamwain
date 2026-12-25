// Tests of the PORT (T2d2): the self-check data file (`files.selfCheck`), the plan without a Docs Verify step and the runner on a temp git project. Not in upstream.
// Nothing runs for real: the planned commands are replaced by an injected `exec`.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { cleanGitEnv } from '#core/findings/lib/clean-git-env.mjs';
import { loadSelfCheckData } from '../self-check-data.mjs';
import { planChecks, literalPathProblems } from '../self-check-plan.mjs';
import { main, run } from '../self-check.mjs';

const rm = (d) => rmSync(d, { recursive: true, force: true });
const put = (dir, rel, c) => { mkdirSync(dirname(join(dir, rel)), { recursive: true }); writeFileSync(join(dir, rel), typeof c === 'string' ? c : JSON.stringify(c)); };
const sh = (cwd, ...a) => { const r = spawnSync('git', a, { cwd, env: cleanGitEnv(), encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
const GOOD = { appDirs: ['ui'], suites: [], literalPaths: { roots: ['docs'], extensions: ['md'] }, docsVerify: { requires: '../app-repo', steps: [{ id: 'docs-sync', label: 'docs-sync', bin: 'node', args: ['../app-repo/docs-sync.js'] }] } };

/** A git project whose origin/<branch> is the first commit and whose HEAD adds `changed` files with the given commit subject. */
function gitProject({ selfCheck = null, defaultBranch = 'main', changed = { 'ui/a.ts': 'x\n' }, subject = 'work' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'teamwain-selfcheck-'));
  const files = selfCheck ? { selfCheck: 'deploy/self-check.json' } : {};
  put(dir, 'teamwain.config.json', { schemaVersion: 1, project: { repo: 'acme/demo', defaultBranch }, files });
  if (selfCheck) put(dir, 'deploy/self-check.json', selfCheck);
  sh(dir, 'init', '-q'); sh(dir, 'config', 'user.email', 't@t'); sh(dir, 'config', 'user.name', 't');
  sh(dir, 'add', '-A'); sh(dir, 'commit', '-qm', 'base');
  sh(dir, 'update-ref', `refs/remotes/origin/${defaultBranch}`, 'HEAD');
  for (const [p, c] of Object.entries(changed)) put(dir, p, c);
  sh(dir, 'add', '-A'); sh(dir, 'commit', '-qm', subject);
  return dir;
}

describe('self-check data file (fail closed)', () => {
  test('self-check: not configured = defaults (nothing product-specific is planned)', () => {
    const dir = gitProject();
    try {
      const d = loadSelfCheckData(dir);
      assert.deepEqual([d.appDirs, d.suites, d.docsVerify, d.source], [[], [], null, null]);
    } finally { rm(dir); }
  });
  test('self-check: invalid JSON, wrong shape, duplicate suite id, unsafe path, a symlink = error (exit 2), never "nothing to check"', () => {
    const bad = {
      'wrong shape': [],
      'appDirs absolute': { ...GOOD, appDirs: ['/etc'] },
      'suite with both testDir and bin': { suites: [{ id: 'x', when: ['a/'], testDir: 'a/__tests__', bin: 'node', args: [], label: 'l' }] },
      'suite without when': { suites: [{ id: 'x', testDir: 'a/__tests__' }] },
      'duplicate suite id': { suites: [{ id: 'x', when: ['a/'], testDir: 'a/t' }, { id: 'x', when: ['b/'], testDir: 'b/t' }] },
      'suite command with a path out of the project': { suites: [{ id: 'x', when: ['a/'], label: 'l', bin: '../evil', args: [] }] },
      'docsVerify without steps': { docsVerify: { requires: '../r', steps: [] } },
      'literalPaths with a regex root': { literalPaths: { roots: ['a|b'], extensions: ['md'] } },
    };
    for (const [name, spec] of Object.entries(bad)) {
      const dir = gitProject({ selfCheck: spec });
      try {
        assert.throws(() => loadSelfCheckData(dir), /files\.selfCheck/, name);
        const errs = [];
        assert.equal(main([`--root=${dir}`], { out: () => {}, err: (m) => errs.push(m), exec: () => assert.fail(name) }), 2, name);
        assert.match(errs.join('\n'), /self-check: cannot run/);
      } finally { rm(dir); }
    }
    const dir = gitProject({ selfCheck: GOOD });
    try {
      const out = mkdtempSync(join(tmpdir(), 'teamwain-out-'));
      put(out, 'x.json', GOOD);
      rm(join(dir, 'deploy', 'self-check.json'));
      symlinkSync(join(out, 'x.json'), join(dir, 'deploy', 'self-check.json'));
      assert.throws(() => loadSelfCheckData(dir), /symlink|outside/);
    } finally { rm(dir); }
  });
});

describe('self-check plan of the port', () => {
  test('self-check: without Docs Verify in the config the plan is the upstream one without the step (docs-sync skipped, fallback literal paths)', () => {
    const plan = planChecks(['docs/a.md'], { data: { literalPaths: { roots: ['docs'], extensions: ['md'] } }, addedLines: ['x = "docs/missing.md"'], exists: () => false });
    const sync = plan.find((p) => p.id === 'docs-sync');
    assert.deepEqual([sync.kind, sync.note], ['skip', 'docs-sync přeskočen — chybí APP repo']);
    assert.equal(plan.find((p) => p.id === 'hardcoded-paths').problems.length, 1);
    assert.deepEqual(plan.map((p) => p.id), ['local-checks', 'docs-sync', 'docs-skip', 'hardcoded-paths']);
  });
  test('self-check: with Docs Verify available its steps replace the literal-path fallback; unavailable = skipped like upstream', () => {
    const on = planChecks(['docs/a.md'], { data: GOOD, hasDocsVerify: true });
    assert.ok(on.some((p) => p.id === 'docs-sync' && p.kind === 'run' && p.args[0] === '../app-repo/docs-sync.js'));
    assert.ok(!on.some((p) => p.id === 'hardcoded-paths'));
    const off = planChecks(['docs/a.md'], { data: GOOD, hasDocsVerify: false });
    assert.equal(off.find((p) => p.id === 'docs-sync').kind, 'skip');
    assert.ok(off.some((p) => p.id === 'hardcoded-paths'));
  });
  test('self-check: literal paths with no roots configured find nothing; roots are escaped data, not regex', () => {
    assert.deepEqual(literalPathProblems(['"docs/x.md"'], () => false, {}), []);
    assert.deepEqual(literalPathProblems(['"docs/x.md"'], () => false, { roots: ['docs'], extensions: ['md'] }).length, 1);
  });
  test('self-check: changed file names go only into argv, never a shell string (POUCENI #1145)', () => {
    const plan = planChecks(['ui/$(touch x).ts'], { data: { appDirs: ['ui'] } });
    assert.ok(plan.filter((p) => p.kind === 'run').every((p) => Array.isArray(p.args) && !p.args.join(' ').includes('$(')));
  });
});

describe('self-check runner (temp git project, injected exec)', () => {
  test('self-check: runs local-checks first, base branch comes from the config, a failing command is ❌ with its last output line and exit 1', () => {
    const dir = gitProject({ selfCheck: GOOD, defaultBranch: 'trunk' });
    try {
      const seen = [];
      const exec = (item) => { seen.push(item.id); return item.id === 'npm-test:ui' ? { status: 1, stdout: 'x\nlast line', stderr: '' } : { status: 0 }; };
      const rows = run(dir, { exec });
      assert.equal(seen[0], 'local-checks');
      assert.ok(seen.includes('npm-test:ui'));
      assert.deepEqual(rows.find((r) => r.label === 'npm --prefix ui test'), { icon: '❌', label: 'npm --prefix ui test', msg: 'exit 1: last line' });
      const lines = [];
      assert.equal(main([`--root=${dir}`], { out: (m) => lines.push(m), err: () => {}, exec }), 1);
      assert.match(lines.join('\n'), /\| docs-sync \| ➖ docs-sync přeskočen/);
    } finally { rm(dir); }
  });
  test('self-check: a clean run exits 0; [docs-skip] with a short reason is red even when every command passes', () => {
    const ok = gitProject({ selfCheck: GOOD });
    const short = gitProject({ selfCheck: GOOD, subject: '[docs-skip] tři slova tady' });
    try {
      assert.equal(main([`--root=${ok}`], { out: () => {}, err: () => {}, exec: () => ({ status: 0 }) }), 0);
      assert.equal(main([`--root=${short}`], { out: () => {}, err: () => {}, exec: () => ({ status: 0 }) }), 1);
    } finally { rm(ok); rm(short); }
  });
  test('self-check: the local-checks command is the core CLI (absolute path), executed in the project root', () => {
    const dir = gitProject({});
    try {
      let first;
      run(dir, { exec: (item, root) => { first ??= { item, root }; return { status: 0 }; } });
      assert.match(first.item.args[0], /core[\\/]checks[\\/]bin[\\/]local-checks\.mjs$/);
      assert.equal(first.root, dir);
    } finally { rm(dir); }
  });
});
