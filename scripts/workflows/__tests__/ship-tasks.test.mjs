// T2g2b: run-task coverage of the approval workflows (every upstream CLI call has a task, arguments fit the allowlist) and the outputs the run-task action must declare.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readdirSync, readFileSync } from 'node:fs';
import { TASKS, ARG_RE } from '../run-task.mjs';
import { ACTIONS_DIR, APPROVAL_PORTS, UPSTREAM_WF, WF_DIR, read, reusableFiles, stripComments, SKIP_NO_UPSTREAM , readUp } from './wf-helpers.mjs';

const files = Object.keys(APPROVAL_PORTS);
const wf = (f) => read(join(WF_DIR, f));
const up = (f) => readUp(join(UPSTREAM_WF, APPROVAL_PORTS[f]));

describe('approval workflows: run-task coverage and declared outputs', () => {
  test('every upstream `node scripts/release/X.mjs` and inline `node -e` has a run-task task; every task named in the port exists; every argument fits the allowlist shape', { skip: SKIP_NO_UPSTREAM }, () => {
    const cli = { 'captain-approval': 'captain-approval', 'wf-veto-verify': 'wf-veto-verify', 'captain-finish': 'captain-finish', 'gate-stamp': 'gate-stamp', 'captain-report': 'captain-report', 'captain-b-approval': 'captain-b-approval', 'tap-captain': 'tap-captain', 'review-record': 'review-record' };
    const called = new Set();
    for (const f of files) for (const m of stripComments(up(f)).matchAll(/node scripts\/release\/([a-z-]+)\.mjs/g)) called.add(m[1]);
    for (const c of called) { assert.ok(cli[c], `upstream calls ${c}: add it to this map`); assert.ok(Object.hasOwn(TASKS, cli[c]), `task ${cli[c]}`); }
    // the two inline `node --input-type=module -e` of release-unblock-on-push.yml (unblockOnPush, readyOnPush) are the tasks below
    assert.equal([...stripComments(up('teamwain-lib-unblock-on-push.yml')).matchAll(/node --input-type=module -e/g)].length, 2);
    for (const t of ['unblock-on-push', 'ready-on-push']) assert.ok(Object.hasOwn(TASKS, t), t);
    const named = new Set();
    for (const f of files) for (const m of stripComments(wf(f)).matchAll(/^\s+task:\s*(\S+)/gm)) named.add(m[1]);
    for (const c of [...Object.values(cli), 'unblock-on-push', 'ready-on-push']) assert.ok(named.has(c), `the port calls ${c}`);
    for (const t of named) assert.ok(Object.hasOwn(TASKS, t), t);
    for (const f of files) for (const m of stripComments(wf(f)).matchAll(/^\s+args:\s*(.+)$/gm)) {
      const sample = m[1].replace(/\$\{\{.*?\}\}/g, 'x1').split(/\s+/).filter(Boolean);
      for (const a of sample) assert.match(a, ARG_RE, `${f}: ${a}`);
    }
  });
  test('every output a workflow reads from a run-task step is DECLARED by the action (a composite action hands over only declared outputs - port fix)', () => {
    const action = read(join(ACTIONS_DIR, 'run-task', 'action.yml'));
    const declared = new Set([...action.matchAll(/^ {2}([a-z0-9_]+):\n {4}description:[^\n]*\n {4}value: \$\{\{ steps\.run\.outputs\.\1 \}\}$/gm)].map((m) => m[1]));
    assert.ok(declared.has('code'));
    const missing = [];
    for (const f of reusableFiles()) {
      const t = stripComments(wf(f));
      const ids = new Set();
      for (const s of t.split(/\n {6}- /)) { const id = /(?:^|\n) {8}id: (\w+)/.exec(s)?.[1] ?? /^id: (\w+)/.exec(s)?.[1]; if (id && /actions\/run-task@v0/.test(s)) ids.add(id); }
      for (const m of t.matchAll(/steps\.(\w+)\.outputs\.(\w+)/g)) if (ids.has(m[1]) && !declared.has(m[2])) missing.push(`${f}: steps.${m[1]}.outputs.${m[2]}`);
    }
    assert.deepEqual(missing, []);
    // and the outputs the approval path needs are there
    for (const n of ['ok', 'result', 'regate', 'test_merge', 'tree', 'master', 'approved', 'decision']) assert.ok(declared.has(n), n);
  });
  test('every output a TEMPLATE workflow reads from a run-task step is declared too (deploy-pages read `deploy`/`dir` undeclared - Chat 18. 12., #595)', () => {
    const action = read(join(ACTIONS_DIR, 'run-task', 'action.yml'));
    const declared = new Set([...action.matchAll(/^ {2}'?([a-z0-9_]+)'?:\n {4}description:[^\n]*\n {4}value: \$\{\{ steps\.run\.outputs\.\1 \}\}$/gm)].map((m) => m[1]));
    const dir = join(ACTIONS_DIR, '..', 'templates', 'workflows');
    const missing = [];
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.yml'))) {
      const t = stripComments(readFileSync(join(dir, f), 'utf8'));
      const ids = new Set();
      for (const s of t.split(/\n\s+- /)) { const id = /(?:^|\n)\s+id: (\w+)/.exec(s)?.[1] ?? /^id: (\w+)/.exec(s)?.[1]; if (id && /actions\/run-task@/.test(s)) ids.add(id); }
      for (const m of t.matchAll(/steps\.(\w+)\.outputs\.(\w+)/g)) if (ids.has(m[1]) && !declared.has(m[2])) missing.push(`${f}: steps.${m[1]}.outputs.${m[2]}`);
    }
    assert.deepEqual(missing, []);
  });
  test('the four new tasks point at existing CLIs; the unblock / ready CLIs take their values from env (PR, SENDER, BEFORE) only', () => {
    for (const t of ['review-record', 'tap-captain', 'unblock-on-push', 'ready-on-push']) assert.match(TASKS[t], /^core\/train\/bin\/[a-z-]+\.mjs$/, t);
    const w = stripComments(wf('teamwain-lib-unblock-on-push.yml'));
    assert.match(w, /PR: \$\{\{ github\.event\.pull_request\.number \}\}/);
    assert.match(w, /SENDER: \$\{\{ github\.event\.sender\.login \}\}/);
    assert.match(w, /BEFORE: \$\{\{ github\.event\.before \}\}/);
  });
});
