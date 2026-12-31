// T2g3b: structure of the reusable workflows of the deploy window, the hotfix, the health watchers, the summaries and the flake hunt (teamwain-window, -hotfix, -master-health, -pr-health, -night-summary,
// -day-summary, -flake-hunt): explicit events, permissions EQUAL to upstream job by job, secrets only where upstream reads them, the repository guard, fail-closed switches, run-task coverage of every upstream
// CLI call, `workflow_run` without any data of the triggering run. The upstream workflow tests (master-health, pr-health, night-summary, nightly-flake-hunt, release-window) are re-pointed here (`// parity:`).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { GATE_CONTEXT } from '#core/gate/gate-status.mjs';
import { DEFAULT_AFTER_MERGE_WORKFLOWS } from '#core/train/names.mjs';
import { TASKS, ARG_RE } from '../run-task.mjs';
import { HEALTH_PORTS, TEMPLATE_DIR, UPSTREAM_WF, WF_DIR, effectivePermissions, evalIf, jobName, jobsOf, read, reusableFiles, runBlocks, stripComments, topPermissions, triggersOf, usesOf, SKIP_NO_UPSTREAM , readUp, withoutForkGuard } from './wf-helpers.mjs';

const files = Object.keys(HEALTH_PORTS);
const wf = (f) => read(join(WF_DIR, f));
const up = (f) => readUp(join(UPSTREAM_WF, HEALTH_PORTS[f]));
const code = (f) => stripComments(wf(f));
const tpl = (f) => read(join(TEMPLATE_DIR, f));
const tplCode = (f) => stripComments(tpl(f));
const job = (f, id) => jobsOf(wf(f))[id];
const secretsIn = (block) => [...new Set([...stripComments(block).matchAll(/\$\{\{\s*secrets\.(\w+)/g)].map((m) => m[1]))].sort();
/** upstream secret name -> name in the port */
const MAP = { TELEGRAM_BOT_TOKEN: 'NOTIFY_BOT_TOKEN', TELEGRAM_CHAT_ID: 'NOTIFY_CHAT_ID', FACTORY_EVENT_HMAC: 'EVENT_HMAC' };
const NOTIFY = ['EVENT_HMAC', 'NOTIFY_BOT_TOKEN', 'NOTIFY_CHAT_ID'];
/** secrets a job may read (port names): the notification ones where upstream has them; DOCS_VERIFY_TOKEN (the app repository checkout) is not carried over at all */
const ALLOWED = {
  'teamwain-lib-window.yml': { guard: NOTIFY, run: NOTIFY },
  'teamwain-lib-hotfix.yml': { hotfix: NOTIFY },
  'teamwain-lib-master-health.yml': { gate: [], report: NOTIFY },
  'teamwain-lib-pr-health.yml': { health: NOTIFY },
  'teamwain-lib-night-summary.yml': { summary: NOTIFY },
  'teamwain-lib-day-summary.yml': { summary: NOTIFY },
  'teamwain-lib-flake-hunt.yml': { hunt: [], report: NOTIFY }, // AUDIT-FLAKE-1 (#2020): the hunt has no secret, the report has the notification ones
};

describe('health workflows: set, jobs, events', () => {
  test('job ids are the upstream job ids (nothing omitted, nothing added)', { skip: SKIP_NO_UPSTREAM }, () => { // parity: všechny workflowy se načtou YAML parserem a mají jobs
    for (const f of files) {
      assert.deepEqual(Object.keys(jobsOf(wf(f))).sort(), Object.keys(jobsOf(up(f))).sort(), f);
      assert.ok(Object.keys(jobsOf(wf(f))).length > 0, `${f} has jobs`);
    }
  });
  test('workflow_call only; every job names the events of the CALLER explicitly and has the repository guard (nothing runs for pull_request or any other event)', () => {
    const EVENTS = {
      'teamwain-lib-window.yml': ['schedule', 'workflow_dispatch'], 'teamwain-lib-hotfix.yml': ['workflow_dispatch'], 'teamwain-lib-night-summary.yml': ['schedule', 'workflow_dispatch'], 'teamwain-lib-day-summary.yml': ['schedule', 'workflow_dispatch'],
      'teamwain-lib-flake-hunt.yml': ['schedule', 'workflow_dispatch'], 'teamwain-lib-master-health.yml': ['push', 'workflow_dispatch'], 'teamwain-lib-pr-health.yml': ['workflow_run', 'push', 'schedule', 'workflow_dispatch'],
    };
    for (const f of files) {
      assert.deepEqual(triggersOf(wf(f)), ['workflow_call'], f);
      for (const [id, block] of Object.entries(jobsOf(wf(f)))) {
        const cond = /^ {4}if: (.*)$/m.exec(block)?.[1] ?? '';
        if (id === 'run') { assert.match(cond, /needs\.guard\.outputs\.go == 'true'/, `${f}/${id}: runs only after the guard said go`); }
        assert.match(cond, /github\.repository == inputs\.repo/, `${f}/${id}: repository guard`);
        const named = [...new Set([...cond.matchAll(/github\.event_name == '(\w+)'/g)].map((m) => m[1]))].sort();
        assert.deepEqual(named, [...(f === 'teamwain-lib-master-health.yml' && id === 'decide' ? ['push', 'workflow_dispatch'] : EVENTS[f])].sort(), `${f}/${id}: explicit events`); // decide: a push, or a dispatch by the bot (CI-KAPACITA-1 #2091)
        assert.doesNotMatch(cond, /pull_request/, `${f}/${id}`);
      }
    }
  });
  test('the default branch only: a manual / schedule run from another branch does nothing (the ref is compared with the input default-branch), except workflow_run which always runs on the default branch', () => {
    for (const f of files) {
      if (['teamwain-lib-hotfix.yml', 'teamwain-lib-window.yml'].includes(f)) continue; // dispatch: the checkout is the default branch and the deploy ref is the default branch of the project context
      for (const [id, block] of Object.entries(jobsOf(wf(f)))) {
        if (id === 'run') continue;
        assert.match(/^ {4}if: (.*)$/m.exec(block)[1], /github\.ref == format\('refs\/heads\/\{0\}', inputs\.default-branch\)/, `${f}/${id}`);
      }
    }
    for (const f of ['teamwain-lib-window.yml', 'teamwain-lib-hotfix.yml']) for (const body of [wf(f)]) assert.match(stripComments(body), /ref: \$\{\{ inputs\.default-branch \}\}/, `${f}: checkout of the default branch`);
  });
  test('job names are unique over all reusable workflows, never the gate stamp, and every one is listed in docs/workflows.md', () => {
    const docs = read(join(WF_DIR, '..', '..', 'docs', 'workflows.md'));
    const seen = new Map();
    for (const f of reusableFiles()) for (const [id, block] of Object.entries(jobsOf(wf(f)))) {
      const n = jobName(block);
      assert.ok(n, `${f}/${id}`);
      assert.notEqual(n, GATE_CONTEXT);
      assert.ok(!seen.has(n), `${n}: duplicate of ${seen.get(n)}`);
      seen.set(n, `${f}/${id}`);
      if (files.includes(f)) assert.ok(docs.includes(`\`${n}\``), `docs/workflows.md lists the job "${n}"`);
    }
  });
});

describe('health workflows: permissions, secrets, environments', () => {
  test('top level `permissions: {}`, no write-all / id-token / inherit / pull_request_target; no concurrency / run-name in the reusable files (the caller owns them)', () => { // parity: master-health.yml: spouštěče, souběh, oprávnění a rozdělení secretů
    for (const f of files) {
      assert.deepEqual(topPermissions(wf(f)), {}, f);
      assert.doesNotMatch(code(f), /write-all|read-all|id-token|secrets:\s*inherit|pull_request_target|^concurrency:|\n {4}concurrency:|^run-name:/m, f);
    }
  });
  test('permissions of every job EQUAL the upstream ones - job by job (never more, never less)', { skip: SKIP_NO_UPSTREAM }, () => {
    for (const f of files) {
      const ours = effectivePermissions(wf(f)); const theirs = effectivePermissions(up(f));
      assert.deepEqual(Object.keys(ours).sort(), Object.keys(theirs).sort(), f);
      for (const [id, perms] of Object.entries(ours)) assert.deepEqual(perms, theirs[id], `${f}/${id}`);
    }
  });
  test('a secret is read only in the jobs where upstream reads it (notification secrets only); DOCS_VERIFY_TOKEN and the approval / workflows tokens nowhere', { skip: SKIP_NO_UPSTREAM }, () => {
    for (const f of files) for (const [id, block] of Object.entries(jobsOf(wf(f)))) {
      assert.deepEqual(secretsIn(block), [...(ALLOWED[f][id] ?? [])].sort(), `${f}/${id}`);
      const theirs = [...new Set([...stripComments(jobsOf(up(f))[id] ?? '').matchAll(/\$\{\{\s*secrets\.(\w+)/g)].map((m) => MAP[m[1]] ?? m[1]))];
      for (const s of secretsIn(block)) assert.ok(theirs.includes(s), `${f}/${id}: upstream does not read ${s} here`);
    }
    for (const f of files) assert.doesNotMatch(code(f), /DOCS_VERIFY_TOKEN|APPROVAL_HMAC_KEY|WORKFLOWS_TOKEN|github\.com\/FilHerCZ|FilHerCZ\/partner-moo[d]/, `${f}: no token of the approval path, no app repository checkout`);
  });
  test('secrets reach ONE step through its env only (never a job-level env, never an expression in run:); the environment of a job comes from the input notify-environment', { skip: SKIP_NO_UPSTREAM }, () => {
    for (const f of files) {
      for (const [id, block] of Object.entries(jobsOf(wf(f)))) {
        if (secretsIn(block).length) assert.doesNotMatch(block, /^ {4}env:/m, `${f}/${id}: no job-level env with secrets`);
        const env = /^ {4}environment: (.*)$/m.exec(block)?.[1];
        const upEnv = /^ {4}environment: (.*)$/m.exec(jobsOf(up(f))[id] ?? '')?.[1];
        assert.equal(Boolean(env), Boolean(upEnv), `${f}/${id}: an environment exactly where upstream has one`);
        if (env) assert.equal(env, '${{ inputs.notify-environment }}', `${f}/${id}`);
      }
      for (const body of runBlocks(wf(f))) assert.doesNotMatch(body, /\$\{\{/, `${f}: no expression inside a script`);
    }
  });
  test('the notification step env names the upstream variables (TELEGRAM_BOT_TOKEN ← NOTIFY_BOT_TOKEN ...) and the CLI of the notify adapter reads them', () => {
    for (const f of files) for (const m of code(f).matchAll(/^ +(TELEGRAM_BOT_TOKEN|FACTORY_EVENT_HMAC|TELEGRAM_CHAT_ID): \$\{\{ secrets\.(\w+) \}\}$/gm)) assert.equal(MAP[m[1]], m[2], `${f}: ${m[1]}`);
  });
  test('third-party actions pinned to a full SHA, teamwain actions at the one ref @v0, every checkout keeps no credentials', () => {
    for (const f of files) {
      for (const u of usesOf(wf(f))) { const [path, ref] = u.split('@'); if (path.startsWith('teamwain/teamwain/')) assert.equal(ref, 'v0', `${f}: ${u}`); else assert.match(ref, /^[0-9a-f]{40}$/, `${f}: ${u}`); }
      assert.equal((code(f).match(/persist-credentials: false/g) ?? []).length, (code(f).match(/actions\/checkout@/g) ?? []).length, f);
    }
  });
  test('runners: control jobs take runners.control, the checks of the default branch take runners.gate; the only jobs on the hosted key (runners.hosted, never a shared server) are the hosted hotfix job and the hosted report job of the flake hunt, both with an environment (as upstream)', () => {
    for (const f of files) for (const [id, block] of Object.entries(jobsOf(wf(f)))) {
      const r = /^ {4}runs-on: (.+)$/m.exec(block)?.[1];
      if (/^\$\{\{ fromJSON\(inputs\.(runs-on|gate-runs-on)\) \}\}$/.test(r)) {
        const gate = (f === 'teamwain-lib-master-health.yml' && id === 'gate') || (f === 'teamwain-lib-flake-hunt.yml' && id === 'hunt');
        assert.equal(r.includes('gate-runs-on'), gate, `${f}/${id}`);
      } else assert.ok(['teamwain-lib-hotfix.yml/hotfix:${{ fromJSON(inputs.runs-on-hosted) }}', 'teamwain-lib-flake-hunt.yml/report:${{ fromJSON(inputs.runs-on-hosted) }}'].includes(`${f}/${id}:${r}`), `${f}/${id}:${r}`); // the report of the flake hunt: GitHub-hosted as upstream (secrets, no project code)
    }
  });
});

describe('health workflows: run-task coverage and fail-closed switches', () => {
  test('every upstream CLI call has a run-task task, every task named exists, every argument fits the run-task allowlist shape; no value is formatted into args', { skip: SKIP_NO_UPSTREAM }, () => {
    const cli = { 'window-guard': 'window-guard', 'window-run': 'window-run', 'hotfix-check': 'hotfix-check', 'hotfix-run': 'hotfix-run', 'master-health-skip': 'master-health-skip', 'master-health-report': 'master-health-report',
      'gate-classify': 'gate-classify', 'pr-health': 'pr-health', 'night-summary': 'night-summary', 'day-summary': 'day-summary', 'flake-hunt': 'flake-hunt', 'semgrep-run': 'semgrep-run', 'deps-audit': 'deps-audit' };
    const called = new Set();
    for (const f of files) for (const m of stripComments(up(f)).matchAll(/node (?:"[^"]*\/)?scripts\/(?:release|security)\/([a-z-]+)\.mjs/g)) called.add(m[1]);
    for (const c of called) { assert.ok(cli[c], `upstream calls ${c}: add it to this map`); assert.ok(Object.hasOwn(TASKS, cli[c]), `task ${cli[c]}`); }
    // upstream `npm run check:full` = the `local-checks` task; `vendor-core.mjs --prepare` = the input prepare-command (a script of the product)
    assert.ok(Object.hasOwn(TASKS, 'local-checks'));
    const named = new Set();
    for (const f of files) for (const m of code(f).matchAll(/^\s+task:\s*(\S+)/gm)) named.add(m[1]);
    for (const c of called) assert.ok(named.has(cli[c]), `the port calls ${cli[c]}`);
    assert.ok(named.has('local-checks'));
    for (const t of named) assert.ok(Object.hasOwn(TASKS, t), t);
    for (const f of files) for (const m of code(f).matchAll(/^\s+args:\s*(.+)$/gm)) {
      assert.doesNotMatch(m[1], /format\(/, `${f}: no format() into args`);
      for (const a of m[1].replace(/\$\{\{.*?\}\}/g, '').split(/\s+/).filter(Boolean)) assert.match(a, ARG_RE, `${f}: ${a}`);
    }
    for (const f of ['teamwain-lib-master-health.yml', 'teamwain-lib-flake-hunt.yml']) { assert.match(code(f), /PREPARE_COMMAND: \$\{\{ inputs\.prepare-command \}\}/, `${f}: the product prepare step is an input`); assert.doesNotMatch(code(f), /vendor-core/, f); }
  });
  test('no literal of the product or of the time zone in the reusable files: no Prague / master / deploy-*-pm-arm64 / release-*.yml names', () => {
    for (const f of files) assert.doesNotMatch(code(f), /Europe\/Prague|refs\/heads\/master|\bmaster\b.*ref|deploy-(functions-)?pm-arm64|release-(window|captain)\.yml|partner-?mood|pm-ctl|CTL_RUNS_ON|CI_RUNS_ON|factory-secrets/i, f);
  });
  test('the dry-run switches fail closed: live only for schedule or the exact value false (window), a manual run of the summaries / the conflict watcher is a dry run unless the exact value false, hotfix defaults to a dry run', () => {
    assert.match(job('teamwain-lib-window.yml', 'guard'), /if \[ "\$EVENT" = schedule \] \|\| \[ "\$DRY_INPUT" = false \]; then echo "dry=false"/);
    for (const f of ['teamwain-lib-night-summary.yml', 'teamwain-lib-day-summary.yml', 'teamwain-lib-pr-health.yml']) assert.match(code(f), /DRY_RUN: \$\{\{ github\.event_name == 'workflow_dispatch' && inputs\.dry-run != 'false' && 'true' \|\| 'false' \}\}/, f);
    for (const f of ['teamwain-lib-window.yml', 'teamwain-lib-hotfix.yml', 'teamwain-lib-night-summary.yml', 'teamwain-lib-day-summary.yml', 'teamwain-lib-pr-health.yml']) assert.match(code(f), /dry-run:\n {8}description: [^\n]*\n {8}type: string\n {8}required: false\n {8}default: '(true)'/, `${f}: the default of the input is a dry run`);
    assert.match(code('teamwain-lib-hotfix.yml'), /DRY_RUN: \$\{\{ inputs\.dry-run \}\}/);
    assert.match(code('teamwain-lib-hotfix.yml'), /default: 'false'\n {4}[^\n]*\n|include-critical:[\s\S]*?default: 'false'/);
  });
});

describe('port of upstream workflow tests (release-window, hotfix)', () => {
  const win = (id) => job('teamwain-lib-window.yml', id);
  test('the window on GitHub = only the guard + the dispatch: no plan, no build, no npm, no deploy identity; the dispatch only through the window-run task (the deploy adapter names the workflow)', () => { // parity: T8-3: okno na GitHubu = jen guard + dispatch — žádný plán, build ani npm; deploy workflow nedostal nový vstup
    const c = code('teamwain-lib-window.yml');
    assert.doesNotMatch(c, /npm |window-plan|build|id-token|google-github-actions|gh workflow run|\/dispatches/);
    assert.deepEqual(Object.keys(jobsOf(wf('teamwain-lib-window.yml'))), ['guard', 'run']);
    assert.match(win('run'), /task: window-run/);
    assert.match(win('run'), /needs: guard/);
    for (const body of runBlocks(wf('teamwain-lib-window.yml'))) assert.doesNotMatch(body, /gh workflow|dispatches|deploy/i);
  });
  test('the window reads the guard outputs only after a validation step (window, dry, source) and the --dry-run argument is a literal chosen by an expression', () => {
    const run = win('run');
    assert.ok(run.indexOf('Validate the guard outputs') < run.indexOf('task: window-run'));
    assert.match(run, /noon\|evening\|morning\|hourly\|manual\|w\[0-9\]\[0-9\]\[0-9\]\[0-9\]/);
    assert.match(run, /args: \$\{\{ needs\.guard\.outputs\.dry == 'true' && '--dry-run' \|\| '' \}\}/);
    assert.match(win('guard'), /KIND: deploy/);
  });
  test('the window watches the same group as the captain (the template), the brake label and the caller workflow name are validated inputs', () => {
    assert.match(tplCode('window.yml'), /group: release-train\n {2}cancel-in-progress: false/);
    assert.match(win('guard'), /invalid window-workflow/);
    assert.match(win('guard'), /invalid brake-label/);
    assert.match(win('guard'), /labels="\$BRAKE_LABEL"/);
  });
  test('the hotfix: checks before the dispatch, the cleaned list of functions is an OUTPUT of the check, a hand-started run only, the default is a dry run', () => {
    const h = job('teamwain-lib-hotfix.yml', 'hotfix');
    assert.ok(h.indexOf('task: hotfix-check') < h.indexOf('task: hotfix-run'));
    assert.match(h, /ONLY: \$\{\{ steps\.check\.outputs\.only \}\}/);
    assert.match(h, /ONLY: \$\{\{ inputs\.only \}\}/);
    assert.match(/^ {4}if: (.*)$/m.exec(h)[1], /^\$\{\{ github\.event_name == 'workflow_dispatch' && github\.repository == inputs\.repo && github\.event\.repository\.full_name == github\.repository && github\.event\.repository\.fork == false \}\}$/);
    assert.match(tplCode('hotfix.yml'), /dry_run:\n {8}description: [^\n]*\n {8}type: boolean\n {8}default: true/);
    assert.match(tplCode('hotfix.yml'), /group: hotfix-deploy\n {2}cancel-in-progress: false/);
    assert.deepEqual(triggersOf(tpl('hotfix.yml')), ['workflow_dispatch']);
  });
});

describe('port of upstream workflow tests (master-health)', () => {
  const mh = 'teamwain-lib-master-health.yml';
  // parity: workflow: rozhoduje job decide (pm-ctl, jen čtení) skriptem ze stavu před pushem; drahé kroky gate jen bez skipu
  test('T281 (#1642): the decision is a step of the gate, before any code of the project, by the script of the pinned teamwain ref; continue-on-error = the full gate; the expensive steps run only without a skip', () => {
    const { steps } = parse(wf(mh)).jobs.gate;
    const at = (f) => steps.findIndex(f);
    const install = at((s) => s.name === 'Install the dependencies');
    const skip = steps[at((s) => s.id === 'skip')];
    assert.deepEqual([skip.with, skip['continue-on-error']], [{ task: 'master-health-skip' }, true]);
    assert.match(skip.if, /github\.event_name == 'push' \|\| github\.actor == 'github-actions\[bot\]'/, 'a manual run of a person = the full gate');
    // the token reaches only steps that run before the project: no step from the install on has it
    const withToken = steps.filter((s) => JSON.stringify(s).includes('github.token'));
    assert.deepEqual(withToken.map((s) => s.id), ['dispatchbefore', 'skip', 'red']);
    for (const s of withToken) { assert.ok(steps.indexOf(s) < install, s.id); assert.equal(s['continue-on-error'], true, s.id); }
    assert.ok(steps.filter((s) => String(s.uses).startsWith('actions/checkout@')).every((s) => s.with['persist-credentials'] === false));
    for (const step of ['Install the dependencies', 'check:full']) assert.match(steps.find((s) => s.name === step).if, /&& steps\.skip\.outputs\.skip != 'true' \}\}$/, step);
    assert.equal(steps.filter((s) => /&& steps\.skip\.outputs\.skip == 'true' \}\}$/.test(s.if)).length, 4, 'the four binding security checks run only on a skip');
  });
  test('T281: the report starts a machine only when it has something to say: a red gate, or a green one with an open (or unknown) red issue', () => {
    const own = "github.event_name == 'push'";
    const cond = parse(wf(mh)).jobs.report.if.replace(/^\$\{\{\s*|\s*\}\}$/g, '').split(` && (${own}`)[0];
    const starts = (result, on, red) => evalIf(cond, { 'needs.gate.result': result, 'needs.gate.outputs.on': on, 'needs.gate.outputs.red': red });
    assert.deepEqual([starts('failure', '', ''), starts('failure', 'true', 'false'), starts('success', 'true', 'true'), starts('success', 'true', '')], [true, true, true, true]);
    assert.deepEqual([starts('success', 'true', 'false'), starts('success', 'false', ''), starts('cancelled', 'true', ''), starts('skipped', '', '')], [false, false, false, false]);
    const script = parse(wf(mh)).jobs.gate.steps.find((s) => s.id === 'red').run;
    const answer = (gh) => { const dir = mkdtempSync(join(tmpdir(), 'red-')); writeFileSync(join(dir, 'gh'), `#!/bin/sh\n${gh}\n`, { mode: 0o755 }); const out = join(dir, 'out'); const r = spawnSync('bash', ['-eo', 'pipefail', '-c', script], { env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, REPO: 'o/r', GITHUB_OUTPUT: out }, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return readFileSync(out, 'utf8').trim(); };
    assert.deepEqual([answer('echo 0'), answer('echo 1'), answer('exit 1'), answer('true')], ['open=false', 'open=true', 'open=true', 'open=true']);
  });
  test('the gate runs the checks over the default branch: `local-checks --full` WITHOUT --gate / --root (no PR code), FORCE_FULL and SEMGREP_STRICT=1 explicitly, no token, no secret, no environment', () => { // parity: master-health.yml: závazný Semgrep na masteru výslovně (SEMGREP_STRICT=1 v kroku check:full)
    const g = job(mh, 'gate');
    const full = g.split('- name: check:full')[1];
    assert.match(full, /task: local-checks/);
    const { gate } = parse(wf('teamwain-lib-master-health.yml')).jobs, soft = gate.steps.filter((x) => x['continue-on-error']).map((x) => x.id ?? x.name);
    assert.ok(gate['continue-on-error'] === undefined && soft.length > 0 && soft.every((id) => ['dispatchbefore', 'skip', 'red', 'Remove the job temp folder (own runner)'].includes(id)), `only the questions before the checks and the cleanup may fail without a red gate: ${soft}`);
    assert.match(full, /args: --full \$\{\{ steps\.kind\.outputs\.kind == 'docs' && '--docs-only' \|\| '' \}\}/);
    assert.match(full, /FORCE_FULL: '1'/);
    assert.match(full, /SEMGREP_STRICT: '1'/);
    assert.doesNotMatch(g, /--gate|--root|secrets\.|environment:/);
    assert.doesNotMatch(g.split('- name: Install the dependencies')[1], /github\.token|GH_TOKEN/);
    assert.deepEqual(effectivePermissions(wf(mh)).gate, { contents: 'read', statuses: 'read', 'pull-requests': 'read', issues: 'read' });
  });
  test('a manual run = kind code (the full gate), decided BEFORE any comparison with the previous commit; the base reaches the classifier as a local ref, never as an argument value', () => { // parity: master-health.yml: ruční spuštění (workflow_dispatch) = kind=code, tedy plná brána, a to dřív než porovnání s předchozím commitem
    const g = job(mh, 'gate');
    const base = g.split('id: base')[1].split('- name: Class of the commit')[0];
    assert.ok(base.indexOf('= workflow_dispatch') < base.indexOf('git rev-parse'), 'dispatch is handled first');
    assert.match(g, /classify=false/);
    assert.match(g, /if: \$\{\{ steps\.installed\.outputs\.on == 'true' && steps\.base\.outputs\.classify == 'true' \}\}/);
    assert.match(g, /args: --git refs\/teamwain\/base --github-output/);
    assert.match(g, /kind: \$\{\{ steps\.kind\.outputs\.kind == 'docs' && 'docs' \|\| 'code' \}\}/.source ? /kind: \$\{\{ steps\.kind\.outputs\.kind == 'docs' && 'docs' \|\| 'code' \}\}/ : /x/);
    assert.match(code(mh), /allow-failure: 'true'/, 'a failing classifier = the class stays code (fail closed)');
  });
  test('report: the only job with the notification secrets, no project code (no install / prepare / check), nothing taken from the event payload; red -> report, the script is the pinned one', () => { // parity: workflow master-health.yml: job Hlášení nebere data z payloadu události (pm-ctl, MINUTY-3)
    const r = job(mh, 'report');
    assert.deepEqual(secretsIn(r), NOTIFY);
    assert.doesNotMatch(withoutForkGuard(r), /install|prepare|local-checks|head_commit|github\.event\.|github\.actor|run: /);
    assert.match(r, /task: master-health-report/);
    assert.match(r, /GATE_RESULT: \$\{\{ needs\.gate\.result \}\}/);
    assert.match(r, /always\(\)/);
    assert.deepEqual(secretsIn(job(mh, 'gate')), [], 'the gate reads no secret');
    assert.doesNotMatch(code(mh).replace(/\$\{\{ github\.event\.before \}\}/g, ''), /github\.event\.head_commit|github\.event\.pull_request|commits\[/);
  });
  test('the result of the gate is the outcome of check:full, or of the binding security checks when check:full was skipped (the report names what failed)', () => {
    const res = job(mh, 'gate').split('id: res')[1];
    assert.match(res, /if: \$\{\{ steps\.installed\.outputs\.on == 'true' && !cancelled\(\) \}\}/);
    for (const n of [1, 2, 3, 4]) assert.match(res, new RegExp(`SEC${n}: \\$\\{\\{ steps\\.sec${n}\\.outcome \\}\\}`));
    assert.match(job(mh, 'gate'), /full: \$\{\{ steps\.res\.outputs\.full \}\}/);
  });
  test('the template: push of the default branch + dispatch, paths-ignore of the deploy records, concurrency master-health with cancel-in-progress', () => {
    assert.deepEqual(triggersOf(tpl('master-health.yml')), ['push', 'workflow_dispatch']);
    assert.match(tplCode('master-health.yml'), /branches: \[__DEFAULT_BRANCH__\]\n {4}paths-ignore:\n {6}- '__FINGERPRINTS_DIR__\/\*\*'/);
    assert.match(tplCode('master-health.yml'), /group: master-health\n {2}cancel-in-progress: true/);
  });
  test('the default list of the after-merge workflows names the master-health workflow, whose template can be dispatched; pr-health is not on the list (the captain covers it with workflow_run)', () => { // parity: každý workflow ze seznamu existuje a umí workflow_dispatch (jinak by dispatch skončil 422)
    assert.deepEqual([...DEFAULT_AFTER_MERGE_WORKFLOWS], [mh.replace("-lib", "")]);
    assert.ok(reusableFiles().includes(mh), 'the default name is a workflow of this repository');
    assert.ok(triggersOf(tpl('master-health.yml')).includes('workflow_dispatch'));
  });
  // parity: seznam nespouští to, co kapitán pokrývá jinak: pr-health (workflow_run) a rules-tests (test:rules v check:full)
  test('the list does not dispatch what the captain covers otherwise: pr-health (workflow_run after the captain template)', () => {
    assert.ok(!DEFAULT_AFTER_MERGE_WORKFLOWS.some((w) => /pr-health/.test(w)));
    assert.match(tplCode('pr-health.yml'), /workflow_run:\n {4}workflows: \['Captain - merge of ready PRs'\]\n {4}types: \[completed\]/);
    assert.match(tplCode('captain.yml').split('\n')[0], /^name: Captain - merge of ready PRs$/);
  });
});

describe('port of upstream workflow tests (pr-health: workflow_run)', () => {
  const ph = 'teamwain-lib-pr-health.yml';
  // parity: pr-health.yml: spouštěče (kapitán, push, 2 h, ruční), oprávnění, runner; upstream #2195: contents: write jen kvůli convertPullRequestToDraft osiřelého PR
  test('triggers (the captain, push, manual; the daily rescue is in the nightly run, T107B), permissions (contents: write only for the draft conversion of an orphaned PR, as upstream), the control runner', () => {
    assert.deepEqual(triggersOf(tpl('pr-health.yml')), ['workflow_run', 'push', 'workflow_dispatch']);
    assert.deepEqual(effectivePermissions(wf(ph)).health, { contents: 'write', 'pull-requests': 'write', issues: 'write' });
    assert.match(job(ph, 'health'), /runs-on: \$\{\{ fromJSON\(inputs\.runs-on\) \}\}/);
    assert.doesNotMatch(job(ph, 'health'), /gate-runs-on/);
    assert.match(tplCode('pr-health.yml'), /group: pr-health\n {2}cancel-in-progress: true/);
  });
  test('workflow_run: the script and the config are ALWAYS from the default branch (checkout of the input, persist-credentials: false); no data of the triggering run or of a PR is read, no artifact is downloaded', () => {
    for (const text of [withoutForkGuard(code(ph)), tplCode('pr-health.yml').replace(/workflow_run:\n {4}workflows: .*\n {4}types: \[completed\]/, '').replace(" || github.event.workflow_run.conclusion != 'skipped' }}", ' }}')]) { // T107B: the caller, never the library, skips a captain that did not run at all
      assert.doesNotMatch(text, /github\.event\.workflow_run|github\.event\.pull_request|github\.head_ref|head_branch|head_sha|display_title|pull_requests|download-artifact|actions\/artifact|github\.event\.(issue|comment|review)/);
    }
    const h = job(ph, 'health');
    assert.match(h, /uses: actions\/checkout@[0-9a-f]{40}\n {8}with:\n {10}ref: \$\{\{ inputs\.default-branch \}\}\n {10}persist-credentials: false/);
    assert.deepEqual(usesOf(h).filter((u) => u.startsWith('actions/')).length, 1, 'one checkout, of the default branch');
    assert.doesNotMatch(withoutForkGuard(h), /github\.event\.(?!workflow_run)/);
    assert.match(code(ph), /github\.event_name == 'workflow_run'/);
    assert.match(code(ph), /github\.ref == format\('refs\/heads\/\{0\}', inputs\.default-branch\) \|\| github\.event_name == 'workflow_run'/, 'a manual / push / schedule run only from the default branch');
  });
  test('the only values of the event the job ever sees are the event name and the schedule; the notification secrets go to the one step; the label of ready PRs comes from the data of the default branch (files.prRepair), not from here', () => {
    assert.deepEqual([...new Set([...withoutForkGuard(code(ph)).matchAll(/github\.event\.(\w+)/g)].map((m) => m[1]))], []);
    assert.match(code(ph), /task: pr-health/);
    assert.doesNotMatch(code(ph), /ready-to-ship|needs-rebase/);
  });
});
