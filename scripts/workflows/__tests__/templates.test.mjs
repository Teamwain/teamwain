// T2g1: the caller templates (templates/workflows) fit the reusable workflows, and the composite actions (actions/) keep the same safety rules.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { parse } from 'yaml';
import { loadSchema, parseProjectConfig } from '#core/config/index.mjs';
import {ENV_CHECK_JOB, 
  ACTIONS_DIR, REPO, STANDALONE_TEMPLATES, TEMPLATE_DIR, WF_DIR, actionNames, effectivePermissions, jobsOf, levelOf, read, reusableFiles, runBlocks, stripComments, templateFiles, triggersOf, usesOf,
} from './wf-helpers.mjs';

const tpl = (f) => read(join(TEMPLATE_DIR, f));
/**
 * T28a (#465): a push workflow also holds the job `installed` (the install gate: a repository without `teamwain.config.json` skips the caller job, scripts/../install-gate.test.mjs). The caller job is the one that calls
 * the reusable workflow; the gate job is checked on its own (least privilege + no teamwain action: core/template/__tests__/install-gate.test.mjs).
 */
const callerEntry = (entries) => { const hit = entries.filter(([, b]) => String(b).includes('uses: teamwain/teamwain/.github/workflows/')); assert.equal(hit.length, entries.some(([id]) => id === 'nightly') ? 2 : 1, 'exactly one caller job (the nightly run has two: the hunt is compared in nightly.test.mjs)'); return hit[0]; };
/** reusable workflows called only by other reusable workflows of the captain chain (no template; see templates/workflows/README.md) */
const NESTED = ['teamwain-b-request.yml', 'teamwain-batch.yml', 'teamwain-batch-gate.yml', 'teamwain-captain-after.yml', 'teamwain-ship-one.yml'];
const readme = read(join(TEMPLATE_DIR, 'README.md'));
const documented = new Set([...readme.matchAll(/`(__[A-Z_]+__)`/g)].map((m) => m[1]));
/** `with:` / `secrets:` keys of a caller job (indent 6). */
const keysOf = (block, name) => {
  const lines = block.split('\n');
  const i = lines.findIndex((l) => l === `    ${name}:`);
  if (i < 0) return [];
  const out = [];
  for (const l of lines.slice(i + 1)) { const m = /^ {6}([A-Za-z0-9_-]+):/.exec(l); if (m) out.push(m[1]); else if (!/^ {6}/.test(l) && l.trim() !== '') break; }
  return out;
};
/** inputs (name -> required) and declared secrets of a reusable workflow */
function interfaceOf(text) {
  const code = stripComments(text);
  const section = (name) => { const m = new RegExp(`\\n {4}${name}:\\n((?: {6,}.*\\n|\\n)+)`).exec(code); return m ? m[1] : ''; };
  // an entry is either a block (`name:` + indented keys) or an inline map (`name: { description: ..., required: true }`, the style of the captain chain and the approval workflows)
  const names = (s) => [...s.matchAll(/^ {6}([A-Za-z0-9_-]+):(?:\s*$|\s*\{)/gm)].map((m) => m[1]);
  const inputsText = section('inputs');
  const required = names(inputsText).filter((n) => new RegExp(`^ {6}${n}:\\n(?: {8,}.*\\n)*? {8}required: true`, 'm').test(inputsText) || new RegExp(`^ {6}${n}: \\{.*\\brequired: true\\b.*\\}\\s*$`, 'm').test(inputsText));
  return { inputs: names(inputsText), required, secrets: names(section('secrets')) };
}

const INHERITING = ['teamwain-lib-dispatch-tick.yml']; // explicit list: a new reusable workflow without permissions fails the comparison below
describe('templates <-> reusable workflows', () => {
  test('one template per reusable workflow, and every template calls an existing one', () => {
    const called = templateFiles().map((f) => /uses: teamwain\/teamwain\/\.github\/workflows\/(teamwain-[a-z-]+\.yml)@/.exec(tpl(f))?.[1]);
    assert.deepEqual([...called].sort(), [...reusableFiles().filter((f) => !NESTED.includes(f)), 'teamwain-lib-ack.yml', 'teamwain-lib-ai-stall.yml', 'teamwain-lib-codex-session.yml', 'teamwain-lib-codex-login.yml', 'teamwain-lib-agent-session.yml', 'teamwain-lib-agent-session-google.yml', 'teamwain-lib-deploy-command.yml', 'teamwain-lib-dispatch-tick.yml', 'teamwain-lib-setup-check.yml', 'teamwain-lib-help.yml', 'teamwain-lib-update.yml', 'teamwain-lib-update-automerge.yml', 'teamwain-lib-undo.yml'].sort()); // + T12b undo (rules: undo.test.mjs); + T12c update (rules: update.test.mjs); + T10g2 help (rules: help.test.mjs); + T9h setup-check (rules: setup-check.test.mjs); + T6c dispatch-tick (rules: dispatch-tick.test.mjs); + T5d deploy-command (rules: deploy-command.test.mjs); + T5b agent-session; + T3a: own workflow (OWN_WORKFLOWS), tested in codex-session.test.mjs
  });
  test('placeholders are only the documented ones and the ref is ONE placeholder everywhere; no free text reaches a template', () => {
    for (const f of templateFiles()) {
      const used = [...tpl(f).matchAll(/__[A-Z_]+__/g)].map((m) => m[0]);
      for (const p of used) assert.ok(documented.has(p), `${f}: ${p} is not documented in templates/workflows/README.md`);
      assert.deepEqual([...new Set(usesOf(tpl(f)).filter((u) => u.startsWith('teamwain/teamwain/')).map((u) => u.split('@')[1]))], ['__TEAMWAIN_REF__'], f); // the pinned actions/checkout of the gate job has its own test (actions-pinned)
    }
  });
  test('with: keys are inputs of the reusable workflow, every required input is given, secrets are mapped by declared name, no inherit', () => {
    for (const f of templateFiles()) {
      const reusable = /workflows\/(teamwain-[a-z-]+\.yml)@/.exec(tpl(f))[1];
      const iface = interfaceOf(read(join(WF_DIR, reusable)));
      const [, job] = callerEntry(Object.entries(jobsOf(tpl(f))));
      const given = keysOf(job, 'with');
      for (const k of given) assert.ok(iface.inputs.includes(k), `${f}: unknown input ${k}`);
      for (const k of iface.required) assert.ok(given.includes(k), `${f}: required input ${k} missing`);
      const secrets = keysOf(job, 'secrets');
      for (const k of secrets) assert.ok(iface.secrets.includes(k), `${f}: secret ${k} is not declared by ${reusable}`);
      assert.doesNotMatch(stripComments(tpl(f)), /secrets:\s*inherit/, f);
      // T2g3b: the window, the hotfix, the health watchers, the summaries and the flake hunt pass the three notification secrets by name
      const WITH_SECRETS = ['security-probe.yml', 'captain.yml', 'ship-workflows.yml', 'b-tap.yml', 'review-record.yml', 'window.yml', 'hotfix.yml', 'master-health.yml', 'after-push.yml', 'pr-health.yml', 'night-summary.yml', 'teamwain-nightly.yml', 'day-summary.yml', 'flake-hunt.yml', 'deploy-functions.yml', 'deploy-command.yml', 'deploy-hosting.yml', 'deploy-new-fn.yml', 'newfn-request.yml', 'newfn-tap.yml', 'mobile-release-request.yml', 'mobile-release-tap.yml', 'mobile-release-reply-tap.yml', 'mobile-release-trial-tap.yml', 'deploy-rules.yml', 'deploy-admin-fn.yml', 'dispatch-tick.yml', 'update.yml', 'undo.yml', 'office.yml'];
      assert.equal(secrets.length > 0, iface.secrets.length > 0 && WITH_SECRETS.includes(f), `${f}: secrets only for the probe, the captain, the approval and the health / summary workflows`);
      if (f !== 'security-probe.yml' && WITH_SECRETS.includes(f)) assert.deepEqual(secrets.sort(), [...iface.secrets].sort(), `${f}: the template maps EVERY declared secret by name (no inherit across repositories)`);
    }
  });
  test('the caller grants at least what every job of the reusable workflow asks for (otherwise GitHub refuses the call), and nothing above it', () => {
    for (const f of templateFiles()) {
      const reusable = /workflows\/(teamwain-[a-z-]+\.yml)@/.exec(tpl(f))[1];
      // T71e2: the ONE reusable workflow without a `permissions` block: its job inherits the caller grant (never more than the caller gives), so a caller from before the change keeps working; every other one is still compared
      if (INHERITING.includes(reusable)) { assert.doesNotMatch(stripComments(read(join(WF_DIR, reusable))), /^\s*permissions:/m, reusable); continue; }
      const needed = effectivePermissions(read(join(WF_DIR, reusable)));
      const job = effectivePermissions(tpl(f))[callerEntry(Object.entries(jobsOf(tpl(f))))[0]];
      const union = {};
      // T94q: `environment-check` without a block reads the approval environment with the `actions: read` of the caller (why it asks for nothing itself: at the job)
      if (needed[ENV_CHECK_JOB] && !Object.keys(needed[ENV_CHECK_JOB]).length) needed[ENV_CHECK_JOB] = { actions: 'read' };
      for (const perms of Object.values(needed)) for (const [k, v] of Object.entries(perms)) if (levelOf(v) > levelOf(union[k] ?? 'none')) union[k] = v;
      for (const [k, v] of Object.entries(union)) assert.ok(levelOf(job[k] ?? 'none') >= levelOf(v), `${f}: ${k}: ${v} not granted`);
      for (const [k, v] of Object.entries(job)) assert.ok(levelOf(v) <= levelOf(union[k] ?? 'none'), `${f}: grants ${k}: ${v} that the reusable workflow never uses`);
    }
  });
  test('triggers: PR tests / fingerprints on pull_request (never _target), manual CI only by dispatch, probe by workflow_run + dispatch, labels by closed PR + schedule + dispatch, approval path (T2g2b)', () => {
    const want = {
      'ship-workflows.yml': ['workflow_dispatch'], 'b-tap.yml': ['workflow_dispatch'], 'brake-train.yml': ['workflow_dispatch'], 'review-record.yml': ['pull_request_target'], 'unblock-on-push.yml': ['pull_request_target'],
      'pr-tests.yml': ['pull_request', 'workflow_dispatch'], 'ci-manual.yml': ['workflow_dispatch'], 'fingerprints-check.yml': ['pull_request'],
      // T2g3b: no pull_request* trigger; pr-health is the only workflow_run besides the probe (it reads no data of the triggering run, health.test.mjs)
      'window.yml': ['schedule', 'workflow_dispatch'], 'hotfix.yml': ['workflow_dispatch'], 'master-health.yml': ['push', 'workflow_dispatch'], 'pr-health.yml': ['workflow_run', 'push', 'workflow_dispatch'],
      // T2g4b1: the deploy workflow is started by dispatch only (the window and the hotfix dispatch it, a hand run is the same event)
      'deploy-functions.yml': ['workflow_dispatch'], 'deploy-hosting.yml': ['workflow_dispatch'], 'deploy-hosting-rollback.yml': ['workflow_dispatch'],
      // T2g4b3w: the new-function deploy, its request (by hand; the captain does not call it yet) and the tap (the webhook dispatches it)
      'deploy-new-fn.yml': ['workflow_dispatch'], 'newfn-request.yml': ['workflow_dispatch'], 'newfn-tap.yml': ['workflow_dispatch'],
      // T95c2: a version of the mobile app is built only after a person asked and approved, never on a push or a schedule
      'mobile-release-request.yml': ['workflow_dispatch'], 'mobile-release-tap.yml': ['workflow_dispatch'],
      // T95c4: the same by an answer in an issue; the job that reads a comment has no key and no right to write (mobile-release-reply.test.mjs)
      'mobile-release-reply-tap.yml': ['workflow_dispatch', 'issue_comment'],
      // T95d1: the trial on a phone: after a run that answered a release, by an answer (mobile-release-trial.test.mjs)
      'mobile-release-trial-tap.yml': ['workflow_run', 'issue_comment'],
      // T2g4b4: the rules deploy by dispatch only; the rules tests on pull_request (never _target) and push of the default branch on the rules paths
      'deploy-manual-gate.yml': ['workflow_dispatch'], 'deploy-prod-read.yml': ['workflow_dispatch'], 'deploy-admin-fn.yml': ['workflow_dispatch'],
      'deploy-rules.yml': ['workflow_dispatch'], 'rules-tests.yml': ['pull_request', 'push', 'workflow_dispatch'],
      'teamwain-nightly.yml': ['schedule', 'workflow_dispatch'], 'night-summary.yml': ['workflow_dispatch'], 'day-summary.yml': ['schedule', 'workflow_dispatch'], 'flake-hunt.yml': ['schedule', 'workflow_dispatch'],
      'codex-session.yml': ['workflow_dispatch'], 'codex-login.yml': ['workflow_dispatch'], 'agent-session.yml': ['workflow_dispatch'], 'agent-session-google.yml': ['workflow_dispatch'], 'deploy-command.yml': ['workflow_dispatch'], 'security-probe.yml': ['workflow_run', 'workflow_dispatch'], 'prompt-label-sync.yml': ['pull_request', 'workflow_dispatch'], 'captain.yml': ['schedule', 'workflow_dispatch'],
      // T4e: the canary and the branch cleanup (schedule + manual dry run)
      'canary.yml': ['schedule', 'workflow_dispatch'], 'branches-cleanup.yml': ['schedule', 'workflow_dispatch'],
      // T6c: the scheduled Dispatcher tick (schedule + manual confirmation of a lost state)
      'dispatch-tick.yml': ['schedule', 'workflow_dispatch'],
      // T9h: the self-ticking setup checklist (repository labels, manual; T281: after a push a step of the one small job)
      'setup-check.yml': ['push', 'label', 'workflow_dispatch'], 'after-push.yml': ['push'],
      // T10g2: help comment under a help issue + the single failure issue after a finished factory run
      'help.yml': ['issues', 'workflow_run'],
      // T12c: the weekly check for a newer teamwain (schedule + manual)
      'update.yml': ['schedule', 'workflow_dispatch'],
      'update-automerge.yml': ['pull_request'], // T74e: only for a Dependabot pull request (the job condition)
      'teamwain-inspect.yml': ['pull_request'], // T94e1: one file added by a person, before the takeover (takeover-inspect.test.mjs)
      'takeover-compare.yml': ['pull_request'], // T94g2: only a closed pull request, reads only (takeover-compare.test.mjs)
      'office.yml': ['workflow_dispatch', 'issues', 'issue_comment'], // T132: the job that reads a comment has no key and no right to write (office.test.mjs)
      'approve.yml': ['issue_comment'], // T86b3: only an approval from the overview goes on (approve-pr.test.mjs)
      // T38: the weekly dead-code scan (schedule + manual)
      'dead-code.yml': ['schedule', 'workflow_dispatch'],
      // T50d: the instant acknowledgement of the hourly chat task (only with `ai.mode: chat-task`)
      'ack.yml': ['issues', 'issue_comment'],
      // T53: the watcher "Claude did not start" (same gate; hourly schedule + manual run)
      'ai-stall.yml': ['schedule', 'workflow_dispatch'],
      // T12b: "undo the last change" (manual run only)
      'undo.yml': ['workflow_dispatch'],
    };
    assert.deepEqual(Object.keys(want).sort(), templateFiles());
    for (const [f, trig] of Object.entries(want)) {
      assert.deepEqual(triggersOf(tpl(f)), trig, f);
      if (!trig.includes('pull_request_target')) assert.doesNotMatch(tpl(f), /pull_request_target/, f);
    }
  });
  test('pr-tests template: older PR runs are cancelled, dispatch has its own group and is never cancelled, drafts are not skipped (T69m, #629)', () => {
    const doc = parse(tpl('pr-tests.yml'));
    assert.match(doc.concurrency.group, /pull_request\.number/);
    assert.match(doc.concurrency.group, /github\.ref/);
    assert.match(doc.concurrency['cancel-in-progress'], /github\.event_name == 'pull_request'/);
    assert.doesNotMatch(stripComments(tpl('pr-tests.yml')), /draft/);
    assert.equal(doc.jobs['pr-tests'].if, undefined);
  });
  // parity: security-probe.yml: workflow_run ponechán, job-level if: vylučuje bota; workflow_dispatch jen z masteru; runner a ostatní beze změny
  test('the probe template keeps the upstream conditions (default branch only, human-triggered deploys, dispatch from the default branch)', () => {
    const t = stripComments(tpl('security-probe.yml'));
    assert.match(t, /github\.event_name == 'workflow_dispatch' && github\.ref == 'refs\/heads\/__DEFAULT_BRANCH__'/);
    assert.match(t, /workflow_run\.conclusion == 'success'/);
    assert.match(t, /workflow_run\.head_branch == '__DEFAULT_BRANCH__'/);
    assert.match(t, /workflow_run\.event == 'workflow_dispatch'/);
    assert.match(t, /triggering_actor\.login != 'github-actions\[bot\]'/);
  });
  test('rendering with real config values leaves no placeholder behind and quotes stay balanced (runners as JSON in single quotes)', () => {
    const cfg = parseProjectConfig({ schemaVersion: 1, project: { repo: 'acme/demo', defaultBranch: 'main' }, runners: { control: ['self-hosted', 'ctl'], gate: 'ubuntu-24.04' } }, loadSchema());
    const values = {
      __TEAMWAIN_REF__: 'v0', __REPO__: cfg.project.repo, __DEFAULT_BRANCH__: cfg.project.defaultBranch, __RUNS_ON_GATE__: JSON.stringify(cfg.runners.gate), __RUNS_ON_CONTROL__: JSON.stringify(cfg.runners.control), __RUNS_ON_DEPLOY__: JSON.stringify(cfg.runners.deploy), __RUNS_ON_LIGHT__: JSON.stringify(cfg.runners.light), __RUNS_ON_HOSTED__: JSON.stringify(cfg.runners.hosted), __RUNS_ON_MACOS__: 'macos-15',
      __GCP_PROJECT_ID__: 'demo-project-1', __WIF_PROVIDER__: 'projects/1/locations/global/workloadIdentityPools/p/providers/g', __DEPLOYER_SA__: 'deployer@demo-project-1.iam.gserviceaccount.com', __DOTENV_LINE__: 'CONFIG_SOURCE=repo', __LIVE_ENV_DEFAULTS__: 'deploy/live-env.json',
      __INSPECT_ISSUE__: '12', __LANGUAGE__: 'en', __TIMEZONE__: cfg.project.timezone, __INSTALL_COMMAND__: 'npm ci', __BUILD_COMMAND__: 'npm run build', __DEPLOY_WORKFLOW_NAMES__: "'Deploy a', 'Deploy b'", __SECRETS_ENVIRONMENT__: 'secrets-env',
      __NOTIFY_BOT_TOKEN_SECRET__: 'BOT', __NOTIFY_CHAT_ID_SECRET__: 'CHAT', __EVENT_HMAC_SECRET__: 'HMAC', __SWEEP_LIVE_VARIABLE__: 'SWEEP_LIVE', __FINGERPRINTS_DIR__: 'deploy/fingerprints',
      __WORKFLOWS_ENVIRONMENT__: 'wf-env', __WINDOW_WORKFLOW__: 'teamwain-lib-window.yml', __SHIP_WORKFLOWS__: 'teamwain-lib-ship-workflows.yml', __CAPTAIN_WORKFLOW__: 'teamwain-lib-captain.yml', __PREPARE_COMMAND__: '', __GATE_NODE__: '',
      __APPROVAL_HMAC_SECRET__: 'APPROVAL', __WORKFLOWS_TOKEN_SECRET__: 'WFTOKEN', __DOCS_VERIFY_TOKEN_SECRET__: 'DOCSTOKEN',
      __HOSTING_INSTALL_COMMAND__: 'npm ci', __HOSTING_BUILD_COMMAND__: '', __SMOKE_SITE__: 'web', __HOSTING_APPROVAL_ENVIRONMENT__: 'hosting-approval',
      __NEWFN_APPROVAL_ENVIRONMENT__: 'newfn-approval', __ADMIN_DEPLOYER_SA__: 'admin@demo-project-1.iam.gserviceaccount.com', __READER_SA__: 'reader@demo-project-1.iam.gserviceaccount.com',
      __ACT_AS_ROLE__: 'roles/iam.serviceAccountUser', __BUILD_MIGRATED_FILE__: 'deploy/build-migrated.json', __NEWFN_WORKFLOW__: 'deploy-new-fn.yml', __ADMIN_FN_WORKFLOW__: 'deploy-admin-fn.yml', __HOSTING_WORKFLOW__: 'deploy-hosting.yml',
      __RULES_APPROVAL_ENVIRONMENT__: 'rules-approval', __RULES_DEPLOYER_SA__: 'rules@demo-project-1.iam.gserviceaccount.com', __RULES_TEST_COMMAND__: 'npm run test:rules', __RULES_FILE__: 'firestore.rules', __STORAGE_RULES_FILE__: 'storage.rules', __RULES_TEST_DIR__: 'test/rules',
      __RUNS_ON_CODEX__: JSON.stringify(['self-hosted', 'Linux']), __CODEX_AUTH__: 'chatgpt', __CODEX_HOME__: '/var/lib/codex/home', __CODEX_ENVIRONMENT__: 'codex-session',
      __RUNS_ON_AGENT__: JSON.stringify(['self-hosted', 'Linux']), __AGENT__: 'aider', __AGENT_VERSION__: '0.86.2', __AGENT_AUTH__: 'home', __AGENT_HOME__: '/var/lib/agent/home', __AGENT_KEY_ENV__: 'ANTHROPIC_API_KEY', __AGENT_ENVIRONMENT__: 'agent-session',
      __GOOGLE_PROJECT__: 'demo-project-1', __GOOGLE_LOCATION__: 'eu', __GOOGLE_PROVIDER__: 'projects/1/locations/global/workloadIdentityPools/pool/providers/prov', __GOOGLE_SERVICE_ACCOUNT__: '',
      __DEPLOY_COMMAND_ENVIRONMENT__: 'deploy-command', __DEPLOY_COMMAND_TOKEN_SECRET__: 'DEPLOY_TOKEN', __ADMIN_FN_APPROVAL_ENVIRONMENT__: 'admin-deploy', __MANUAL_GATE_APPROVAL_ENVIRONMENT__: 'manual-gate', __PROBE_WORKFLOW__: 'deploy-functions.yml',
      __BRANCHES_CRON__: '40 2 * * *', __CRON_TIMEZONE__: 'Europe/Prague', __TRAIN_TIMEZONE__: 'Europe/Prague', __QUEUE_TIMEZONE__: 'Europe/Prague', __APP_SCHEDULE_CRON__: '23 6 * * *', __APP_SCHEDULE_REPORT_ISSUE__: '12', __DISPATCH_CRON__: '*/15 * * * *', __STALL_CRON__: '41 5,7,9 * * *', __DISPATCH_ENVIRONMENT__: 'teamwain-dispatch', __READY_LABEL__: 'ready-to-ship', __BLOCKED_LABEL__: 'ship-blocked', __BRAKE_LABEL__: 'platform-brake', __STATE_READY__: 'prompt:ready', __STATE_RUNNING__: 'prompt:running', __STATE_REVIEW__: 'prompt:review',
    };
    assert.deepEqual([...documented].sort(), Object.keys(values).sort(), 'the README table and the test values list the same placeholders');
    for (const f of templateFiles()) {
      const out = tpl(f).replace(/__[A-Z_]+__/g, (p) => values[p]);
      assert.doesNotMatch(out, /__[A-Z_]+__/, f);
      for (const line of out.split('\n').filter((l) => !/^\s*#/.test(l))) assert.equal((line.replace(/''/g, '').match(/'/g) ?? []).length % 2, 0, `${f}: unbalanced quotes: ${line}`);
    }
  });
});

describe('composite actions', () => {
  const act = (n) => read(join(ACTIONS_DIR, n, 'action.yml'));
  test('actions are exactly deploy-record, deploy-steps, gate-run, repomap, setup, setup-ci, run-task and trusted-classify; all composite', () => {
    assert.deepEqual(actionNames(), ['deploy-record', 'deploy-steps', 'gate-run', 'repomap', 'run-task', 'setup', 'setup-ci', 'trusted-classify']);
    for (const n of actionNames()) assert.match(act(n), /^runs:\n {2}using: composite$/m, n);
  });
  test('third-party actions pinned to a full SHA; every run step names bash; no expression inside a script (inputs via env)', () => {
    for (const n of actionNames()) {
      for (const u of usesOf(act(n))) assert.match(u, /@[0-9a-f]{40}$/, `${n}: ${u}`);
      const code = stripComments(act(n));
      assert.equal((code.match(/^\s+run:/gm) ?? []).length, (code.match(/^\s+shell: (bash|\/usr\/bin\/env -u BASH_ENV .* bash --noprofile --norc -eo pipefail \{0\})$/gm) ?? []).length, `${n}: every run has a shell (bash, or the environment-cleaned bash of gate-run)`);
      for (const body of runBlocks(act(n))) assert.doesNotMatch(body, /\$\{\{/, `${n}: ${body.split('\n')[0]}`);
      assert.doesNotMatch(code, /secrets\./, `${n}: an action never reads a secret itself`);
    }
  });
  test('scripts are reached through github.action_path (the pinned ref), never through the PR checkout', () => {
    for (const n of ['run-task', 'trusted-classify', 'gate-run', 'deploy-steps', 'deploy-record']) {
      assert.match(act(n), /ACTION_ROOT: \$\{\{ github\.action_path \}\}/, n);
      for (const body of runBlocks(act(n))) assert.doesNotMatch(body, /WORKSPACE|workspace/, `${n}: scripts never come from the PR checkout`);
    }
  });
  test('trusted-classify: the default branch is validated, the area outputs fall back to the full suite on any failure', () => {
    const a = act('trusted-classify');
    assert.match(a, /case "\$BASE_BRANCH" in ''\|-\*\|\*\[!A-Za-z0-9_\.\/-\]\*\|\*\.\.\*\)/);
    assert.match(a, /\{ echo "kind=code"; echo "areas="; echo "all=true"; \} >> "\$GITHUB_OUTPUT"/);
    assert.match(a, /TEAMWAIN_PROJECT_ROOT="\$TRUSTED"/);
  });
  test('run-task passes the exit code through unless allow-failure is the exact string true', () => {
    const a = act('run-task');
    assert.match(a, /if \[ "\$ALLOW_FAILURE" != "true" \]; then exit "\$code"; fi/);
    assert.ok(a.includes('description: Exit code of the task.') && a.includes('value: ${{ steps.run.outputs.code }}'));
  });
  test('every task named by an action is on the allowlist', async () => {
    const { TASKS } = await import('../run-task.mjs');
    for (const n of actionNames()) for (const m of act(n).matchAll(/run-task\.mjs" (?:"\$TASK"|([a-z-]+))/g)) if (m[1]) assert.ok(Object.hasOwn(TASKS, m[1]), `${n}: ${m[1]}`);
    assert.ok(REPO);
  });
});

// T14g5 (#410): the Pages build of the profile web-auth gets the PUBLIC Supabase values from repository variables (never secrets); the rendering is the same for every profile.
describe('T14g5: deploy-pages.yml passes the Supabase variables to the build', () => {
  const text = tpl('deploy-pages.yml');
  const build = parse(text).jobs.build.steps.find((s) => s.name === 'Build');
  const ON = "(vars.TEAMWAIN_PROFILE == '' || vars.TEAMWAIN_PROFILE == 'web-auth')";

  test('only the Build step has the two VITE_ values, from `vars` and only for an empty profile variable or web-auth (web-pwa and the others get empty strings)', () => {
    assert.deepEqual(build.env, {
      VITE_SUPABASE_URL: `\${{ ${ON} && vars.SUPABASE_URL || '' }}`,
      VITE_SUPABASE_PUBLISHABLE_KEY: `\${{ ${ON} && vars.SUPABASE_PUBLISHABLE_KEY || '' }}`,
    });
    assert.equal(build.run, '__BUILD_COMMAND__');
    // no job-level or workflow-level env, no other step carries the values
    const wf = parse(text);
    assert.equal(wf.env, undefined);
    for (const job of Object.values(wf.jobs)) {
      assert.equal(job.env, undefined);
      for (const s of job.steps ?? []) if (s.name !== 'Build') assert.equal(s.env?.VITE_SUPABASE_URL, undefined);
    }
  });

  test('no secret and no secret-looking key in the workflow (publishable values are variables)', () => {
    // T281: the three notification secrets go only to the reusable job `after`, never to the build
    const { build, deploy } = parse(text).jobs;
    assert.doesNotMatch(JSON.stringify([build, deploy]), /secrets\./);
    assert.doesNotMatch(stripComments(text), /sb_secret_|service_role|sbp_/);
  });

  test('the expression decides at run time: the rendering never depends on the profile', () => {
    assert.match(text, /__BUILD_COMMAND__/);
    assert.doesNotMatch(stripComments(text), /web-pwa|expo|flutter/);
  });
});

// T23d: the repo map workflow (standalone caller + composite action `repomap`)
describe('T23d: repomap.yml (the generated repo map)', () => {
  const text = tpl('repomap.yml');
  const code = stripComments(text);
  const act = read(join(ACTIONS_DIR, 'repomap', 'action.yml'));
  test('standalone: no reusable workflow behind it, so the one-template-per-reusable rule does not apply', () => {
    assert.ok(STANDALONE_TEMPLATES.includes('repomap.yml'));
    assert.ok(!templateFiles().includes('repomap.yml'));
  });
  test('runs after a push to the default branch (the map file itself is ignored) and by hand; never on a pull request', () => {
    assert.deepEqual(triggersOf(text), ['push', 'workflow_dispatch']);
    assert.match(code, /branches: \['__DEFAULT_BRANCH__'\]/);
    assert.match(code, /paths-ignore:\n\s+- '\.teamwain\/map\.md'/);
    assert.doesNotMatch(code, /pull_request/);
  });
  test('least privilege: nothing at the top, contents: write in the one job, no secret, no environment', () => {
    assert.match(code, /^permissions: \{\}$/m);
    const [[, job]] = Object.entries(effectivePermissions(text));
    assert.deepEqual(job, { contents: 'write' });
    assert.doesNotMatch(code, /secrets\.|environment:/);
  });
  test('the fork guard is on the job and every action is pinned (checkout by full SHA, teamwain by the one placeholder)', () => {
    assert.match(code, /if: \$\{\{ github\.event\.repository\.full_name == github\.repository && github\.event\.repository\.fork == false \}\}/);
    for (const u of usesOf(text)) assert.match(u, /@([0-9a-f]{40}|__TEAMWAIN_REF__)$/, u);
    assert.ok(usesOf(text).includes('teamwain/teamwain/actions/repomap@__TEAMWAIN_REF__'));
  });
  test('no expression of the event inside a script, and only the map file is ever added to the commit', () => {
    for (const body of runBlocks(text)) assert.doesNotMatch(body, /\$\{\{/);
    assert.match(code, /git add -- \.teamwain\/map\.md/);
    assert.doesNotMatch(code, /git add (-A|\.|--all)/);
  });
  test('the action runs `teamwain repomap` on the workspace, then the writer of its own branch (T88d); no secret, no push in the shell, third-party action pinned', () => {
    assert.match(act, /bin\/teamwain\.mjs" repomap --dir "\$GITHUB_WORKSPACE"\n[\s\S]*core\/repomap\/publish\.mjs" "\$GITHUB_WORKSPACE"/);
    assert.doesNotMatch(stripComments(act), /secrets\.|curl|wget|git push/);
  });
  test('the rendered workflow passes actionlint (when it is installed; CI installs it)', (t) => {
    try { execFileSync('actionlint', ['-version'], { stdio: 'ignore' }); } catch { return t.skip('actionlint is not installed'); }
    const dir = mkdtempSync(join(tmpdir(), 'repomap-wf-'));
    try {
      mkdirSync(join(dir, '.github', 'workflows'), { recursive: true });
      const out = text.replace('__TEAMWAIN_REF__', 'v0').replace('__DEFAULT_BRANCH__', 'main').replace('__RUNS_ON_HOSTED__', '"ubuntu-24.04"');
      assert.doesNotMatch(out, /__[A-Z_]+__/);
      writeFileSync(join(dir, '.github', 'workflows', 'repomap.yml'), out);
      execFileSync('actionlint', ['-shellcheck=', join(dir, '.github', 'workflows', 'repomap.yml')], { stdio: 'pipe' });
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
