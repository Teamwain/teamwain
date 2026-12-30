// T2g3b (split from health.test.mjs, max 350 lines per file): the upstream workflow tests of the night / day summary and of the flake hunt, re-pointed to the reusable workflows (`// parity:`).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { GATE_CONTEXT } from '#core/gate/gate-status.mjs';
import { DEFAULT_AFTER_MERGE_WORKFLOWS } from '#core/train/names.mjs';
import { TASKS, ARG_RE } from '../run-task.mjs';
import { HEALTH_PORTS, TEMPLATE_DIR, UPSTREAM_WF, WF_DIR, effectivePermissions, jobName, jobsOf, read, reusableFiles, runBlocks, stripComments, topPermissions, triggersOf, usesOf , readUp } from './wf-helpers.mjs';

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
  'teamwain-lib-master-health.yml': { decide: [], gate: [], report: NOTIFY },
  'teamwain-lib-pr-health.yml': { health: NOTIFY },
  'teamwain-lib-night-summary.yml': { summary: NOTIFY },
  'teamwain-lib-day-summary.yml': { summary: NOTIFY },
  'teamwain-lib-flake-hunt.yml': { hunt: [], report: NOTIFY }, // AUDIT-FLAKE-1 (#2020): the hunt has no secret, the report has the notification ones
};


