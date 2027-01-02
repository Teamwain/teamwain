// T2g2a: upstream workflow-YAML tests of the captain, re-pointed at the reusable workflows (`// parity: <upstream test name>`); see docs/testy-parita.md.
// Text based like the other workflow tests. The job names, secret names and step names are the port's (English, `NOTIFY_*`, `APPROVAL_HMAC_KEY`, `WORKFLOWS_TOKEN`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { WF_DIR, effectivePermissions, evalIf, jobsOf, ownEvent, read, stripComments } from './wf-helpers.mjs';

const wf = (f) => read(join(WF_DIR, f));
const job = (f, id) => jobsOf(wf(f))[id];
const one = 'teamwain-ship-one.yml';
const after = 'teamwain-captain-after.yml';
const shipCallers = Object.keys(jobsOf(wf(after))).filter((j) => /^slot\d$|^workflows$/.test(j));

// parity: release-ship-one: razítko zapisuje finish (statuses: write) PŘED sloučením, gate bez zápisu; protitest
test('release-ship-one: razítko zapisuje finish (statuses: write) PŘED sloučením, gate bez zápisu; protitest', () => {
  const perms = effectivePermissions(wf(one));
  assert.equal(perms.finish.statuses, 'write');
  assert.equal(perms.gate.statuses, undefined);
  const finish = stripComments(job(one, 'finish'));
  assert.ok(finish.indexOf('task: gate-stamp') > 0 && finish.indexOf('task: gate-stamp') < finish.indexOf('task: captain-finish'), 'the stamp comes before the merge');
  assert.doesNotMatch(job(one, 'gate'), /gate-stamp/);
  // the stamp goes to the head the gate saw (prepare.sha / prepare_wf.sha), never another SHA
  assert.match(finish, /task: gate-stamp\n {10}args: --sha \$\{\{ needs\.prepare\.outputs\.sha \|\| needs\.prepare_wf\.outputs\.sha \}\} --source captain/);
  assert.doesNotMatch(finish, /github\.sha/);
  // counter-test: a gate that wrote statuses would be caught by the same regex
  assert.notEqual(effectivePermissions(wf(one).replace('    permissions:\n      contents: read\n    # RUN Y', '    permissions:\n      contents: read\n      statuses: write\n    # RUN Y')).gate.statuses, undefined);
});

// parity: release-captain: každý slot volající release-ship-one má statuses: write + checks: read (reusable workflow víc nedostane)
test('release-captain: každý slot volající release-ship-one má statuses: write + checks: read (reusable workflow víc nedostane)', () => {
  assert.ok(shipCallers.length >= 1);
  const perms = effectivePermissions(wf(after));
  for (const n of shipCallers) assert.deepEqual([perms[n].statuses, perms[n].checks], ['write', 'read'], n);
});

// parity: volající release-ship-one (sloty, workflows) a strop kapitána mají actions: write (#1242)
test('volající release-ship-one (sloty, workflows) a strop kapitána mají actions: write (#1242)', () => {
  assert.equal(shipCallers.length, 9);
  const perms = effectivePermissions(wf(after));
  for (const n of shipCallers) assert.equal(perms[n].actions, 'write', n);
  assert.equal(effectivePermissions(wf('teamwain-lib-captain.yml')).after.actions, 'write');
  assert.equal(effectivePermissions(wf(one)).await_wf.actions, 'write');
});

