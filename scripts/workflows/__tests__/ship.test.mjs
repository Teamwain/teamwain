// T2g2b: structure of the approval workflows (teamwain-ship-workflows, -b-tap, -review-record, -unblock-on-push, -brake-train) and their caller templates:
// permissions job by job equal to upstream, secrets only where upstream reads them, the two `pull_request_target` workflows never touch PR code, the nonce never in env / with / run,
// explicit events + repository guard, fail-closed inputs, run-task coverage of every upstream CLI call, declared run-task outputs. Text based (no YAML parser), like the other workflow tests.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { trainConfig } from '#core/fixtures/train-config.mjs';
import { main as recordMain } from '../../../core/train/cli/review-record.mjs';
import { project, scripted, jobEnv, quiet, SHA, KEY } from '../../../core/train/__tests__/cli-helpers.mjs';
import {
  ACTIONS_DIR, APPROVAL_PORTS, PULL_REQUEST_TARGET, TEMPLATE_DIR, UPSTREAM_WF, WF_DIR, effectivePermissions, jobName, jobsOf, read, reusableFiles, runBlocks, stripComments, usesOf, SKIP_NO_UPSTREAM, readUp } from './wf-helpers.mjs';

const files = Object.keys(APPROVAL_PORTS);
const wf = (f) => read(join(WF_DIR, f));
const up = (f) => readUp(join(UPSTREAM_WF, APPROVAL_PORTS[f]));
const tpl = (f) => read(join(TEMPLATE_DIR, f));
const TEMPLATE = { 'teamwain-lib-ship-workflows.yml': 'ship-workflows.yml', 'teamwain-lib-b-tap.yml': 'b-tap.yml', 'teamwain-lib-review-record.yml': 'review-record.yml', 'teamwain-lib-unblock-on-push.yml': 'unblock-on-push.yml', 'teamwain-lib-brake-train.yml': 'brake-train.yml' };
/** event the jobs of a reusable workflow must name explicitly */
const EVENT = { 'teamwain-lib-ship-workflows.yml': 'workflow_dispatch', 'teamwain-lib-b-tap.yml': 'workflow_dispatch', 'teamwain-lib-brake-train.yml': 'workflow_dispatch', 'teamwain-lib-review-record.yml': 'pull_request_target', 'teamwain-lib-unblock-on-push.yml': 'pull_request_target' };
const secretsIn = (block) => [...new Set([...stripComments(block).matchAll(/\$\{\{\s*secrets\.(\w+)/g)].map((m) => m[1]))].sort();
/** upstream secret name -> name in the port */
const MAP = { RELEASE_APPROVAL_HMAC_KEY: 'APPROVAL_HMAC_KEY', CAPTAIN_WORKFLOWS_TOKEN: 'WORKFLOWS_TOKEN', TELEGRAM_BOT_TOKEN: 'NOTIFY_BOT_TOKEN', TELEGRAM_CHAT_ID: 'NOTIFY_CHAT_ID', FACTORY_EVENT_HMAC: 'EVENT_HMAC', DOCS_VERIFY_TOKEN: 'DOCS_VERIFY_TOKEN' };

describe('approval workflows: jobs, events, permissions', () => {
  test('the set is exactly the five upstream workflows; job ids are the upstream job ids (nothing omitted, nothing added)', { skip: SKIP_NO_UPSTREAM }, () => {
    assert.deepEqual([...files].sort(), reusableFiles().filter((f) => /ship-workflows|b-tap|review-record|unblock-on-push|brake-train/.test(f)).sort());
    for (const f of files) assert.deepEqual(Object.keys(jobsOf(wf(f))).sort(), Object.keys(jobsOf(up(f))).sort(), f);
  });
  test('workflow_call only, `permissions: {}` at the top, no concurrency / run-name (the caller owns them), no inherit / id-token / write-all', () => {
    for (const f of files) {
      const c = stripComments(wf(f));
      assert.match(c, /^on:\n {2}workflow_call:/m, f);
      assert.doesNotMatch(c, /\n {2}(push|pull_request|pull_request_target|schedule|workflow_dispatch):/, `${f}: no own trigger`);
      assert.match(c, /^permissions: \{\}$/m, f);
      assert.doesNotMatch(c, /^concurrency:|^run-name:|\n {4}concurrency:|secrets:\s*inherit|id-token|write-all|read-all/m, f);
    }
  });
  test('permissions of every job EQUAL the upstream ones (not only at most) - job by job', { skip: SKIP_NO_UPSTREAM }, () => {
    for (const f of files) {
      const ours = effectivePermissions(wf(f)); const theirs = effectivePermissions(up(f));
      assert.deepEqual(Object.keys(ours).sort(), Object.keys(theirs).sort(), f);
      for (const [job, perms] of Object.entries(ours)) assert.deepEqual(perms, theirs[job], `${f}/${job}`);
    }
  });
  test('every job names the event of the caller explicitly and has the repository guard (nothing runs for any other event)', () => {
    for (const f of files) for (const [id, block] of Object.entries(jobsOf(wf(f)))) {
      const cond = /^ {4}if: (.*)$/m.exec(block)?.[1] ?? '';
      assert.match(cond, new RegExp(`github\\.event_name == '${EVENT[f]}'`), `${f}/${id}: explicit event`);
      assert.match(cond, /github\.repository == inputs\.repo/, `${f}/${id}: repository guard`);
      if (EVENT[f] === 'workflow_dispatch') assert.match(cond, /github\.ref == format\('refs\/heads\/\{0\}', inputs\.default-branch\)/, `${f}/${id}: dispatch only from the default branch`);
    }
  });
  test('job names are unique over ALL reusable workflows (the existing generic test also lists them in docs/workflows.md)', () => {
    const seen = new Map();
    for (const f of reusableFiles()) for (const [id, block] of Object.entries(jobsOf(wf(f)))) {
      const n = jobName(block);
      assert.ok(n, `${f}/${id}`);
      assert.ok(!seen.has(n), `${n}: duplicate of ${seen.get(n)}`);
      seen.set(n, `${f}/${id}`);
    }
  });
  test('third-party actions pinned to a full SHA; teamwain actions at the one ref @v0; the PR code runs only in gate_r1 / gate_r2 (no token, no secret, no environment)', () => {
    for (const f of files) for (const u of usesOf(wf(f))) {
      const [path, ref] = u.split('@');
      if (path.startsWith('teamwain/teamwain/')) assert.equal(ref, 'v0', `${f}: ${u}`); else assert.match(ref, /^[0-9a-f]{40}$/, `${f}: ${u}`);
    }
    for (const f of files) for (const [id, block] of Object.entries(jobsOf(wf(f)))) {
      const pr = /actions\/gate-run/.test(block);
      assert.equal(pr, f === 'teamwain-lib-ship-workflows.yml' && ['gate_r1', 'gate_r2'].includes(id), `${f}/${id}: gate-run only in the regate jobs`);
      if (pr) {
        assert.deepEqual(effectivePermissions(wf(f))[id], { contents: 'read' });
        assert.doesNotMatch(block, /environment:|secrets\.|github\.token|GH_TOKEN/, `${f}/${id}: no token, no secret, no environment next to PR code`);
      }
    }
  });
});

describe('approval workflows: secrets and environments', () => {
  const ALLOWED = {
    'teamwain-lib-ship-workflows.yml': {
      verify: ['APPROVAL_HMAC_KEY'], merge: ['EVENT_HMAC', 'NOTIFY_BOT_TOKEN', 'NOTIFY_CHAT_ID', 'WORKFLOWS_TOKEN'],
      merge_r1: ['APPROVAL_HMAC_KEY', 'EVENT_HMAC', 'NOTIFY_BOT_TOKEN', 'NOTIFY_CHAT_ID', 'WORKFLOWS_TOKEN'], merge_r2: ['APPROVAL_HMAC_KEY', 'WORKFLOWS_TOKEN'],
      close: ['APPROVAL_HMAC_KEY'], report: ['EVENT_HMAC', 'NOTIFY_BOT_TOKEN', 'NOTIFY_CHAT_ID'],
    },
    'teamwain-lib-b-tap.yml': { tap: ['APPROVAL_HMAC_KEY', 'EVENT_HMAC', 'NOTIFY_BOT_TOKEN', 'NOTIFY_CHAT_ID'], captain: ['EVENT_HMAC', 'NOTIFY_BOT_TOKEN', 'NOTIFY_CHAT_ID'] },
    'teamwain-lib-review-record.yml': { record: ['APPROVAL_HMAC_KEY'] },
  };
  test('a secret is read only in the jobs where upstream reads it; the port reads nothing upstream does not (DOCS_VERIFY_TOKEN is not ported: no sibling checkout, as T2g2a)', { skip: SKIP_NO_UPSTREAM }, () => {
    for (const f of files) for (const [id, block] of Object.entries(jobsOf(wf(f)))) {
      assert.deepEqual(secretsIn(block), [...(ALLOWED[f]?.[id] ?? [])].sort(), `${f}/${id}`);
      const theirs = [...new Set([...stripComments(jobsOf(up(f))[id] ?? '').matchAll(/\$\{\{\s*secrets\.(\w+)/g)].map((m) => MAP[m[1]] ?? m[1]))];
      // upstream gate_r1/gate_r2 are `uses:` jobs that pass DOCS_VERIFY_TOKEN, the merge jobs read the secrets themselves
      // T94c2 (#919): the one addition of teamwain - upstream does not copy the message of this job to the dashboard
      if (f === 'teamwain-lib-b-tap.yml' && id === 'captain') theirs.push('EVENT_HMAC');
      for (const s of secretsIn(block)) assert.ok(theirs.includes(s), `${f}/${id}: upstream does not read ${s} here`);
    }
  });
  // parity: klíč HMAC ve workflow: jen review-record.yml, verify a await_wf (ship-one), verify (batch), release-ship-workflows, SHIP-B-1 a DEPLOY-AUTO-3 žádost a klepnutí; nikdy brána ani kapitán/okno
  test('the workflows token is read ONLY by the step "Merge" of merge, merge_r1, merge_r2; the approval HMAC key never in the unblock / brake / gate / captain jobs', () => {
    const sw = stripComments(wf('teamwain-lib-ship-workflows.yml'));
    assert.equal([...sw.matchAll(/secrets\.WORKFLOWS_TOKEN/g)].length, 3, 'exactly the three merge steps');
    for (const id of ['merge', 'merge_r1', 'merge_r2']) {
      const block = jobsOf(wf('teamwain-lib-ship-workflows.yml'))[id];
      const step = block.split(/\n {6}- /).find((s) => /secrets\.WORKFLOWS_TOKEN/.test(s));
      assert.match(step, /name: Merge\n/, `${id}: the token is in the step Merge`);
      assert.match(step, /task: captain-finish/);
    }
    for (const f of ['teamwain-lib-unblock-on-push.yml', 'teamwain-lib-brake-train.yml']) assert.deepEqual(secretsIn(wf(f)), [], f);
    assert.deepEqual(secretsIn(jobsOf(wf('teamwain-lib-b-tap.yml')).captain), ['EVENT_HMAC', 'NOTIFY_BOT_TOKEN', 'NOTIFY_CHAT_ID']);
    for (const f of files) assert.doesNotMatch(stripComments(wf(f)), /secrets\.(WORKFLOWS_TOKEN|APPROVAL_HMAC_KEY)[^\n]*\n(?:[^\n]*\n){0,2}\s*run:/, `${f}`);
  });
  test('secrets reach a step through the env of ONE step only (never a job env), never an expression in run:', () => {
    for (const f of files) {
      for (const [id, block] of Object.entries(jobsOf(wf(f)))) {
        if (secretsIn(block).length) assert.doesNotMatch(block, /^ {4}env:/m, `${f}/${id}: no job-level env with secrets`);
      }
      for (const body of runBlocks(wf(f))) assert.doesNotMatch(body, /\$\{\{/, `${f}: ${body.split('\n')[0]}`);
    }
  });
  test('environments come from inputs; jobs with the workflows environment run on GitHub-hosted runners (as upstream); notification jobs use names.notifyEnvironment', { skip: SKIP_NO_UPSTREAM }, () => {
    const want = {
      'teamwain-lib-ship-workflows.yml': { verify: 'workflows-environment', merge: 'workflows-environment', merge_r1: 'workflows-environment', merge_r2: 'workflows-environment', close: 'workflows-environment', report: 'notify-environment' },
      'teamwain-lib-b-tap.yml': { tap: 'workflows-environment', captain: 'notify-environment' },
      'teamwain-lib-review-record.yml': { record: 'workflows-environment' },
    };
    for (const f of files) for (const [id, block] of Object.entries(jobsOf(wf(f)))) {
      const env = /^ {4}environment: (.+)$/m.exec(block)?.[1];
      const w = want[f]?.[id];
      if (w) assert.equal(env, `\${{ inputs.${w} }}`, `${f}/${id}`); else assert.equal(env, undefined, `${f}/${id}: no environment`);
      // the same jobs have an environment upstream, too
      assert.equal(/^ {4}environment:/m.test(jobsOf(up(f))[id]), Boolean(w), `${f}/${id}: environment as upstream`);
      if (w === 'workflows-environment') assert.match(block, /^ {4}runs-on: (?:\$\{\{ fromJSON\(inputs\.runs-on-(?:light|hosted)\) \}\})$/m, `${f}/${id}: hosted`);
    }
    // the report job has the environment of the notifications but runs on the control runner, exactly as upstream (a control job, no PR code)
    assert.match(jobsOf(wf('teamwain-lib-ship-workflows.yml')).report, /^ {4}runs-on: \$\{\{ fromJSON\(inputs\.runs-on\) \}\}$/m);
  });
});

describe('approval workflows: pull_request_target never touches PR code', () => {
  const PRT = PULL_REQUEST_TARGET;
  test('exactly review-record and unblock-on-push use pull_request_target (templates and reusable), nowhere else', () => {
    assert.deepEqual([...PRT].sort(), ['teamwain-lib-review-record.yml', 'teamwain-lib-unblock-on-push.yml']);
    for (const f of reusableFiles()) {
      const names = [...stripComments(wf(f)).matchAll(/pull_request_target/g)].length > 0;
      assert.equal(names, PRT.includes(f), f);
    }
    for (const f of PRT) assert.match(stripComments(tpl(TEMPLATE[f])), /^on:\n {2}pull_request_target:\n {4}types: \[(labeled|synchronize)\]$/m, f);
  });
  // parity: review-record.yml: pull_request_target › labeled, jen ready-to-ship, kód PR se necheckoutuje, token jen statuses: write (+ contents: read na checkout masteru)
  test('the checkout is the DEFAULT BRANCH only (no ref of the PR, no sparse list from the PR), credentials not persisted, no `run:` at all (the CLI replaces the inline node -e)', () => {
    for (const f of PRT) {
      const c = stripComments(wf(f));
      const checkouts = [...c.matchAll(/uses: actions\/checkout@[0-9a-f]{40}\n((?: {8,}.*\n)+)/g)];
      assert.ok(checkouts.length > 0, f);
      for (const m of checkouts) {
        assert.match(m[1], /^ {10}ref: \$\{\{ inputs\.default-branch \}\}$/m, `${f}: ref is the default branch`);
        assert.match(m[1], /persist-credentials: false/, f);
        assert.doesNotMatch(m[1], /pull_request|head|github\.sha|github\.ref|sparse/, `${f}: no PR reference in the checkout`);
      }
      assert.equal((c.match(/actions\/checkout@/g) ?? []).length, checkouts.length, f);
      assert.deepEqual(runBlocks(wf(f)), [], `${f}: no run: step - nothing of the event can reach a shell`);
      assert.doesNotMatch(c, /github\.head_ref|pull_request\.head\.ref|refs\/pull/, f);
    }
  });
  test('values of the event go only through `env:` of a run-task step (never `with:` / `args:` / run:); the only event values are PR number, SHA, repo, login, label, sender, before', () => {
    for (const f of PRT) {
      const c = stripComments(wf(f));
      for (const m of c.matchAll(/\$\{\{\s*(github\.event\.[A-Za-z0-9_.*]+)/g)) {
        const line = c.slice(0, m.index).split('\n').length;
        const where = c.split('\n').slice(0, line).reverse().find((l) => /^ {4,10}(if|env|with|run|args|task):/.test(l)) ?? '';
        assert.match(where, /^ {4}if:|^ {8,10}env:|^ {10}[A-Z_]+: /, `${f}: ${m[1]} appears only in if: or an env value`);
        assert.match(m[1], /^github\.event\.(action|pull_request\.(number|head\.sha|head\.repo\.full_name|labels\.\*\.name)|sender\.login|label\.name|before)$/, `${f}: ${m[1]}`);
      }
      for (const m of c.matchAll(/^ {10}args:.*$/gm)) assert.doesNotMatch(m[0], /github\.event/, f);
    }
  });
  test('fork guard of unblock / ready as upstream (head repo == this repository); review-record has none (as upstream) and the labels are inputs - an empty one disables the job', () => {
    const u = jobsOf(wf('teamwain-lib-unblock-on-push.yml'));
    for (const [id, label] of [['unblock', 'blocked-label'], ['ready', 'ready-label']]) {
      const cond = /^ {4}if: (.*)$/m.exec(u[id])[1];
      assert.match(cond, /github\.event\.pull_request\.head\.repo\.full_name == github\.repository/, id);
      assert.match(cond, new RegExp(`inputs\\.${label} != ''`), `${id}: empty label rejected`);
      assert.match(cond, new RegExp(`contains\\(github\\.event\\.pull_request\\.labels\\.\\*\\.name, inputs\\.${label}\\)`), id);
      assert.match(cond, /github\.event\.action == 'synchronize'/, id);
    }
    assert.doesNotMatch(jobsOf(wf('teamwain-lib-review-record.yml')).record, /head\.repo\.full_name == github\.repository/);
    const rr = /^ {4}if: (.*)$/m.exec(jobsOf(wf('teamwain-lib-review-record.yml')).record)[1];
    assert.match(rr, /inputs\.ready-label != ''/);
    assert.match(rr, /github\.event\.label\.name == inputs\.ready-label/);
    assert.match(rr, /github\.event\.action == 'labeled'/);
  });
  test('permissions of the three jobs are the minimum (statuses + contents / pull-requests + issues + contents); no environment in the unblock jobs; hosted runner `ubuntu-slim`', () => {
    assert.deepEqual(effectivePermissions(wf('teamwain-lib-review-record.yml')).record, { contents: 'read', statuses: 'write' });
    for (const id of ['unblock', 'ready']) {
      // `ready` additionally reads the captain marker (upstream PUSHWF-STITEK-1 #2113): `statuses: read` + `actions: read`, never more
      const extra = id === 'ready' ? { statuses: 'read', actions: 'read' } : {};
      assert.deepEqual(effectivePermissions(wf('teamwain-lib-unblock-on-push.yml'))[id], { contents: 'read', 'pull-requests': 'write', issues: 'write', ...extra });
      assert.doesNotMatch(jobsOf(wf('teamwain-lib-unblock-on-push.yml'))[id], /environment:|secrets\./);
    }
    for (const f of PRT) for (const block of Object.values(jobsOf(wf(f)))) assert.match(block, /^ {4}runs-on: \$\{\{ fromJSON\(inputs\.runs-on-light\) \}\}$/m, `${f}: never the control runner on a pull_request* trigger`);
  });
  test('the project templates of both are pure callers: one `uses:` job, no checkout, no run:, no step, values only as `with:` inputs', () => {
    for (const f of PRT) {
      const t = stripComments(tpl(TEMPLATE[f]));
      assert.deepEqual(runBlocks(tpl(TEMPLATE[f])), [], f);
      assert.doesNotMatch(t, /actions\/checkout|^ {4}steps:|\n {6}- uses|ref:|pull_request\.head|head\.sha|head\.ref|github\.head_ref|secrets:\s*inherit/m, f);
      assert.equal(Object.keys(jobsOf(tpl(TEMPLATE[f]))).length, 1, f);
      assert.match(t, /^ {4}uses: teamwain\/teamwain\/\.github\/workflows\/teamwain-[a-z-]+\.yml@__TEAMWAIN_REF__$/m, f);
      assert.doesNotMatch(t, /\$\{\{\s*github\.event\.pull_request\.head/, f);
    }
  });
  test('review-record (CLI) writes NOTHING but the status of the event SHA: one POST /statuses/<sha>, no label, comment, issue or branch call; a fork or a bad value writes nothing', async () => {
    const env = { PR: '7', SHA, LOGIN: 'acme-owner', LABEL: 'ready-to-ship', HEAD_REPO: 'acme/demo', RELEASE_APPROVAL_HMAC_KEY: KEY };
    const run = async (over) => {
      const p = project(); const s = scripted([['POST', /^\/statuses\//, {}]]); const j = jobEnv({ ...env, ...over });
      try { const { result: code } = await quiet(() => recordMain({ argv: [], env: j.env, deps: { root: p.dir, readRef: p.readRef, makeGh: s.makeGh } })); return { code, s }; } finally { j.cleanup(); p.cleanup(); }
    };
    const ok = await run({});
    assert.equal(ok.code, 0);
    const writes = ok.s.calls.filter((c) => c.method !== 'GET');
    assert.deepEqual(writes.map((c) => `${c.method} ${c.path}`), [`POST /statuses/${SHA}`]);
    assert.equal(writes[0].body.state, 'success');
    assert.equal(writes[0].body.context, 'release-train/review-sha');
    assert.deepEqual(ok.s.unexpected, []);
    for (const over of [{ HEAD_REPO: 'evil/fork' }, { SHA: 'zz' }, { LOGIN: 'a b' }, { PR: '-3' }, { LABEL: 'bug' }]) {
      const r = await run(over);
      assert.equal(r.s.calls.filter((c) => c.method !== 'GET').length, 0, JSON.stringify(over));
    }
  });
});

describe('approval workflows: nonce, inputs, regate, tap', () => {
  test('the nonce is in no `env:` / `with:` / `run:` / `args:` of any reusable workflow or template; no workflow input carries it (SHIP-B-2)', () => {
    for (const f of files) assert.doesNotMatch(stripComments(wf(f)), /nonce/i, `${f}: the reusable workflow never mentions the nonce`);
    for (const f of ['ship-workflows.yml', 'b-tap.yml']) {
      const t = stripComments(tpl(f));
      assert.match(t, /^ {6}nonce:$/m, `${f}: declared only as a dispatch input so the webhook may send it`);
      assert.doesNotMatch(t, /\$\{\{[^}]*nonce|inputs\.nonce/, `${f}: the nonce is never referenced by an expression (not passed on)`);
    }
  });
  test('the approval and the veto are decided by the code of the default branch: mode is exactly tap or veto (else nothing runs), sha is 40 hex (else verify fails and every later job is skipped)', () => {
    const w = jobsOf(wf('teamwain-lib-ship-workflows.yml'));
    assert.match(/^ {4}if: (.*)$/m.exec(w.verify)[1], /\(inputs\.mode == 'tap' \|\| inputs\.mode == 'veto'\)/);
    assert.match(w.verify, /\[\[ "\$SHA" =~ \^\[0-9a-f\]\{40\}\$ \]\]/);
    assert.match(w.verify, /\[ "\$MODE" = tap \] \|\| \[ "\$MODE" = veto \]/);
    for (const id of ['merge', 'gate_r1', 'merge_r1', 'gate_r2', 'merge_r2']) assert.ok(/needs\./.test(w[id]), id);
    assert.match(/^ {4}if: (.*)$/m.exec(w.merge)[1], /needs\.verify\.outputs\.ok == 'true'/);
    assert.match(w.close, /inputs\.mode != 'veto'/);
    assert.match(w.merge, /id: r\n\s+if: \$\{\{ inputs\.mode == 'veto' \}\}[\s\S]*?--recheck/);
  });
  test('regate chain: merge --regates-left 2, merge_r1 1, merge_r2 0; the gate tests the test merge of the previous job; merge_r* pass master, test merge and tested tree; the stamp binds the tree', () => {
    const w = jobsOf(wf('teamwain-lib-ship-workflows.yml'));
    assert.match(w.merge, /--workflows --up-to-date --regates-left 2/);
    assert.match(w.merge_r1, /--master \$\{\{ needs\.merge\.outputs\.master \}\} --test-merge \$\{\{ needs\.merge\.outputs\.test_merge \}\} --tested-tree \$\{\{ needs\.merge\.outputs\.tree \}\} --regates-left 1/);
    assert.match(w.merge_r2, /--master \$\{\{ needs\.merge_r1\.outputs\.master \}\} --test-merge \$\{\{ needs\.merge_r1\.outputs\.test_merge \}\} --tested-tree \$\{\{ needs\.merge_r1\.outputs\.tree \}\} --regates-left 0/);
    assert.match(w.gate_r1, /ref: \$\{\{ needs\.merge\.outputs\.test_merge \}\}/);
    assert.match(w.gate_r2, /ref: \$\{\{ needs\.merge_r1\.outputs\.test_merge \}\}/);
    assert.match(w.merge_r1, /GATE_TREE: \$\{\{ needs\.gate_r1\.outputs\.tree \}\}/); // review PR #86: tree via env, not argv
    assert.match(w.merge_r2, /GATE_TREE: \$\{\{ needs\.gate_r2\.outputs\.tree \}\}/);
    // port guard (not upstream): a regate without the three values would hand empty arguments to the task -> the job does not run
    for (const [id, prev] of [['merge_r1', 'merge'], ['merge_r2', 'merge_r1']]) {
      const cond = /^ {4}if: (.*)$/m.exec(w[id])[1];
      for (const k of ['master', 'test_merge', 'tree']) assert.match(cond, new RegExp(`needs\\.${prev}\\.outputs\\.${k} != ''`), `${id}: ${k}`);
    }
    assert.doesNotMatch(w.merge_r2, /regate-note|outputs:\n {6}result: .*\n {6}regate/);
    assert.match(w.merge_r1, /--regate-note/);
    assert.doesNotMatch(w.merge_r2, /--regate-note/);
    // GATE_RESULT=success only in `merge` (the gate is verified by the stamp in verify); the regate jobs take the real result of their gate
    assert.match(w.merge, /GATE_RESULT: success/);
    assert.match(w.merge_r1, /GATE_RESULT: \$\{\{ needs\.gate_r1\.result \}\}/);
    assert.match(w.merge_r2, /GATE_RESULT: \$\{\{ needs\.gate_r2\.result \}\}/);
  });
  test('close takes the LAST result; report takes the last result or the verify result; the template group is per PR and not the train group', () => {
    const w = jobsOf(wf('teamwain-lib-ship-workflows.yml'));
    assert.match(w.close, /RESULT: \$\{\{ needs\.merge_r2\.outputs\.result \|\| needs\.merge_r1\.outputs\.result \|\| needs\.merge\.outputs\.result \}\}/);
    assert.match(w.report, /RESULT: \$\{\{ needs\.merge_r2\.outputs\.result \|\| needs\.merge_r1\.outputs\.result \|\| needs\.merge\.outputs\.result \|\| needs\.verify\.outputs\.result \}\}/);
    const t = stripComments(tpl('ship-workflows.yml'));
    assert.match(t, /concurrency:\n {2}group: release-ship-wf-\$\{\{ inputs\.pr \}\}\n {2}cancel-in-progress: false/);
    assert.doesNotMatch(t, /group: release-train/);
  });
  // parity: release-b-tap.yml › captain: jen master, jen environment factory-secrets, contents: read + actions: write
  // parity: workflowy: žádost rozhoduje guard (výstup tap, SHIP-B-SLOTY-1), tap běží z master s environmentem a vlastní skupinou; skript maže klíč z prostředí
  test('b-tap: the tap job needs the default branch and the environment; `captain` runs only after an approval and has actions: write only; the run name carries ` r=<run> ` for the webhook', () => {
    const b = jobsOf(wf('teamwain-lib-b-tap.yml'));
    assert.match(b.captain, /needs\.tap\.result == 'success' && needs\.tap\.outputs\.approved == 'true'/);
    assert.match(b.tap, /approved: \$\{\{ steps\.tap\.outputs\.approved \}\}/);
    assert.deepEqual(effectivePermissions(wf('teamwain-lib-b-tap.yml')).captain, { contents: 'read', actions: 'write' });
    assert.match(stripComments(tpl('b-tap.yml')), /run-name: .* r=\$\{\{ inputs\.run \}\} #\$\{\{ inputs\.prs \}\}/);
    assert.match(stripComments(tpl('b-tap.yml')), /group: release-b-tap\n {2}cancel-in-progress: false/);
  });
  // parity: brake-train.yml: jen workflow_dispatch z master, jediné oprávnění issues: write, github.token, bez checkoutu a GCP
  // parity: štítek platform-brake: config, brake-train.yml i guard kapitána a okna (issues: read) mluví o stejném
  test('the platform brake: no checkout, no action, no secret, issues: write only; the label is an input (validated), never a literal; label = concurrency group = placeholder; the guard reads the same label', () => {
    const w = stripComments(wf('teamwain-lib-brake-train.yml'));
    assert.deepEqual(usesOf(wf('teamwain-lib-brake-train.yml')), []);
    assert.doesNotMatch(w, /checkout|secrets\.|environment:|platform-brake/);
    assert.deepEqual(effectivePermissions(wf('teamwain-lib-brake-train.yml')).brake, { issues: 'write' });
    assert.match(w, /BRAKE_LABEL: \$\{\{ inputs\.brake-label \}\}/);
    assert.match(w, /case "\$label" in ''\|-\*\|\*\[!A-Za-z0-9_\.:\\ -\]\*\)/);
    assert.match(w, /inputs\.brake-label != ''/);
    const t = stripComments(tpl('brake-train.yml'));
    assert.match(t, /concurrency:\n {2}group: __BRAKE_LABEL__\n/);
    assert.match(t, /brake-label: '__BRAKE_LABEL__'/);
    // the guard of the captain (T2g2a) reads the literal label: the data of the sample project and the guard must agree
    assert.equal(trainConfig().labels.platformBrake, 'platform-brake');
    assert.match(read(join(WF_DIR, 'teamwain-lib-captain.yml')), /-f labels="\$BRAKE_LABEL"/); // review PR #86: the captain reads the configured label (input brake-label)
  });
  test('inputs reach the reusable workflow as `with:` values; a caller grants at least the union of the jobs (the generic templates test pins the rest)', () => {
    for (const f of Object.values(TEMPLATE)) {
      const t = stripComments(tpl(f));
      assert.match(t, /^ {4}permissions:/m, f);
      assert.doesNotMatch(t, /secrets:\s*inherit/, f);
    }
  });
});
