// Parity port of the merge-pr.sh simulations (<upstream> scripts/lib/__tests__/checkFullCache.test.mjs "merge-pr.sh: povinná brána před
// sloučením", 9 tests) and the merge-pr.sh part of scripts/ops/__tests__/require-wiring.test.mjs @ f10df66ff0732660f2eca10cd23e7910af356701 (UPSTREAM.md).
// Adapted: the real Node implementation runs in temporary git repos (bare origin + clone) with the REAL gate CLI; GitHub is an in-memory double.
// No real GitHub call, no real push outside the temporary origin.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import approveNone from '#adapters/approve-none/index.mjs';
import { GATE_ENV_VARS } from '#core/checks/lib/clean-gate-env.mjs';
import { main, prStep, STEP_PLAIN, STEP_WORKFLOW } from '../merge-pr.mjs';
import { PM_NAMES, STAMP, allow, cleanups, commitAll, fakeGh, git, merged, run, workspace, writes } from './merge-pr-helpers.mjs';

after(() => { for (const d of cleanups) rmSync(d, { recursive: true, force: true }); });

describe('merge-pr: mandatory gate before the merge (simulation with a GitHub double)', () => {
  test('RUN Y: green gate -> stamp brana/check-full (success) on the head BEFORE the merge; the token never appears', async () => {
    const ws = workspace();
    const gh = fakeGh(ws);
    const r = await run(ws, gh);
    assert.equal(r.code, 0, r.out);
    const head = git(ws.web, 'rev-parse', 'origin/feat');
    const iStamp = gh.log.findIndex((l) => l.includes('"context":"brana/check-full"'));
    const iMerge = gh.log.findIndex((l) => l.startsWith('PUT /pulls/1/merge'));
    assert.ok(iStamp >= 0 && iStamp < iMerge, gh.log.join('\n'));
    assert.ok(gh.log.includes(`POST /statuses/${head}`));
    const st = JSON.parse(gh.log[iStamp].slice('STATUS '.length));
    assert.equal(st.state, 'success');
    assert.match(st.description, /merge-pr\.sh · strom/);
    assert.ok(gh.log.some((l) => l.includes('"context":"Docs Verify')), 'no Docs Verify on the head -> written after the gate');
    assert.deepEqual(JSON.parse(gh.log[iMerge].replace('PUT /pulls/1/merge ', '')), { merge_method: 'squash', sha: head });
    assert.doesNotMatch(r.out, /gho_|Bearer/);
  });

  test('RUN Y counter-test: the stamp cannot be written (403) -> not merged (exit 10); red gate -> exit 5 and no write at all', async () => {
    const ws = workspace();
    const gh = fakeGh(ws, { statusFails: true });
    const r = await run(ws, gh);
    assert.equal(r.code, 10, r.out);
    assert.ok(!merged(gh));
    const red = workspace({ failGate: true });
    const g2 = fakeGh(red);
    assert.equal((await run(red, g2)).code, 5);
    assert.deepEqual(writes(g2), []);
  });

  test('red gate -> not merged (exit 5), the failing lines are shown', async () => {
    const ws = workspace({ failGate: true });
    const gh = fakeGh(ws);
    const r = await run(ws, gh);
    assert.equal(r.code, 5, r.out);
    assert.ok(!merged(gh));
    assert.match(r.out, /full gate failed/);
  });

  test('gate mode reads no stamp cache: the second run over the same tree runs the full set again (DLUH-163, #1287)', async () => {
    const ws = workspace();
    const r = await run(ws, fakeGh(ws));
    assert.equal(r.code, 0, r.out);
    assert.equal(ws.runs(), 1);
    git(ws.web, 'switch', '-q', 'feat');
    commitAll(ws.web, '[docs-skip]'); // empty commit, same tree
    git(ws.web, 'push', '-q', 'origin', 'feat');
    const gh2 = fakeGh(ws);
    const r2 = await run(ws, gh2);
    assert.equal(r2.code, 0, r2.out);
    assert.ok(merged(gh2));
    assert.equal(ws.runs(), 2, 'a planted / earlier stamp skips nothing');
    assert.doesNotMatch(r2.out, /přeskakuji/);
  });

  test('the merge deletes the branch by default, KEEP_BRANCH=1 keeps it', async () => {
    const ws = workspace();
    const gh = fakeGh(ws);
    assert.equal((await run(ws, gh)).code, 0);
    assert.ok(gh.log.includes('DELETE /git/refs/heads/feat'));
    assert.equal(git(ws.web, 'branch', '--list', 'feat'), '', 'local branch deleted too');
    const ws2 = workspace();
    const g2 = fakeGh(ws2);
    const r = await run(ws2, g2, { env: { KEEP_BRANCH: '1' } });
    assert.equal(r.code, 0, r.out);
    assert.ok(merged(g2));
    assert.ok(!g2.log.some((l) => l.startsWith('DELETE')));
  });

  test('a refused merge is exit 13 (never 0); the head is passed as `sha` (match-head-commit)', async () => {
    const ws = workspace();
    const gh = fakeGh(ws, { mergeOk: false });
    const r = await run(ws, gh);
    assert.equal(r.code, 13, r.out);
    assert.match(r.out, /refused/);
    assert.ok(gh.log.some((l) => l.includes(`"sha":"${git(ws.web, 'rev-parse', 'origin/feat')}"`)));
    assert.ok(!gh.log.some((l) => l.startsWith('DELETE')), 'branch is not deleted after a refused merge');
  });

  test('the diff of the PR changes to a workflow between approval and merge -> exit 12, nothing merged; same diff both times -> merged', async () => {
    const ws = workspace();
    const gh = fakeGh(ws, { files: [['src/a.md'], ['src/a.md', '.github/workflows/x.yml']] });
    const r = await run(ws, gh);
    assert.equal(r.code, 12, r.out);
    assert.ok(!merged(gh));
    const ok = workspace();
    assert.equal((await run(ok, fakeGh(ok, { files: [['src/a.md']] }))).code, 0);
  });

  // WEB-155: the gate subprocess must not inherit gate switches from the process that runs merge-pr.
  test('poisoned process environment (NOMERGE, KEEP_BRANCH, FORCE_FULL, SKIP_FULL ...) does not change the gate result (WEB-155)', async () => {
    const saved = {};
    for (const k of GATE_ENV_VARS) { saved[k] = process.env[k]; process.env[k] = '1'; }
    try {
      const ws = workspace();
      const gh = fakeGh(ws);
      const r = await run(ws, gh, { env: {} }); // explicit switches only come from `env`
      assert.equal(r.code, 0, r.out);
      assert.ok(merged(gh));
      assert.ok(gh.log.includes('DELETE /git/refs/heads/feat'));
      assert.equal(ws.runs(), 1, 'the gate ran exactly once');
    } finally {
      for (const k of GATE_ENV_VARS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
    }
  });

  test('NOMERGE=1 runs everything but the merge and asks no approval', async () => {
    const ws = workspace();
    assert.equal((await run(ws, fakeGh(ws), { env: { NOMERGE: '1' } })).code, 0);
    assert.equal(ws.runs(), 1);
    const gate = allow();
    const gh = fakeGh(ws);
    const r = await run(ws, gh, { env: { NOMERGE: '1', FORCE_FULL: '1' }, requireApproval: gate });
    assert.equal(r.code, 0, r.out);
    assert.equal(ws.runs(), 2, 'every run runs the whole set (gate mode has no cache); FORCE_FULL changes nothing');
    assert.equal(gate.calls.length, 0, 'NOMERGE consumes no approval');
    assert.ok(!merged(gh));
    assert.ok(!gh.log.some((l) => l.startsWith('POST /statuses') || l.startsWith('DELETE')), 'no stamp, no deletion');
  });
});

describe('merge-pr: approval level from the DIFF of the PR (parity: require-wiring "merge-pr.sh: úroveň podle diffu PR")', () => {
  test('no .github -> step merge-pr; .github/workflows -> merge-workflow-pr; a rename OUT of .github counts (previous_filename)', async () => {
    assert.equal(await prStep(fakeGh({}, { files: [['src/a.md']] }), 1), STEP_PLAIN);
    assert.equal(await prStep(fakeGh({}, { files: [['src/a.md', '.github/workflows/x.yml']] }), 1), STEP_WORKFLOW);
    assert.equal(await prStep(fakeGh({}, { files: [[{ filename: 'docs/x.yml', previous_filename: '.github/workflows/x.yml' }]] }), 1), STEP_WORKFLOW);
    // counter-test: a path only similar to .github is a plain PR
    assert.equal(await prStep(fakeGh({}, { files: [['src/.github-notes.md', 'x.github/y']] }), 1), STEP_PLAIN);
    const ws = workspace();
    const gate = allow();
    await run(ws, fakeGh(ws, { files: [['.github/workflows/x.yml']] }), { requireApproval: gate });
    assert.equal(gate.calls[0].step, STEP_WORKFLOW);
    assert.equal(gate.calls[0].target, '1');
  });

  test('missing approval -> exit 11 and NO write through GitHub (no ready, no update-branch, no stamp, no merge)', async () => {
    const ws = workspace();
    const gh = fakeGh(ws, { draft: true });
    const r = await run(ws, gh, { requireApproval: async () => ({ ok: false, code: 2, message: 'missing approval: /approve merge-pr 1' }) });
    assert.equal(r.code, 11, r.out);
    assert.match(r.out, /missing approval/);
    assert.deepEqual(writes(gh), []);
    assert.equal(ws.runs(), 0, 'the gate did not run either');
  });

  test('with the real approve-none adapter nothing is merged (no channel = nothing approved)', async () => {
    const ws = workspace();
    const gh = fakeGh(ws);
    const r = await run(ws, gh, { requireApproval: undefined });
    assert.equal(r.code, 11, r.out);
    assert.deepEqual(writes(gh), []);
  });

  test('an unreadable diff -> exit 11 (fail closed), nothing done', async () => {
    const ws = workspace();
    const gh = fakeGh(ws);
    gh.paginate = async () => { throw new Error('HTTP 500'); };
    const r = await run(ws, gh);
    assert.equal(r.code, 11, r.out);
    assert.deepEqual(writes(gh), []);
  });

  test('`require` runs from an up-to-date default branch, not from a leftover PR branch (checkout left on `feat`)', async () => {
    const ws = workspace();
    assert.equal(git(ws.web, 'branch', '--show-current'), 'feat');
    let seen = '';
    const r = await run(ws, fakeGh(ws), { requireApproval: async () => { seen = git(ws.web, 'branch', '--show-current'); return { ok: false, code: 2, message: 'no' }; } });
    assert.equal(r.code, 11);
    assert.equal(seen, 'main');
  });
});

describe('merge-pr: guards (NEW tests of the port)', () => {
  test('refuses a dirty working tree (exit 1) before any GitHub call', async () => {
    const ws = workspace();
    writeFileSync(join(ws.web, 'stray.txt'), 'x');
    const gh = fakeGh(ws);
    const r = await run(ws, gh);
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /stray\.txt/);
    assert.deepEqual(gh.log, []);
  });

  test('the local default branch diverged from origin (no fast-forward) -> exit 2 before any GitHub call or approval', async () => {
    const ws = workspace();
    git(ws.web, 'switch', '-q', 'main');
    writeFileSync(join(ws.web, 'local-only.txt'), 'x');
    commitAll(ws.web, 'local main commit');
    const other = join(ws.base, 'other2');
    git(ws.base, 'clone', '-q', join(ws.base, 'origin.git'), other);
    writeFileSync(join(other, 'remote-only.txt'), 'y');
    commitAll(other, 'remote main commit');
    git(other, 'push', '-q', 'origin', 'main');
    const gh = fakeGh(ws);
    const gate = allow();
    const r = await run(ws, gh, { requireApproval: gate });
    assert.equal(r.code, 2, r.out);
    assert.deepEqual(gh.log, []);
    assert.equal(gate.calls.length, 0);
  });

  test('usage: missing / non-numeric PR number -> exit 9', async () => {
    const ws = workspace();
    for (const argv of [[], ['abc'], ['1; rm -rf /'], ['0']]) {
      assert.equal(await main(argv, { root: ws.web, env: {}, gh: fakeGh(ws), err: () => {}, log: () => {} }), 9, JSON.stringify(argv));
    }
  });

  test('update-branch failure (conflict) -> exit 4; an up-to-date branch needs no update-branch call', async () => {
    const ws = workspace();
    writeFileSync(join(ws.base, 'x'), '');
    // main moves ahead of feat in origin
    const other = join(ws.base, 'other');
    git(ws.base, 'clone', '-q', join(ws.base, 'origin.git'), other);
    git(other, 'switch', '-q', 'main');
    writeFileSync(join(other, 'm.txt'), 'm');
    commitAll(other, 'main moves');
    git(other, 'push', '-q', 'origin', 'main');
    const gh = fakeGh(ws, { updateFails: true });
    const r = await run(ws, gh);
    assert.equal(r.code, 4, r.out);
    assert.ok(!merged(gh));
    const fresh = workspace();
    const g2 = fakeGh(fresh);
    assert.equal((await run(fresh, g2)).code, 0);
    assert.ok(!g2.log.some((l) => l.includes('update-branch')));
  });

  test('a draft PR is marked ready; a head branch name that looks like an option is refused (exit 9)', async () => {
    const ws = workspace();
    const gh = fakeGh(ws, { draft: true });
    assert.equal((await run(ws, gh)).code, 0);
    assert.ok(gh.log.includes('GRAPHQL mutation'));
    const ws2 = workspace();
    const bad = fakeGh(ws2);
    const call = bad.call;
    bad.call = async (m, p, b) => (m === 'GET' && p === '/pulls/1' ? { head: { ref: '--upload-pack=x', sha: 'a'.repeat(40) } } : call(m, p, b));
    assert.equal((await run(ws2, bad)).code, 9);
  });

  test('source scan (self-tested): approval before the first GitHub write, the merge is checked (exit 13), no shell, no hardcoded repo or branch', () => {
    const src = readFileSync(new URL('../merge-pr.mjs', import.meta.url), 'utf8');
    const order = (s) => ({ gate: s.search(/requireApproval\(step/), write: s.search(/gh\.(call|raw)\('(PUT|POST|DELETE)'|gh\.graphql/) });
    const real = order(src);
    assert.ok(real.gate > 0 && real.write > real.gate);
    assert.ok(!(order("gh.call('PUT', '/x');\nrequireApproval(step);").gate < order("gh.call('PUT', '/x');\nrequireApproval(step);").write), 'the scan can fail');
    assert.match(src, /if \(!merged\.ok\)[^\n]*return 13/);
    assert.doesNotMatch(src, /shell:\s*true|exec\(|execSync/);
    assert.doesNotMatch(src.replace(/^\/\/.*$/gm, ''), PM_NAMES);
  });
  test('a fork PR: the same-named branch of this repo is never deleted (review of PR #34)', async () => {
    const ws = workspace(); const gh = fakeGh(ws, { headRepo: 'evil/fork' });
    assert.equal((await run(ws, gh)).code, 0);
    assert.ok(merged(gh) && !gh.log.some((l) => l.startsWith('DELETE')));
  });
});

