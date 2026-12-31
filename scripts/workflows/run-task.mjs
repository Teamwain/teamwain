#!/usr/bin/env node
// scripts/workflows/run-task.mjs - the single entry of the composite action `actions/run-task`: maps a task NAME to a script of this repo.
// Why an allowlist: the action input is data from a calling workflow; it must never become a path or a shell word. Only names from TASKS
// run, extra arguments must look like `--flag` or `--flag=value` (no spaces, no shell metacharacters), and the script runs WITHOUT a shell.
//   node scripts/workflows/run-task.mjs <task> [--flag[=value] ...]
// The teamwain code always comes from the pinned ref of the action (github.action_path), the project data from TEAMWAIN_PROJECT_ROOT / GITHUB_WORKSPACE.
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const REPO_ROOT = resolve(import.meta.dirname, '..', '..');

/** task -> script relative to the repo root. One source for the actions and the tests. */
export const TASKS = Object.freeze({
  'local-checks': 'core/checks/bin/local-checks.mjs',
  'gate-classify': 'core/gate/bin/gate-classify.mjs',
  'endpoint-probe': 'core/security/bin/endpoint-probe.mjs',
  'endpoint-scan': 'scripts/workflows/scan-gate.mjs',
  'secret-scan': 'core/security/bin/secret-scan.mjs',
  'ai-addon-guard': 'core/security/bin/ai-addon-guard.mjs',
  'deps-audit': 'core/security/bin/deps-audit.mjs',
  'semgrep-run': 'core/security/bin/semgrep-run.mjs',
  'workflow-diff-guard': 'core/security/bin/workflow-diff-guard.mjs',
  'registry-check': 'scripts/workflows/registry-check.mjs',
  'verify-records': 'scripts/workflows/verify-records.mjs',
  'label-sync': 'scripts/workflows/prompt-label-sync.mjs',
  'after-push-left': 'scripts/workflows/after-push-left.mjs', // T281 (#1642): did a push lose its waiting run to this one (deploy-pages.yml)
  'after-push-plan': 'scripts/workflows/after-push-plan.mjs', // T281 (#1642): what the one small job after a push does (teamwain-lib-after-push.yml)
  'repo-sweep': 'scripts/workflows/repo-sweep.mjs',
  'trusted-project': 'scripts/workflows/trusted-project.mjs',
  // T2g2a: captain train (reusable workflows teamwain-captain*.yml, teamwain-ship-one.yml, teamwain-b-request.yml); one entry per CLI the workflows call.
  'assume-ready-guard': 'core/train/bin/assume-ready-guard.mjs',
  'window-guard': 'core/train/bin/window-guard.mjs',
  'captain-plan': 'core/train/bin/captain-plan.mjs',
  'captain-workflows': 'core/train/bin/captain-workflows.mjs',
  'captain-review': 'core/train/bin/captain-review.mjs',
  'captain-prepare': 'core/train/bin/captain-prepare.mjs',
  'captain-finish': 'core/train/bin/captain-finish.mjs',
  'captain-approval': 'core/train/bin/captain-approval.mjs',
  'captain-b-approval': 'core/train/bin/captain-b-approval.mjs',
  'captain-report': 'core/train/bin/captain-report.mjs',
  'after-merge': 'core/train/bin/after-merge.mjs',
  'wf-veto-verify': 'core/train/bin/wf-veto-verify.mjs',
  'gate-stamp': 'core/gate/bin/gate-stamp.mjs',
  // T2g2b: approval workflows (teamwain-lib-ship-workflows.yml, teamwain-lib-b-tap.yml, teamwain-lib-review-record.yml, teamwain-lib-unblock-on-push.yml).
  'review-record': 'core/train/bin/review-record.mjs',
  'tap-captain': 'core/train/bin/tap-captain.mjs',
  'unblock-on-push': 'core/train/bin/unblock-on-push.mjs',
  'ready-on-push': 'core/train/bin/ready-on-push.mjs',
  // T2g3a: batch gate (teamwain-batch.yml); one entry per CLI the workflow calls (`captain-review` above is shared with ship-one, mode `--batch`).
  'batch-prepare': 'core/train/bin/batch-prepare.mjs',
  'batch-push-wf': 'core/train/bin/batch-push-wf.mjs',
  'batch-decide': 'core/train/bin/batch-decide.mjs',
  'batch-finish': 'core/train/bin/batch-finish.mjs',
  'batch-report': 'core/train/bin/batch-report.mjs',
  // T2g3b: deploy window, hotfix, health watchers, summaries, flake hunt (teamwain-lib-window.yml, teamwain-lib-hotfix.yml, teamwain-lib-master-health.yml, teamwain-lib-pr-health.yml,
  // teamwain-lib-night-summary.yml, teamwain-lib-day-summary.yml, teamwain-lib-flake-hunt.yml); `window-guard`, `local-checks`, `gate-classify`, `deps-audit`, `semgrep-run` are shared with the entries above.
  'window-run': 'core/train/bin/window-run.mjs',
  'hotfix-check': 'core/train/bin/hotfix-check.mjs',
  'hotfix-run': 'core/train/bin/hotfix-run.mjs',
  'master-health-skip': 'core/train/bin/master-health-skip.mjs',
  'master-health-report': 'core/train/bin/master-health-report.mjs',
  'pr-health': 'core/train/bin/pr-health.mjs',
  'night-summary': 'core/train/bin/night-summary.mjs',
  'day-summary': 'core/train/bin/day-summary.mjs',
  'flake-hunt': 'core/train/bin/flake-hunt.mjs',
  'environment-check': 'core/approval/bin/environment-check.mjs', // T94q (#1008): the approval environment of a real deploy has reviewers and accepts only the default branch (teamwain-lib-deploy-*.yml)
  // T2g4b0: the deploy workflow (#103). Train CLIs the deploy / records / rollback jobs call, then one entry per bin of adapters/deploy-firebase/bin (named like the file).
  // NOT listed on purpose (no workflow calls them; they write fingerprints): fingerprint, fingerprint-baseline, rebaseline - guarded by the allowlist test.
  // Not ported on purpose (docs/archiv/T2g4b0-cli-napojeni.md): approval check|consume and frozen-gate / deploy-velky-den -> after the #10 approve adapter.
  'rollback-gate': 'core/train/bin/rollback-gate.mjs',
  'window-plan': 'core/train/bin/window-plan.mjs',
  'after-run': 'core/train/bin/after-run.mjs',
  'records-merge': 'core/train/bin/records-merge.mjs',
  'plan': 'adapters/deploy-firebase/bin/plan.mjs',
  'deploy-auth': 'adapters/deploy-firebase/bin/deploy-auth.mjs',
  'rules-drift': 'adapters/deploy-firebase/bin/rules-drift.mjs',
  'check-functions-env': 'adapters/deploy-firebase/bin/check-functions-env.mjs',
  'check-live-env': 'adapters/deploy-firebase/bin/check-live-env.mjs',
  'check-secrets': 'adapters/deploy-firebase/bin/check-secrets.mjs',
  'prepare-dotenv': 'adapters/deploy-firebase/bin/prepare-dotenv.mjs',
  'filter-debug-log': 'adapters/deploy-firebase/bin/filter-debug-log.mjs',
  'ci-steps': 'adapters/deploy-firebase/bin/ci-steps.mjs',
  'rollback-run': 'adapters/deploy-firebase/bin/rollback-run.mjs',
  'record': 'adapters/deploy-firebase/bin/record.mjs',
  'smoke': 'adapters/deploy-firebase/bin/smoke.mjs',
  // T2g4b1: the optional prepare / check command of the deploy adapter (argv from the config, no shell; scripts/workflows/project-command.mjs).
  'project-command': 'scripts/workflows/project-command.mjs',
  // T2g4b2: the hosting deploy / rollback workflows (#104). `hosting-config` writes the config of the selected targets, `hosting-rollback` plans / applies the rollback; `web-smoke` and `hosting-notify` are the train CLIs of the two follow-up jobs.
  'hosting-config': 'adapters/deploy-firebase/bin/hosting-config.mjs',
  'hosting-rollback': 'adapters/deploy-firebase/bin/hosting-rollback.mjs',
  'web-smoke': 'core/train/bin/web-smoke.mjs',
  'hosting-notify': 'core/train/bin/hosting-notify.mjs',
  // T2g4b3: new functions (the workflows are #123). Train CLIs (request / tap / one-run deploy) and the deploy adapter bins (the one-function deploy, scheduler check, IAM preflight, admin notice).
  'newfn-request': 'core/train/bin/newfn-request.mjs',
  'newfn-run': 'core/train/bin/newfn-run.mjs',
  // T95c2 (#924): the release of a mobile version (teamwain-lib-mobile-release-request.yml / -tap.yml / -reply-tap.yml): `--request`, `--tap` or `--check` + `--answer`, `--tag`, `--watch`.
  'mobile-release': 'core/train/bin/mobile-release.mjs',
  // T95d1 (#925): the trial of a built version on a phone (teamwain-lib-mobile-release-trial-tap.yml): `--look` + `--open`, `--check` + `--answer`, `--remind`.
  'mobile-trial': 'core/train/bin/mobile-trial.mjs',
  'new-fn-deploy': 'adapters/deploy-firebase/bin/new-fn-deploy.mjs',
  'scheduler-check': 'adapters/deploy-firebase/bin/scheduler-check.mjs',
  'iam-preflight': 'adapters/deploy-firebase/bin/iam-preflight.mjs',
  'admin-notify': 'adapters/deploy-firebase/bin/admin-notify.mjs',
  // T2g4b3w: the new-function workflows (#123). `deploy-precheck` = the preconditions of a real run in the guard job (before the approval) and its notification; a train CLI that existed, only not on the allowlist.
  'deploy-precheck': 'core/train/bin/deploy-precheck.mjs',
  // T2g4b4: the rules workflows (#106). `rules-config` writes the generated deploy config of the rules (only the paths of the rules files), `rules-notify` is the summary through the notify adapter.
  'rules-config': 'adapters/deploy-firebase/bin/rules-config.mjs',
  'rules-notify': 'adapters/deploy-firebase/bin/rules-notify.mjs',
  // T4f: the manual gate, the production read and the admin deploy (#155). `admin-deploy` selects / runs the steps of the wide-rights functions, `probe-dispatch` starts the endpoint probe after a real admin deploy of the automation;
  // `gate-stamp`, `gate-classify`, `plan`, `scheduler-check`, `check-live-env`, `iam-preflight`, `admin-notify`, `deploy-precheck`, `record`, `records-merge`, `smoke` are shared with the entries above.
  'admin-deploy': 'adapters/deploy-firebase/bin/admin-deploy.mjs',
  'probe-dispatch': 'adapters/deploy-firebase/bin/probe-dispatch.mjs',
  // T5d: the deploy adapter `command` (a project's own deploy script, argv without a shell; workflow teamwain-lib-deploy-command.yml).
  'deploy-command': 'adapters/deploy-command/bin/deploy-command.mjs',
  // T10d (#256): the deploy adapter `pages` (the site on GitHub Pages; workflow templates/workflows/deploy-pages.yml): `--which=stage|comment|enable`.
  'deploy-pages': 'adapters/deploy-pages/bin/deploy-pages.mjs',
  // T52a (#586): the PR preview of a PWA (templates/workflows/pr-preview.yml): `--which=gate|stage|publish|bundle|dispatch|comment|remove|sweep` (T52b, #587); only `publish` (pr-preview.yml) and `remove` / `sweep` (pr-preview-cleanup.yml) write contents (the branch `teamwain-previews`).
  'pr-preview': 'adapters/deploy-pages/bin/pr-preview.mjs',
  'app-walk': 'adapters/deploy-pages/bin/app-walk.mjs', // T196 (#1402): the weekly walk through the live app (templates/workflows/app-walk.yml): `--which=walk|save`
  // T4e: the canary producer (teamwain-lib-canary.yml, upstream canary.yml) and the branch cleanup (teamwain-lib-branches-cleanup.yml, upstream branches-cleanup.yml).
  'canary': 'core/dispatch/canary.mjs',
  'branches-cleanup': 'core/ops/branches-cleanup.mjs',
  'nightly-plan': 'core/ops/nightly-plan.mjs', // T107B (#1238): what the one nightly job does tonight (teamwain-lib-nightly.yml)
  // T6c: the scheduled Dispatcher tick without a server (teamwain-lib-dispatch-tick.yml): `prepare` / `tick` / `finish` as the bare argument.
  'dispatch-actions': 'scripts/workflows/dispatch-actions.mjs',
  // T9h (#250): the checklist of the installation ticks itself (teamwain-lib-setup-check.yml); the token of the workflow is enough, the unverifiable items stay ⚠️.
  'setup-check': 'scripts/workflows/setup-check.mjs',
  // T10e (#259): the dashboard (page files + status.json) into the slot folder that deploy-pages publishes as `teamwain/` (templates/workflows/deploy-pages.yml).
  'ui-status': 'scripts/workflows/ui-status.mjs',
  // T10g2 (#264): plain-words help under a help issue and the single "something went wrong" issue (teamwain-lib-help.yml); `--mode=help|explain|settle` (settle = the nightly summary).
  'help': 'scripts/workflows/help.mjs',
  // T50d (#529): the instant "received" comment of the hourly chat task (teamwain-lib-ack.yml), no AI.
  'ack': 'scripts/workflows/ack.mjs',
  // T53 (#548): the watcher "Claude did not start" of the hourly chat task (teamwain-lib-ai-stall.yml), no AI.
  'ai-stall': 'scripts/workflows/ai-stall.mjs',
  // T12c (#267): the weekly check for a newer teamwain (teamwain-lib-update.yml): the issue with the plain-words changelog, or a PR with the optional token.
  'update': 'scripts/workflows/update.mjs',
  'update-prepare': 'scripts/workflows/update-prepare.mjs', // T31a (#645): the full sync as a pull request (token-free steps before `update`)
  'update-render': 'scripts/workflows/update-render.mjs',
  'update-automerge': 'scripts/workflows/update-automerge.mjs', // T74e (#684): native auto-merge of the Dependabot PR that only moves the teamwain pins (teamwain-lib-update-automerge.yml)
  'approve-pr': 'scripts/workflows/approve-pr.mjs', // T86b3 (#976): a change approved in the overview (teamwain-lib-approve.yml): `--check` reads the event only, `--apply` checks everything again, merges and publishes
  'takeover-inspect': 'scripts/workflows/takeover-inspect.mjs', // T94e1 (#1096): the inspection of an app before the takeover, as one comment in an issue (teamwain-lib-takeover-inspect.yml)
  'office': 'core/office/bin/office-actions.mjs', // T132 (#1288): the office of a company from the page of the project (teamwain-lib-office.yml): `--check`, `--gate`, `--run`, `--record`
  'trial-push': 'core/office/trial-push.mjs', // T202 (#1413): the version a second AI has checked goes to the branch of the trials (templates/workflows/trial-place.yml); `--mark` writes under the change what is there
  'takeover-compare': 'scripts/workflows/takeover-compare.mjs', // T94g2 (#922): would Teamwain have decided about the closed PR the same way (teamwain-lib-takeover-compare.yml); reads only
  // T40 (#495): the weekly watch of ending AI models (second step of teamwain-lib-update.yml): one issue the dashboard card "Waiting for you" lists; no network, no paid call.
  'model-eol': 'scripts/workflows/model-eol.mjs',
  // T38 (#493): the weekly dead-code scan (knip; teamwain-lib-dead-code.yml): `--check` / `--scan` (no token) and `--report` (the one issue the dashboard card "Waiting for you" lists); a warning, never blocks.
  'dead-code': 'scripts/workflows/dead-code.mjs',
  // T12b (#266): "undo the last change" (teamwain-lib-undo.yml): a revert pull request of the last merged change (or of a given number), never a push to the default branch.
  'undo': 'scripts/workflows/undo.mjs',
  'session-tests': 'scripts/workflows/session-tests.mjs', // T59-G14 (#1145): starts the tests of the pull request of an AI session (job `tests` of codex-session.yml / agent-session.yml)
  // T14d (#318): the profile gate, the first job of every profile workflow (job pattern: profileGateJob in core/init/workflows.mjs); `--for=<id>[,<id>...]`, outputs `on` and `profile`.
  'profile-gate': 'scripts/workflows/profile-gate.mjs',
  // T14g4 (#383): the plan of a database migration (job `plan` of backend-migrate.yml): destructive SQL + row level security over the migrations folder, no secret; `--dir=<folder>`.
  'backend-plan': 'core/backend/sql-guard.mjs',
});

