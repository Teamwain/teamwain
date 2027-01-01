// T10b0 (#261): the fork guard of the reusable workflows. With `workflows.repoRef: github.repository` the caller passes `repo: ${{ github.repository }}`, so the repository guard
// `github.repository == inputs.repo` is always true; the fork guard right after it keeps a fork (and a caller event without repository data) from running any guarded job.
// Without repoRef the repository guard compares the literal repository exactly as before; the fork guard only adds a condition (never removes one).
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { FORK_GUARD, REPO_GUARD } from '#core/init/workflows.mjs';
import { jobsOf, read, reusableFiles, stripComments, OWN_WORKFLOWS, WF_DIR } from './wf-helpers.mjs';
import { join } from 'node:path';

const GUARD = `${REPO_GUARD} && ${FORK_GUARD}`;
const callable = () => [...reusableFiles(), ...OWN_WORKFLOWS].filter((f) => /^\s+workflow_call:/m.test(read(join(WF_DIR, f)))).sort();
/** Jobs without the repository guard: each runs only after a guarded job (`needs:`), so a skipped guard skips it too. */
const UNGUARDED = { 'teamwain-lib-agent-session.yml': ['claim', 'agent', 'publish'], 'teamwain-lib-agent-session-google.yml': ['claim', 'agent', 'publish'], 'teamwain-lib-codex-session.yml': ['claim', 'codex', 'publish'], 'teamwain-lib-security-probe.yml': ['issue'] };

/** GitHub `==` (docs: expressions): strings compare case-insensitively; different types are coerced to numbers (null -> 0, false -> 0, a non-numeric string -> NaN). */
function ghEq(a, b) {
  if (typeof a === 'string' && typeof b === 'string') return a.toLowerCase() === b.toLowerCase();
  const num = (v) => (v === null || v === undefined ? 0 : typeof v === 'boolean' ? Number(v) : typeof v === 'number' ? v : (v.trim() === '' ? 0 : Number(v)));
  return num(a) === num(b);
}
/** Evaluates a conjunction of `x == y` (the guard) with GitHub semantics; `github.event.*` is read from the payload object (a missing field = null). */
function evalGuard(expr, { repository, input, payload }) {
  const value = (t) => {
    if (t === 'false' || t === 'true') return t === 'true';
    if (t === 'github.repository') return repository;
    if (t === 'inputs.repo') return input;
    const m = /^github\.event\.(.+)$/.exec(t);
    assert.ok(m, `unknown operand ${t}`);
    return m[1].split('.').reduce((o, k) => (o == null ? null : o[k] ?? null), payload);
  };
  return expr.split(' && ').every((term) => {
    const [l, r] = term.split(' == ');
    assert.ok(l && r, `a term of the guard is an equality: ${term}`);
    return ghEq(value(l.trim()), value(r.trim()));
  });
}
const own = (name) => ({ repository: { full_name: name, fork: false } });
const fork = (name) => ({ repository: { full_name: name, fork: true } });

describe('fork guard of the reusable workflows', () => {
  test('every job with the repository guard carries the fork guard right after it (each occurrence), outside comments', () => {
    const bare = [];
    for (const f of callable()) {
      for (const [id, block] of Object.entries(jobsOf(read(join(WF_DIR, f))))) {
        const code = stripComments(block);
        if (code.split(REPO_GUARD).length !== code.split(GUARD).length) bare.push(`${f} › ${id}`);
      }
    }
    assert.deepEqual(bare, []);
  });
  test('every job of a reusable workflow has the guard, or needs a job that has it (the listed exceptions only)', () => {
    const found = {};
    for (const f of callable()) {
      const jobs = jobsOf(read(join(WF_DIR, f)));
      for (const [id, block] of Object.entries(jobs)) {
        if (block.includes(GUARD)) continue;
        (found[f] ??= []).push(id);
        assert.match(block, /^ {4}needs: /m, `${f} › ${id}: an unguarded job must need a guarded one`);
      }
    }
    assert.deepEqual(found, UNGUARDED);
  });
  test('the guard is a conjunction of equalities over the repository, the input and the payload (nothing else)', () => {
    assert.deepEqual(GUARD.split(' && '), ['github.repository == inputs.repo', 'github.event.repository.full_name == github.repository', 'github.event.repository.fork == false']);
  });
  test('the repository itself runs: the literal repository (no repoRef) and the expression (repoRef = github.repository)', () => {
    // without repoRef the input is the literal `acme/demo`; with repoRef it is `${{ github.repository }}` = the running repository: in the repository itself both are `acme/demo`
    assert.equal(evalGuard(GUARD, { repository: 'acme/demo', input: 'acme/demo', payload: own('acme/demo') }), true);
    assert.equal(evalGuard(GUARD, { repository: 'Acme/Demo', input: 'acme/demo', payload: own('acme/demo') }), true, 'GitHub compares strings case-insensitively (as today)');
  });
  test('a fork never runs: with repoRef (input = the fork) and with the literal repository', () => {
    assert.equal(evalGuard(GUARD, { repository: 'evil/demo', input: 'evil/demo', payload: fork('evil/demo') }), false, 'repoRef in a fork');
    assert.equal(evalGuard(GUARD, { repository: 'evil/demo', input: 'acme/demo', payload: fork('evil/demo') }), false, 'literal in a fork');
    assert.equal(evalGuard(REPO_GUARD, { repository: 'evil/demo', input: 'evil/demo', payload: fork('evil/demo') }), true, 'why: the repository guard alone lets a repoRef fork run');
  });
  test('a foreign repository in the input never runs (the repository guard stays)', () => {
    assert.equal(evalGuard(GUARD, { repository: 'acme/demo', input: 'other/repo', payload: own('acme/demo') }), false);
    assert.equal(evalGuard(GUARD, { repository: 'acme/demo', input: '', payload: own('acme/demo') }), false, 'an empty input');
  });
  test('fail closed: a caller event without repository data (or with another repository) does not run', () => {
    assert.equal(evalGuard(GUARD, { repository: 'acme/demo', input: 'acme/demo', payload: {} }), false, 'no repository in the payload');
    assert.equal(evalGuard('github.event.repository.fork == false', { repository: 'acme/demo', input: 'acme/demo', payload: {} }), true, 'why the full_name term exists: null == false is true in GitHub');
    assert.equal(evalGuard(GUARD, { repository: 'acme/demo', input: 'acme/demo', payload: own('other/repo') }), false, 'a payload of another repository');
  });
});