// parity: MINUTY-6: žádné čekání na nasazení na hosted (deploy_wait pryč), deploy_busy lehká kontrola, guard nespí (+ sebetest)
// T107B (#1238): the job deploy_busy is gone (nobody read its output); the check itself is in the guard, before anything is planned, and fails closed.
test('MINUTY-6: no waiting for a deploy on a hosted runner, the check for a running window is a part of the guard, the guard does not sleep', () => {
  const y = stripComments(wf('teamwain-lib-captain.yml'));
  assert.deepEqual(Object.keys(jobsOf(wf('teamwain-lib-captain.yml'))), ['guard', 'plan', 'after']);
  assert.doesNotMatch(y, /\bsleep\b|deploy_wait|deploy_busy/);
  assert.match(job('teamwain-lib-captain.yml', 'guard'), /if: \$\{\{ !cancelled\(\) && /);
  assert.match(job('teamwain-lib-captain.yml', 'plan'), /if: \$\{\{ !cancelled\(\) && .*needs\.guard\.result == 'success'/);
  const guard = job('teamwain-lib-captain.yml', 'guard');
  assert.match(guard, /select\(\.status != "completed"\)[\s\S]*?\|\| BUSY_CHECK=failed/);
  assert.match(guard, /echo "BUSY_CHECK=\$BUSY_CHECK"/);
});

test('T107B: an empty plan starts neither after_merge nor report; anything in it, also only a deferred PR, starts both; a dry run always reports', () => {
  const cond = (id) => /^ {4}if: \$\{\{ (.*) \}\}$/m.exec(job('teamwain-captain-after.yml', id))[1].replace(/fromJSON\(inputs\.(\w+) \|\| '\[\]'\)\[0\] != null/g, "inputs.$1-any == 'true'");
  const base = { 'github.event_name': 'schedule', 'github.repository': 'o/r', 'inputs.repo': 'o/r', ...ownEvent('o/r'), 'inputs.dry': 'false', 'inputs.batch': 'false' };
  const runs = (id, extra = {}) => evalIf(cond(id), { ...base, ...extra });
  for (const id of ['after_merge', 'report']) {
    assert.equal(runs(id), false, id);
    for (const part of ['order', 'workflows', 'riskb', 'deferred']) assert.equal(runs(id, { [`inputs.${part}-any`]: 'true' }), true, `${id} ${part}`);
  }
  assert.deepEqual([runs('after_merge', { 'inputs.dry': 'true' }), runs('report', { 'inputs.dry': 'true' })], [false, true]);
});

// parity: CAPTAIN-STALE-WF-1: release-ship-one.yml — brána sloučí master lokálně bez tokenu a PŘED check:full; finish předá --master a GATE_MASTER
test('CAPTAIN-STALE-WF-1: release-ship-one.yml — brána sloučí master lokálně bez tokenu a PŘED check:full; finish předá --master a GATE_MASTER', () => {
  const gate = stripComments(job(one, 'gate'));
  const at = (s) => gate.indexOf(`- name: ${s}`);
  const merge = gate.slice(at('Local merge with the default branch (no update-branch)'), at('PR class (check from git, classifier from the default branch)'));
  assert.ok(merge.length > 0 && at('Local merge with the default branch') < at('check:full'), 'the merge is before the PR code');
  assert.match(merge, /if: \$\{\{ needs\.prepare\.outputs\.master != '' \}\}/);
  assert.match(merge, /merge-base --is-ancestor "\$MERGE_MASTER" "origin\/\$BASE_BRANCH"/);
  assert.match(merge, /core\.hooksPath=\/dev\/null/);
  assert.doesNotMatch(merge, /token|secrets\.|git push/i);
  assert.match(gate, /master: \$\{\{ steps\.merge\.outputs\.master \}\}/);
  assert.match(stripComments(wf(one)), /master: \$\{\{ steps\.p\.outputs\.master \}\}/);
  const finish = stripComments(job(one, 'finish'));
  assert.match(finish, /GATE_MASTER: \$\{\{ needs\.gate\.outputs\.master \}\}/);
  assert.match(finish, /format\('--master \{0\}', needs\.prepare\.outputs\.master\)/);
  assert.doesNotMatch(gate, /WORKFLOWS_TOKEN|environment:/);
});

// parity: release-ship-one.yml: CAPTAIN_WORKFLOWS_TOKEN jen v prepare_wf, klíč schválení jen v await_wf; oba s environment captain-workflows
test('release-ship-one.yml: CAPTAIN_WORKFLOWS_TOKEN jen v prepare_wf, klíč schválení jen v await_wf; oba s environment captain-workflows', () => {
  for (const [name, block] of Object.entries(jobsOf(wf(one)))) {
    const usesToken = block.includes('secrets.WORKFLOWS_TOKEN');
    const usesKey = block.includes('secrets.APPROVAL_HMAC_KEY');
    const hasEnv = /^ {4}environment: \$\{\{ inputs\.workflows-environment \}\}$/m.test(block);
    assert.equal(usesToken, name === 'prepare_wf', name);
    assert.equal(usesKey, ['await_wf', 'verify'].includes(name), name);
    if (['prepare_wf', 'await_wf', 'verify'].includes(name)) {
      assert.ok(hasEnv, `${name} has the workflows environment`);
      assert.match(block, name === 'await_wf' ? /runs-on: \$\{\{ fromJSON\(inputs\.runs-on-hosted\) \}\}\n/ : /runs-on: \$\{\{ fromJSON\(inputs\.runs-on-light\) \}\}\n/, `${name} GitHub-hosted only`);
      assert.match(block, /ref: \$\{\{ inputs\.default-branch \}\}/, `${name}: checkout of the default branch, not the PR`);
    } else assert.doesNotMatch(block, /environment:/, name);
  }
  assert.ok(!Object.keys(jobsOf(wf(one))).includes('finish_wf'));
});

// parity: release-ship-one.yml: brána (gate, kód z PR) nedostane žádný token, klíč ani environment
test('release-ship-one.yml: brána (gate, kód z PR) nedostane žádný token, klíč ani environment', () => {
  const gate = job(one, 'gate');
  assert.doesNotMatch(gate, /WORKFLOWS_TOKEN|APPROVAL_HMAC_KEY|NOTIFY_|TELEGRAM_|EVENT_HMAC|DOCS_VERIFY_TOKEN/);
  assert.doesNotMatch(gate, /github\.token|GH_TOKEN|GITHUB_TOKEN/);
  assert.doesNotMatch(gate, /environment:/);
  assert.match(gate, /permissions:\n {6}contents: read\n {4}(#[^\n]*\n {4})*(outputs:|steps:)/);
});

// parity: release-ship-one.yml: await_wf jen po zelené bráně a jen když PR mění workflow; neslučuje; červená brána = obyčejný finish
test('release-ship-one.yml: await_wf jen po zelené bráně a jen když PR mění workflow; neslučuje; červená brána = obyčejný finish', () => {
  const aw = job(one, 'await_wf');
  assert.match(aw, /needs\.gate\.result == 'success'/);
  assert.match(aw, /needs\.route\.outputs\.finish == 'workflows'/);
  assert.match(aw, /task: captain-approval\n {10}args: --request/);
  assert.doesNotMatch(aw, /captain-finish|\/merge/);
  assert.match(aw, /statuses: write/);
  assert.match(job(one, 'finish'), /needs\.gate\.result != 'success'/);
  assert.match(job(one, 'prepare_wf'), /args: --pr \$\{\{ inputs\.pr \}\} --workflows/);
  assert.match(job(one, 'route'), /if: \$\{\{ inputs\.workflows && /);
  assert.match(wf(one), /value: \$\{\{ jobs\.await_wf\.outputs\.result \|\|/);
});

// parity: kapitán: job workflows volá release-ship-one.yml s workflows: true (nic nedispatchuje), token s právem workflows nikde
test('kapitán: job workflows volá release-ship-one.yml s workflows: true (nic nedispatchuje), token s právem workflows nikde', () => {
  for (const f of ['teamwain-lib-captain.yml', after]) assert.doesNotMatch(stripComments(wf(f)), /secrets\.(WORKFLOWS_TOKEN|APPROVAL_HMAC_KEY)/, f);
  assert.doesNotMatch(job('teamwain-lib-captain.yml', 'after'), /\n {4}(steps|runs-on|environment):/, 'the job after only calls the workflow');
  const w = job(after, 'workflows');
  assert.match(w, /uses: teamwain\/teamwain\/\.github\/workflows\/teamwain-ship-one\.yml@v0/);
  assert.match(w, /workflows: true/);
  assert.match(w, /pr: \$\{\{ fromJSON\(inputs\.workflows\)\[0\] \}\}/);
  const rest = [...shipCallers, 'after_merge'].reduce((t, n) => t.replace(job(after, n), ''), stripComments(wf(after)));
  assert.doesNotMatch(rest, /--dispatch|actions: write/);
  for (const n of shipCallers) assert.doesNotMatch(job(after, n), /--dispatch/, n);
});

// parity: CAPTAIN-WF-HOURLY-1: release-captain.yml — job workflows jde v hodinovém běhu jen s tap == true; plán dostává tap přes env
test('CAPTAIN-WF-HOURLY-1: release-captain.yml — job workflows jde v hodinovém běhu jen s tap == true; plán dostává tap přes env', () => {
  assert.match(job(after, 'workflows'), /\(inputs\.window != 'hourly' \|\| inputs\.tap == 'true'\)/);
  assert.match(job('teamwain-lib-captain.yml', 'plan'), /--tap \$\{\{ needs\.guard\.outputs\.tap == 'true' && 'true' \|\| 'false' \}\}/);
});

// parity: release-ship-one.yml: verify před prepare i prepare_wf; environment captain-workflows; kód PR se necheckoutuje; výsledek verify ve výstupu
test('release-ship-one.yml: verify před prepare i prepare_wf; environment captain-workflows; kód PR se necheckoutuje; výsledek verify ve výstupu', () => {
  const v = job(one, 'verify');
  assert.match(v, /environment: \$\{\{ inputs\.workflows-environment \}\}/);
  assert.match(v, /runs-on: \$\{\{ fromJSON\(inputs\.runs-on-light\) \}\}\n/);
  assert.match(v, /task: captain-review\n {10}args: --pr \$\{\{ inputs\.pr \}\}/);
  assert.match(v, /ref: \$\{\{ inputs\.default-branch \}\}/);
  assert.equal(v.split('actions/checkout@').length - 1, 1, 'one checkout, of the default branch');
  assert.doesNotMatch(v, /WORKFLOWS_TOKEN|TELEGRAM_|NOTIFY_|DOCS_VERIFY_TOKEN|contents: write/);
  assert.match(v, /permissions:\n {6}contents: read\n/);
  for (const name of ['prepare', 'prepare_wf']) {
    const j = job(one, name);
    assert.match(j, /needs: \[route, verify\]/, name);
    assert.match(j, /needs\.verify\.outputs\.proceed == 'true'/, name);
    assert.match(j, /VERIFIED_SHA: \$\{\{ needs\.verify\.outputs\.sha \}\}/, name);
    assert.doesNotMatch(j, /APPROVAL_HMAC_KEY|NOTIFY_|TELEGRAM_/, name);
  }
  assert.doesNotMatch(job(one, 'gate'), /needs\.verify|VERIFIED_SHA|APPROVAL_HMAC_KEY/);
  assert.match(wf(one), /jobs\.prepare\.outputs\.result \|\| jobs\.verify\.outputs\.result \|\| jobs\.route\.outputs\.result/);
  assert.ok(wf(one).indexOf('\n  verify:\n') < wf(one).indexOf('\n  prepare:\n'));
});

// parity: workflow: PLAN_RISK do verify (ship-one i dávka), vstup `risk` v ship-one a předání ze všech slotů i z cesty „workflow“
test('workflow: PLAN_RISK do verify (ship-one i dávka), vstup `risk` v ship-one a předání ze všech slotů i z cesty „workflow“', () => {
  assert.match(wf(one), /risk:\n {8}description: 'SHIP-SHA-1/);
  assert.match(job(one, 'verify'), /PLAN_RISK: \$\{\{ inputs\.risk \}\}/);
  for (const n of shipCallers) assert.match(job(after, n), /risk: \$\{\{ inputs\.risk \}\}/, n);
  assert.match(job('teamwain-lib-captain.yml', 'after'), /\n {6}risk: \$\{\{ needs\.plan\.outputs\.risk \}\}\n/);
  assert.match(job('teamwain-b-request.yml', 'request'), /PLAN_RISK: \$\{\{ inputs\.risk \}\}/);
});

// parity: release-captain.yml › plan: checks: read s komentářem, žádné zápisové oprávnění; jiné joby kapitána beze změny (snímek)
test('release-captain.yml › plan: checks: read s komentářem, žádné zápisové oprávnění; jiné joby kapitána beze změny (snímek)', () => {
  const raw = wf('teamwain-lib-captain.yml');
  const plan = raw.slice(raw.indexOf('\n  plan:\n'), raw.indexOf('\n  after:\n'));
  assert.match(plan, /# KAPITAN-CERVENY-CHECK-1: reads check runs of the PR head \(a red check = the PR is not taken\); nothing else\n {6}checks: read\n/);
  assert.doesNotMatch(plan.replace(/#[^\n]*/g, ''), /: write/);
});

// parity: release-captain-after.yml: job after_merge — jediný run, jediný připnutý checkout bez ref, CTL_RUNS_ON (výchozí ubuntu-24.04), actions: write, github.token
test('release-captain-after.yml: job after_merge — jediný run, jediný připnutý checkout bez ref, CTL_RUNS_ON (výchozí ubuntu-24.04), actions: write, github.token', () => {
  const am = job(after, 'after_merge');
  assert.equal(stripComments(am).split('task: after-merge').length - 1, 1, 'one call of after-merge');
  assert.equal(am.split('actions/checkout@93cb6efe18208431cddfb8368fd83d5badbf9bfd').length - 1, 1, 'one pinned checkout (of the default branch, persist-credentials: false)');
  assert.match(am, /runs-on: \$\{\{ fromJSON\(inputs\.runs-on\) \}\}/);
  assert.deepEqual(effectivePermissions(wf(after)).after_merge, { contents: 'read', actions: 'write' });
  assert.match(am, /GH_TOKEN: \$\{\{ github\.token \}\}/);
  assert.doesNotMatch(am, /secrets\./);
});
