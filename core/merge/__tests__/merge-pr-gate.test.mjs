// T2c4e-MERGE-PR-GATE: tests of the trusted gate data of merge-pr (new tests of the port; upstream: merge-pr.sh DLUH-163 / POUCENI #1287 and #1257, merge-pr-ahead.test.mjs).
// Temporary git repos (bare origin + clone), the REAL gate CLI in `--gate` mode, GitHub is an in-memory double (merge-pr-helpers.mjs).
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { runGateReal } from '../merge-pr.mjs';
import { allow, cleanups, commitAll, fakeGh, git, merged, run, workspace, writes } from './merge-pr-helpers.mjs';

after(() => { for (const d of cleanups) rmSync(d, { recursive: true, force: true }); });

// T2c4e / DLUH-163 (#1287): the gate data (config + check list) come from the default branch, never from the PR tree.
describe('merge-pr: gate over TRUSTED project data (T2c4e)', () => {
  const nodeCheck = (code) => ({ name: 'count', kind: 'fast', argv: ['node', '-e', code] });
  const writeList = (ws, checks, file = 'deploy/local-checks.json') => {
    mkdirSync(join(ws.web, 'deploy'), { recursive: true });
    writeFileSync(join(ws.web, file), JSON.stringify({ schemaVersion: 1, siblings: {}, checks }));
  };
  const pushFeat = (ws, msg) => { commitAll(ws.web, msg); git(ws.web, 'push', '-q', 'origin', 'feat'); };

  test('the PR replaces the check list by `true` -> the list of the default branch runs (red) -> exit 5, not merged (fails without the fix)', async () => {
    const ws = workspace({ failGate: true });
    writeList(ws, [nodeCheck('process.exit(0)')]); // on the PR branch only
    pushFeat(ws, 'pr: weaken the list');
    const gh = fakeGh(ws);
    const r = await run(ws, gh);
    assert.equal(r.code, 5, r.out);
    assert.ok(!merged(gh));
    assert.deepEqual(writes(gh), []);
  });

  test('the PR points `files.localChecks` of teamwain.config.json to its own list -> still the default branch list runs (exit 5)', async () => {
    const ws = workspace({ failGate: true });
    writeList(ws, [nodeCheck('process.exit(0)')], 'deploy/evil.json');
    writeFileSync(join(ws.web, 'teamwain.config.json'), JSON.stringify({ schemaVersion: 1, project: { repo: 'o/r', defaultBranch: 'main' }, files: { localChecks: 'deploy/evil.json' } }));
    pushFeat(ws, 'pr: own list via config');
    const gh = fakeGh(ws);
    const r = await run(ws, gh);
    assert.equal(r.code, 5, r.out);
    assert.ok(!merged(gh));
  });

  test('a green default-branch list is what runs even when the PR list would do nothing (the default branch list leaves its trace)', async () => {
    const ws = workspace();
    writeList(ws, [nodeCheck('process.exit(0)')]);
    pushFeat(ws, 'pr: no-op list');
    const r = await run(ws, fakeGh(ws));
    assert.equal(r.code, 0, r.out);
    assert.equal(ws.runs(), 1, 'the trusted list ran');
  });

  test('the gate gets the trusted data in a private temp dir outside the PR checkout, which is removed afterwards; --root is the PR checkout', async () => {
    const ws = workspace();
    let seen;
    const r = await run(ws, fakeGh(ws), {
      runGate: async (root, o) => {
        seen = { root, trustedRoot: o.trustedRoot, mode: statSync(join(o.trustedRoot, '..')).mode & 0o777, cfg: existsSync(join(o.trustedRoot, 'teamwain.config.json')), branch: git(root, 'branch', '--show-current') };
        return { ok: true, text: '' };
      },
    });
    assert.equal(r.code, 0, r.out);
    assert.equal(seen.root, ws.web);
    assert.equal(seen.branch, 'feat', 'the gate runs over the PR branch');
    assert.ok(seen.cfg && !seen.trustedRoot.startsWith(ws.web));
    assert.equal(seen.mode, 0o700);
    assert.ok(!existsSync(seen.trustedRoot), 'removed after the run');
  });

  test('the digest changes between the gate and the stamp -> exit 10, the token is not handed over (no status), nothing merged', async () => {
    const ws = workspace();
    const gh = fakeGh(ws);
    const r = await run(ws, gh, {
      runGate: async (root, o) => { const res = await runGateReal(root, o); writeFileSync(join(o.trustedRoot, 'planted.mjs'), 'x'); return res; },
    });
    assert.equal(r.code, 10, r.out);
    assert.match(r.out, /token is not handed over/);
    assert.ok(!gh.log.some((l) => l.startsWith('POST /statuses') || l.startsWith('STATUS')), gh.log.join('\n'));
    assert.ok(!merged(gh));
  });

  test('the trusted copy modified (content or mode) is detected: a rewritten check list -> exit 10', async () => {
    const ws = workspace();
    const gh = fakeGh(ws);
    const r = await run(ws, gh, {
      runGate: async (root, o) => { writeFileSync(join(o.trustedRoot, 'deploy', 'local-checks.json'), '{}'); return { ok: true, text: '' }; },
    });
    assert.equal(r.code, 10, r.out);
    assert.ok(!merged(gh));
  });

  test('the default branch has no valid teamwain.config.json -> exit 9 before the gate, nothing written to GitHub (fail closed)', async () => {
    const ws = workspace();
    git(ws.web, 'switch', '-q', 'main');
    git(ws.web, 'rm', '-q', 'teamwain.config.json');
    commitAll(ws.web, 'drop config'); git(ws.web, 'push', '-q', 'origin', 'main');
    const gh = fakeGh(ws);
    const r = await run(ws, gh, { runGate: async () => { throw new Error('gate must not run'); } });
    assert.notEqual(r.code, 0, r.out);
    assert.ok(!merged(gh));
    assert.deepEqual(writes(gh), []);
  });

  test('no `trustedRoot` -> the real gate refuses to run from the PR tree', () => {
    const r = runGateReal('/nonexistent', { logFile: join(tmpdir(), 'merge-pr-x.log') });
    assert.equal(r.ok, false);
    assert.match(r.text, /no trusted project data/);
  });

  // POUCENI(#1257) (ported from merge-pr-ahead.test.mjs)
  test('(ahead a) a local PR branch one commit ahead of origin -> exit 3, no push, no merge, the gate does not run', async () => {
    const ws = workspace();
    git(ws.web, 'switch', '-q', 'feat');
    writeFileSync(join(ws.web, 'cizi.txt'), 'x'); commitAll(ws.web, 'unreviewed');
    git(ws.web, 'switch', '-q', 'main');
    const originFeat = git(join(ws.base, 'origin.git'), 'rev-parse', 'feat');
    let gated = false;
    const gh = fakeGh(ws);
    const r = await run(ws, gh, { runGate: async () => { gated = true; return { ok: true, text: '' }; } });
    assert.equal(r.code, 3, r.out);
    assert.match(r.out, /commits that are not on origin\/feat/);
    assert.equal(git(join(ws.base, 'origin.git'), 'rev-parse', 'feat'), originFeat);
    assert.ok(!gated && !merged(gh));
  });

  test('(ahead b) a local default branch ahead of origin -> exit 2 before approval and any GitHub call', async () => {
    const ws = workspace();
    git(ws.web, 'switch', '-q', 'main');
    writeFileSync(join(ws.web, 'm.txt'), 'm'); commitAll(ws.web, 'local main');
    const gh = fakeGh(ws);
    const gate = allow();
    const r = await run(ws, gh, { requireApproval: gate });
    assert.equal(r.code, 2, r.out);
    assert.equal(gate.calls.length, 0);
    assert.deepEqual(gh.log, []);
  });

  test('(ahead c) a local branch NAMED origin/feat and a tag feat do not hide a branch that is ahead (fully qualified refs) -> exit 3', async () => {
    const ws = workspace();
    git(ws.web, 'switch', '-q', 'feat');
    writeFileSync(join(ws.web, 'cizi.txt'), 'x'); commitAll(ws.web, 'unreviewed');
    git(ws.web, 'branch', 'origin/feat', 'feat'); git(ws.web, 'tag', 'feat', 'feat');
    git(ws.web, 'switch', '-q', 'main');
    const gh = fakeGh(ws);
    const r = await run(ws, gh);
    assert.equal(r.code, 3, r.out);
    assert.ok(!merged(gh));
    assert.ok(!gh.log.some((l) => l.startsWith('POST /statuses')));
  });

  test('(log) random name, mode 0600, a pre-planted symlink merge-pr-1.log is untouched; the log stays after a failure and vanishes after a merge', async () => {
    const target = join(mkdtempSync(join(tmpdir(), 'mp-target-')), 't.txt');
    cleanups.push(join(target, '..'));
    writeFileSync(target, 'orig\n');
    const planted = join(tmpdir(), 'merge-pr-1.log');
    let owned = false;
    try { symlinkSync(target, planted); owned = true; } catch { /* exists from elsewhere: skip the symlink part */ }
    try {
      const red = workspace({ failGate: true });
      const r = await run(red, fakeGh(red));
      assert.equal(r.code, 5, r.out);
      const m = r.out.match(/full gate failed \((\S+)\)/);
      assert.ok(m, r.out);
      assert.match(m[1], /merge-pr-1\.[0-9a-f]{8}$/);
      assert.equal(statSync(m[1]).mode & 0o777, 0o600);
      rmSync(m[1]);
      const ok = workspace();
      let logPath;
      const r2 = await run(ok, fakeGh(ok), { runGate: async (root, o) => { logPath = o.logFile; return { ok: true, text: '' }; } });
      assert.equal(r2.code, 0, r2.out);
      assert.ok(!existsSync(logPath), 'no log after a success');
      assert.equal(readFileSync(target, 'utf8'), 'orig\n');
    } finally { if (owned) rmSync(planted, { force: true }); }
  });
});