// `--flag`, `--flag=value` (the value may contain `=`, e.g. `--line=NAME=value` — argv only, no shell; review #109), or a bare value without spaces (a ref, a number); a bare value never starts with `-` (no option smuggling), no shell characters.
export const ARG_RE = /^(--[a-z][a-z0-9-]*(=[A-Za-z0-9_.,:@/+=-]*)?|[A-Za-z0-9_.,:@/+][A-Za-z0-9_.,:@/+-]*)$/;

/** `{ ok, script, args }` or `{ ok:false, reason }`. */
export function resolveTask(task, args = []) {
  if (!Object.hasOwn(TASKS, task ?? '')) return { ok: false, reason: `unknown task ${JSON.stringify(task)} (known: ${Object.keys(TASKS).join(', ')})` };
  const bad = args.find((a) => typeof a !== 'string' || !ARG_RE.test(a) || a.includes('..'));
  if (bad !== undefined) return { ok: false, reason: `argument not allowed: ${JSON.stringify(String(bad).slice(0, 40))}` };
  return { ok: true, script: resolve(REPO_ROOT, TASKS[task]), args };
}

export function main(argv = process.argv.slice(2), { run = (script, args) => spawnSync(process.execPath, [script, ...args], { stdio: 'inherit', env: process.env }).status, err = console.error } = {}) {
  const [task, ...args] = argv;
  const r = resolveTask(task, args);
  if (!r.ok) { err(`run-task: ${r.reason}`); return 2; }
  return run(r.script, r.args) ?? 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main();