describe('port of upstream workflow tests (night-summary, day-summary, flake hunt)', () => {
  // parity: workflow night-summary.yml: dva crony, minimální oprávnění, bez nového secretu, skript z masteru bez instalace závislostí
  test('night-summary: its time is in the nightly run (T107B), minimal permissions, no new secret, the script of the pinned ref without an install of the dependencies', () => {
    assert.deepEqual(triggersOf(tpl('night-summary.yml')), ['workflow_dispatch']);
    assert.match(tplCode('teamwain-nightly.yml'), /cron: '45 6 \* \* \*'\n {6}timezone: '__QUEUE_TIMEZONE__'/);
    assert.deepEqual(effectivePermissions(wf('teamwain-lib-night-summary.yml')).summary, { contents: 'read', issues: 'write', 'pull-requests': 'read', actions: 'read' });
    assert.deepEqual(secretsIn(wf('teamwain-lib-night-summary.yml')), NOTIFY);
    assert.doesNotMatch(code('teamwain-lib-night-summary.yml'), /npm |install/);
    assert.match(code('teamwain-lib-night-summary.yml'), /task: night-summary/);
  });
  test('day-summary: one cron in the zone of the train, only while the train is on, read-only permissions, no install, one concurrency group in the template, a dry run is the default of a manual run', () => {
    assert.match(tplCode('day-summary.yml'), /schedule:\n {4}- cron: '30 21 \* \* \*'\n {6}timezone: '__TRAIN_TIMEZONE__'\n {2}workflow_dispatch:/);
    assert.match(tplCode('day-summary.yml'), /if: \$\{\{ github\.event_name != 'schedule' \|\| vars\.RELEASE_TRAIN_ENABLED == 'true' \}\}/);
    assert.deepEqual(effectivePermissions(wf('teamwain-lib-day-summary.yml')).summary, { contents: 'read', issues: 'read', actions: 'read', 'pull-requests': 'read' });
    assert.doesNotMatch(code('teamwain-lib-day-summary.yml'), /npm |install|: write/);
    assert.match(tplCode('day-summary.yml'), /group: day-summary\n {2}cancel-in-progress: false/);
    assert.match(tplCode('day-summary.yml'), /dry_run:\n {8}description: [^\n]*\n {8}type: boolean\n {8}default: true/);
  });
  test('workflow: cron + manual run, minimal permissions, its own concurrency, the default branch only, no PR triggers (the flake hunt)', () => { // parity: workflow: cron + ruční spuštění, minimální práva, vlastní concurrency, jen master, bez PR spouštěčů
    assert.match(tplCode('flake-hunt.yml'), /cron: '17 3 \* \* \*'\n {6}timezone: '__CRON_TIMEZONE__'/);
    assert.deepEqual(triggersOf(tpl('flake-hunt.yml')), ['schedule', 'workflow_dispatch']);
    assert.doesNotMatch(code('teamwain-lib-flake-hunt.yml') + tplCode('flake-hunt.yml'), /pull_request|push:/);
    assert.deepEqual(effectivePermissions(wf('teamwain-lib-flake-hunt.yml')).hunt, { contents: 'read', 'pull-requests': 'read', actions: 'read' });
    assert.deepEqual(effectivePermissions(wf('teamwain-lib-flake-hunt.yml')).report, { contents: 'read' });
    assert.match(tplCode('flake-hunt.yml'), /group: nightly-flake-hunt\n {2}cancel-in-progress: false/);
    assert.match(job('teamwain-lib-flake-hunt.yml', 'hunt'), /github\.ref == format\('refs\/heads\/\{0\}', inputs\.default-branch\)/);
    assert.match(job('teamwain-lib-flake-hunt.yml', 'hunt'), /runs-on: \$\{\{ fromJSON\(inputs\.gate-runs-on\) \}\}/);
    const h = job('teamwain-lib-flake-hunt.yml', 'hunt');
    assert.ok(h.indexOf('--check-skip') < h.indexOf('Install the dependencies'), 'the skip is before the install and the hunt');
    assert.match(h, /task: flake-hunt\n {10}args: --out\n/);
  });
  test('the flake hunt: the install / hunt steps run only without a skip; the hunt job has no secret and no environment, the report job reads the secrets in its report step only (AUDIT-FLAKE-1)', () => {
    const h = job('teamwain-lib-flake-hunt.yml', 'hunt');
    assert.equal((h.match(/steps\.skip\.outputs\.skip != 'true'/g) ?? []).length, 2);
    assert.equal(h.includes('secrets.'), false);
    assert.doesNotMatch(h, /^ {4}environment:/m);
    const r = job('teamwain-lib-flake-hunt.yml', 'report');
    assert.match(r, /^ {4}needs: hunt$/m);
    assert.match(r, /^ {4}environment: \$\{\{ inputs\.notify-environment \}\}$/m);
    assert.equal(r.split('- name: Report the result of the hunt')[0].includes('secrets.'), false);
    assert.doesNotMatch(r, /npm|install-command|prepare-command/);
  });
  test('the flake hunt workflow guard (upstream huntWorkflowProblems): hunt without environment and secrets, report on a hosted runner with the environment; mutations are caught', () => { // parity: strážce workflowu: hunt bez environmentu a tajemství, report mimo CI_RUNS_ON
    const problems = (text) => {
      const out = [];
      const jobs = jobsOf(text);
      if (!jobs.hunt || !jobs.report) return ['jobs hunt / report missing'];
      if (/^ {4}environment:/m.test(jobs.hunt)) out.push('hunt: environment');
      for (const m of stripComments(jobs.hunt).matchAll(/secrets\.(\w+)/g)) out.push(`hunt: secrets.${m[1]}`);
      const runsOn = /^ {4}runs-on: (.+)$/m.exec(jobs.report)?.[1];
      if (runsOn !== '${{ fromJSON(inputs.runs-on-hosted) }}') out.push(`report: runs-on ${runsOn}`);
      if (!/^ {4}needs: hunt$/m.test(jobs.report)) out.push('report: needs: hunt');
      if (!/^ {4}environment: \$\{\{ inputs\.notify-environment \}\}$/m.test(jobs.report)) out.push('report: environment');
      if (/\bnpm\b/.test(stripComments(jobs.report))) out.push('report: npm');
      return out;
    };
    const text = wf('teamwain-lib-flake-hunt.yml');
    assert.deepEqual(problems(text), []);
    const mutate = (from, to) => { assert.ok(text.includes(from), `mutation: "${from}" missing`); return text.replace(from, to); };
    const cases = [
      [mutate('    timeout-minutes: 150\n', '    environment: ${{ inputs.notify-environment }}\n    timeout-minutes: 150\n'), /hunt: environment/],
      [mutate("          SEMGREP_STRICT: '1'\n", "          SEMGREP_STRICT: '1'\n          TELEGRAM_BOT_TOKEN: ${{ secrets.NOTIFY_BOT_TOKEN }}\n"), /hunt: secrets\.NOTIFY_BOT_TOKEN/],
      [mutate('    runs-on: ${{ fromJSON(inputs.runs-on-hosted) }}\n', '    runs-on: ${{ fromJSON(inputs.gate-runs-on) }}\n'), /report: runs-on/],
      [mutate('    needs: hunt\n', '    needs: []\n'), /report: needs/],
    ];
    for (const [t, re] of cases) assert.ok(problems(t).some((x) => re.test(x)), String(re));
  });
});