// Port fix (review PR #87): upstream hardcodes master; the port read defaultBranch from the working tree (a PR branch left by a failed run).
describe('merge-pr: the default branch is verified on GitHub, not taken from the PR (review PR #87)', () => {
  test('checkout left on the PR branch whose config says defaultBranch = its own branch -> exit 2, nothing merged (fails without the fix)', async () => {
    const ws = workspace({ failGate: true });
    writeFileSync(join(ws.web, 'deploy', 'local-checks.json'), JSON.stringify({ schemaVersion: 1, siblings: {}, checks: [{ name: 'count', kind: 'fast', argv: ['node', '-e', 'process.exit(0)'] }] }));
    writeFileSync(join(ws.web, 'teamwain.config.json'), JSON.stringify({ schemaVersion: 1, project: { repo: 'o/r', defaultBranch: 'feat' } }));
    commitAll(ws.web, 'pr: own default branch'); git(ws.web, 'push', '-q', 'origin', 'feat');
    const gh = fakeGh(ws);
    const r = await run(ws, gh);
    assert.equal(r.code, 2, r.out);
    assert.match(r.out, /not the default branch of the repository/);
    assert.ok(!merged(gh));
    assert.deepEqual(writes(gh), []);
  });

  test('PR targets another branch than the default branch -> exit 9, nothing merged', async () => {
    const ws = workspace();
    const gh = fakeGh(ws, { prBase: 'release' });
    const r = await run(ws, gh);
    assert.equal(r.code, 9, r.out);
    assert.ok(!merged(gh));
  });
});
