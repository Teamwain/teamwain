# templates/workflows

Thin caller workflows for a project. `teamwain init` (#13) copies them to `.github/workflows/` and replaces the double-underscore placeholders from
`teamwain.config.json` (never from free text). Each file only wires a trigger to a reusable workflow of Teamwain (`.github/workflows/teamwain-*.yml`)
pinned to a tag / SHA (`__TEAMWAIN_REF__`); the logic lives in Teamwain.

| placeholder | source |
|---|---|
| `__TEAMWAIN_REF__` | tag or full SHA of Teamwain (one value for every file; `teamwain sync` moves it) |
| `__REPO__` | `project.repo`; with `workflows.repoRef: github.repository` the expression `${{ github.repository }}` (no repository name in the installed workflows; the reusable workflows rely on their fork guard, docs/workflows.md) |
| `__DEFAULT_BRANCH__` | `project.defaultBranch` |
| `__RUNS_ON_GATE__` / `__RUNS_ON_CONTROL__` / `__RUNS_ON_DEPLOY__` | `runners.gate` / `runners.control` / `runners.deploy` as JSON (`"ubuntu-24.04"` or `["self-hosted","Linux"]`) |
| `__RUNS_ON_LIGHT__` / `__RUNS_ON_HOSTED__` | `runners.light` (default `ubuntu-slim`) / `runners.hosted` (default `ubuntu-24.04`) as JSON: the jobs with an environment secret, PR objects or long waits. **GitHub-hosted labels only** — `teamwain doctor` refuses a self-hosted label (`runners-hosted-only`, hosted-allowlist: `core/runners/hosted-allowlist.mjs`). `runners.control` / `runners.hosted` = `ubuntu-slim`: a caller with a long job is rendered with `ubuntu-24.04` (`core/runners/job-sizes.mjs`) |
| `__RUNS_ON_MACOS__` | `runners.macos` (default `macos-15`, rendered bare, so the default output equals the former literal): the job `ios` (profile ios-swift). A GitHub-hosted macOS label or your own macOS runner (a label list as JSON): the job has no secret and no environment, so a self-hosted runner is allowed here. A private repository pays GitHub minutes on a hosted macOS runner (`teamwain doctor --online` warns) |
| `__INSPECT_ISSUE__` / `__LANGUAGE__` | number of the issue the result goes into / language of the comment (`en`, `cs`, `de`); only in `teamwain-inspect.yml`, which `init` never installs: a person adds it before the takeover (T94e1) |
| `__TIMEZONE__` | `project.timezone` |
| `__TRAIN_TIMEZONE__` / `__QUEUE_TIMEZONE__` / `__CRON_TIMEZONE__` | the time zone GitHub reads the crons in (`timezone` of a `schedule`, T107B): `timezone` of the release-train data (`captain.yml`, `window.yml`, `day-summary.yml`; the first two also pass it on as `schedule-timezone`) / of the queue data (`teamwain-nightly.yml`) / `project.timezone` (`canary.yml`, `flake-hunt.yml`). Missing = `project.timezone`; `UTC` in a project from the template before its first `sync`; for `UTC` the `timezone` line is left out, it is the default (core/init/cron-zone.mjs) |
| `__FINGERPRINTS_DIR__` | `files.fingerprintsDir` (only with the `firebase` deploy adapter) |
| `__INSTALL_COMMAND__` / `__BUILD_COMMAND__` | the project's own commands (no secrets, no lifecycle scripts) |
| `__DEPLOY_WORKFLOW_NAMES__` | quoted names of the deploy workflows the probe follows, e.g. `'Deploy functions', 'Deploy admin'` |
| `__SECRETS_ENVIRONMENT__` | GitHub environment holding the notify secrets (`names.notifyEnvironment`, default `factory-secrets`) |
| `__NOTIFY_BOT_TOKEN_SECRET__`, `__NOTIFY_CHAT_ID_SECRET__`, `__EVENT_HMAC_SECRET__` | names of the project's secrets (passed by name, never `secrets: inherit`) |
| `__GCP_PROJECT_ID__` | `adapterOptions.deploy-firebase.projectId` (`deploy-functions.yml`) |
| `__HOSTING_INSTALL_COMMAND__` / `__HOSTING_BUILD_COMMAND__` | install command run in the directory of EACH hosting target (default `npm ci --ignore-scripts --no-audit --no-fund`) and an optional build command (empty = the build is the `predeploy` of the firebase config; `deploy-hosting.yml`) |
| `__SMOKE_SITE__` | the release-train `hosting[].id` whose `smoke` addresses are checked after a real deploy (`deploy-hosting.yml`, usually `web`) |
| `__HOSTING_APPROVAL_ENVIRONMENT__` | name of the GitHub environment with required reviewers that gates a real hosting rollback (project decision, set the reviewers in the repository settings; empty = a real rollback is refused; `deploy-hosting-rollback.yml`) |
| `__NEWFN_APPROVAL_ENVIRONMENT__` | name of the GitHub environment with required reviewers that gates a REAL new-function deploy (`workflows.newFnApprovalEnvironment`; empty = a real run is refused; `deploy-new-fn.yml`) |
| `__ADMIN_DEPLOYER_SA__` / `__READER_SA__` | e-mails of the ADMIN deployer service account (a real new-function deploy; its WIF binding must name only the file `deploy-new-fn.yml`) and of the read-only account of a dry run (`workflows.adminDeployerSa` / `readerSa`; public identifiers; `deploy-new-fn.yml`) |
| `__ACT_AS_ROLE__` | role printed in the fix commands of the IAM preflight (`workflows.actAsRole`, default `roles/iam.serviceAccountUser`; the preflight only prints them) |
| `__BUILD_MIGRATED_FILE__` | path of the build-account list data file (`files.buildMigrated`; `deploy-new-fn.yml`) |
| `__RULES_APPROVAL_ENVIRONMENT__` | name of the GitHub environment with required reviewers that gates a REAL rules deploy (`workflows.rulesApprovalEnvironment`; empty = a real run is refused; `deploy-rules.yml`) |
| `__RULES_DEPLOYER_SA__` | e-mail of the RULES DEPLOYER service account (`workflows.rulesDeployerSa`; public identifier; its WIF binding must name only the file `deploy-rules.yml`) |
| `__RULES_TEST_COMMAND__` | command of the rules tests in the emulator (`commands.rulesTest`, e.g. `npm run test:rules`; `deploy-rules.yml`, `rules-tests.yml`) |
| `__RULES_FILE__` / `__STORAGE_RULES_FILE__` | paths of the Firestore rules and the Storage rules (`adapterOptions.deploy-firebase.rulesFiles` merged with the defaults `firestore.rules` / `storage.rules`; path filters of `rules-tests.yml`) |
| `__RULES_TEST_DIR__` | directory of the rules tests (`files.rulesTestDir`; path filter `<dir>/**` of `rules-tests.yml`) |
| `__NEWFN_WORKFLOW__` | `names.newFnWorkflow` of the release-train data: the file name of the caller `deploy-new-fn.yml` (the guard of `new-fn-deploy --run` checks it) |
| `__ADMIN_FN_WORKFLOW__` / `__HOSTING_WORKFLOW__` | `names.deployAdminFnWorkflow` / `names.deployHostingWorkflow` of the release-train data: the installed file names of `deploy-admin-fn.yml` (the guard of `admin-deploy --run` checks it) and `deploy-hosting.yml` (a rollback is refused while it runs) |
| `__ADMIN_FN_APPROVAL_ENVIRONMENT__` | name of the GitHub environment with required reviewers that gates a REAL admin function deploy (`workflows.adminFnApprovalEnvironment`; empty = a real run is refused; `deploy-admin-fn.yml`) |
| `__MANUAL_GATE_APPROVAL_ENVIRONMENT__` | name of the GitHub environment with required reviewers that gates the manual gate (`workflows.manualGateApprovalEnvironment`; empty = refused; `deploy-manual-gate.yml`) |
| `__PROBE_WORKFLOW__` | file name of the workflow the probe dispatches after a bot-triggered admin deploy (`names.probeWorkflow`; empty = none) |
| `__RUNS_ON_CODEX__` / `__CODEX_AUTH__` / `__CODEX_HOME__` / `__CODEX_ENVIRONMENT__` | `adapterOptions.sessions-codex.runsOn` (JSON; default `["self-hosted","Linux"]` for `chatgpt`, `ubuntu-24.04` for `api-key`) / `auth` / `codexHome` / `codexEnvironment` (only with `adapters.sessions: codex`; `codex-session.yml`, `codex-login.yml`; hosted ChatGPT login: `runsOn` hosted and an empty `codexHome`) |
| `__RUNS_ON_AGENT__` / `__AGENT__` / `__AGENT_VERSION__` / `__AGENT_AUTH__` / `__AGENT_HOME__` / `__AGENT_KEY_ENV__` / `__AGENT_ENVIRONMENT__` | `adapterOptions.sessions-agent-cli` (`runsOn` as JSON with a default per `auth`, `agent`, `agentVersion`, `auth`, `agentHome`, `apiKeyEnv`, `agentEnvironment`; `agent-session.yml`, T5b); `__GOOGLE_PROJECT__` / `__GOOGLE_LOCATION__` / `__GOOGLE_PROVIDER__` / `__GOOGLE_SERVICE_ACCOUNT__` = its `googleCloud` (`agent-session-google.yml`, T45j) |
| `__DEPLOY_COMMAND_ENVIRONMENT__` / `__DEPLOY_COMMAND_TOKEN_SECRET__` | `adapterOptions.deploy-command.environment` (GitHub environment with required reviewers that gates a real deploy; empty = a real run is refused) / `tokenSecret` (the NAME of the environment secret with the deploy token, may be empty; only with `adapters.deploy: command`; `deploy-command.yml`, T5d) |
| `__DISPATCH_CRON__` / `__DISPATCH_ENVIRONMENT__` | `dispatch.actions.cron` (UTC, default `*/15 * * * *`) / `dispatch.actions.environment` (default `teamwain-dispatch`; holds the secrets `TEAMWAIN_DISPATCH_ENV` and optional `TEAMWAIN_DISPATCH_GITHUB_TOKEN`); only with `dispatch.mode: actions`; `dispatch-tick.yml`, T6c; `__STALL_CRON__` = UTC cron of the watcher `ai-stall.yml` (T53): every 2 h inside `ai.window` in `project.timezone`, only with `ai.mode: chat-task`, rendered by `init` / `sync` (the template of `teamwain-start` has none) |
| `__WIF_PROVIDER__`, `__DEPLOYER_SA__` | full name of the Workload Identity provider and e-mail of the deployer service account (public identifiers, not secrets; `deploy-functions.yml`) |
| `__DOTENV_LINE__` | the single dotenv line `NAME=value` of the deploy (project data, `check-functions-env` / `prepare-dotenv --line`) |
| `__LIVE_ENV_DEFAULTS__` | path of the live-env defaults data file in the project (`check-live-env --defaults`) |
| `__BRANCHES_CRON__` | `workflows.branchesCleanup.cron` (UTC cron of `branches-cleanup.yml`, default `40 2 * * *`; the safeguards `minAgeH` / `keep` are read by `core/ops/branches-cleanup.mjs` from the same config) |
| `__APP_SCHEDULE_CRON__` / `__APP_SCHEDULE_REPORT_ISSUE__` | `app.schedule.cron` (UTC cron of `app-schedule.yml`, default `23 6 * * *`; checked by `cronProblems` of core/init/workflows.mjs: 5 fields, ranges, at least 5 minutes, an invalid one is a config error) / `app.schedule.reportIssue` (issue number; empty = the job `report`, the only one with `issues: write`, is left out of the rendered file: the `# REPORT-BEGIN` / `# REPORT-END` markers) |
| `__SWEEP_LIVE_VARIABLE__` | name of the repository variable that switches the weekly sweep from dry run to live |
| `__WORKFLOWS_ENVIRONMENT__` | `names.environment` of the release-train data (environment of the workflows token and the approval HMAC key; default `teamwain-workflows`) |
| `__WINDOW_WORKFLOW__`, `__SHIP_WORKFLOWS__`, `__CAPTAIN_WORKFLOW__` | `names.windowWorkflow`, `names.shipWorkflows`, `names.captainWorkflow` (file names; the captain waits for the first two) |
| `__PREPARE_COMMAND__` | optional project command of the captain gate, run before the digest check of the trusted copy (empty = none) |
| `__GATE_NODE__` | root-owned Node path on a self-hosted gate runner (empty only for GitHub-hosted gate runners) |
| `__APPROVAL_HMAC_SECRET__`, `__WORKFLOWS_TOKEN_SECRET__`, `__DOCS_VERIFY_TOKEN_SECRET__` | names of the project's secrets: approval HMAC key (`names.hmacSecret`), workflows token (`names.secret`), read token of the conflict generators |
| `__READY_LABEL__`, `__BLOCKED_LABEL__`, `__BRAKE_LABEL__` | `labels.ready`, `labels.blocked`, `labels.platformBrake` of the release-train data (the brake label is also the concurrency group of `brake-train.yml`; the guard of the captain reads the same label) |
| `__STATE_READY__`, `__STATE_RUNNING__`, `__STATE_REVIEW__` | names of the task states `pripraveno`, `bezi`, `review` in the queue data (`labels.state`; without it by `project.language`); `codex-session.yml`, `agent-session.yml`, `agent-session-google.yml` |

`captain.yml` is the only caller of the captain chain (`teamwain-lib-captain.yml` -> `teamwain-captain-after.yml` -> `teamwain-ship-one.yml` / `teamwain-b-request.yml` / `teamwain-batch.yml` -> `teamwain-batch-gate.yml`, T2g3a); the nested workflows are not called from a project.
The approval workflows (T2g2b) are called one by one: `ship-workflows.yml` (`workflow_dispatch`, merge of a PR that changes workflows after the approval), `b-tap.yml` (`workflow_dispatch`, the tap of the owner),
`review-record.yml` (`pull_request_target` labeled), `unblock-on-push.yml` (`pull_request_target` synchronize), `brake-train.yml` (`workflow_dispatch`, the platform brake). The two `pull_request_target` templates
carry no PR code and no `run:` (a test pins it). The webhook of the project dispatches `ship-workflows.yml`, `b-tap.yml` and `brake-train.yml` from the default branch.
The concurrency group of the captain is `release-train` (the deploy window shares it, T2g3b); it is a fixed value, not a placeholder.

The T2g3b templates are called one by one as well: `window.yml` (`schedule` + `workflow_dispatch`; shares the concurrency group `release-train` with the captain), `hotfix.yml` (`workflow_dispatch`, dry run by default),
`master-health.yml` (`push` of the default branch, `workflow_dispatch`), `pr-health.yml` (`workflow_run` of the captain, `push`, manual), `night-summary.yml`, `flake-hunt.yml` (manual; the nightly run does both), `day-summary.yml` (`schedule` + manual).
`after-push.yml` (T281; with `adapters.deploy: pages` the job `after` of `deploy-pages.yml`) is one job after a push for the small tasks; the file of each stays installed as its switch.
`teamwain-nightly.yml` (T107B) is one job a night for the small daily and weekly tasks; the file of each of them stays installed as its switch (Disable workflow = the nightly run leaves it out).
They use only the placeholders above (`__FINGERPRINTS_DIR__` only in the `paths-ignore` of `master-health.yml`). A manual run of the summaries, the conflict watcher and the flake hunt is a dry run unless `dry-run` is exactly `false`.

Install only what the project needs: a project with `adapters.deploy: none` skips `security-probe.yml` and `fingerprints-check.yml`.
Details: docs/workflows.md.

`deploy-functions.yml` (T2g4b1, #103) is the caller of the deploy workflow `teamwain-lib-deploy-functions.yml` (`workflow_dispatch` only; the window and the hotfix start it through the deploy adapter, `deploy.workflow` of the
release-train data names this file). **Keep the file name starting with `deploy-`**: the WIF provider of the project lets in only a `workflow_ref` that starts with `.github/workflows/deploy-`, and for a reusable workflow
that claim is the caller file. Its concurrency group is `deploy` (the group the window and the hotfix check). The WIF provider and the deployer account are identifiers, not secrets; the workflow has no secret except the
two notification ones of the job `after`. Not in this version: the approval of a change in a frozen function (`allow_frozen`) - after the approve adapter (#10) and the approval of steps (#54).

`deploy-hosting.yml` and `deploy-hosting-rollback.yml` (T2g4b2, #104) call `teamwain-lib-deploy-hosting.yml` and `teamwain-lib-deploy-hosting-rollback.yml` (`workflow_dispatch` only; names start with `deploy-` for the WIF condition). The targets come from
`adapterOptions.deploy-firebase.hostingTargets` of `teamwain.config.json`, not from the template. `deploy-hosting.yml` is dispatched by the deploy adapter with `sites` (the `hosting[].id` of the release-train data), `origin` and `sha`; the
fixed `hosting[].inputs` of the release-train data must send `dry_run: 'false'` for a real deploy (a dry run is the default), and `hosting[].runName` must list the `run-name` values of the template (for example `Hosting web — deploy`).
The rollback template shares no concurrency group with the deploy (its own `hosting-rollback`); the approval of a real rollback is the environment above, not a Telegram approval.

The T2g4b3w templates (new functions): `deploy-new-fn.yml` (`workflow_dispatch`, dry run by default; the WIF condition lets in only `deploy-*` callers; a real run waits for the approval of `__NEWFN_APPROVAL_ENVIRONMENT__`),
`newfn-request.yml` (`workflow_dispatch`: ONE message with the buttons "Deploy all / Reject"; the captain does not call it yet) and `newfn-tap.yml` (`workflow_dispatch` from the webhook; installed as `names.newFnTapWorkflow`).
All three are installed only with the `firebase` deploy adapter. Keep the tail of the `run-name` of `deploy-new-fn.yml` (`(deploy) fn=<list>`) and of `newfn-tap.yml` (`r=<run>`): `newfn-run` and the tap recognise their runs by it.

The T2g4b4 templates (rules): `deploy-rules.yml` (`workflow_dispatch`, dry run by default; the WIF condition lets in only `deploy-*` callers; a real run waits for the approval of `__RULES_APPROVAL_ENVIRONMENT__` after the tests and the diff) and
`rules-tests.yml` (`pull_request` / `push` of the default branch on the rules paths, `workflow_dispatch`; no secret, `contents: read`, no `id-token`). Both are installed only with the `firebase` deploy adapter. The `deploy-rules.yml` group is
`rules-deploy` (its own: the function deploy is not blocked by it). The emulator needs JDK 21 on the runner.

## Install, update, check

`teamwain init` writes these files (placeholders filled from `teamwain.config.json`), `teamwain sync [--check]` keeps them in step with a new Teamwain version (a file the project changed is only reported), and `teamwain doctor` checks the result: no placeholder left, the pin, the gate runner (hosted or self-hosted, BRANA-RUNNER), the hosting values above and, with `--online`, the environment of the hosting rollback (required reviewers), the tag ruleset for a moving `@v0` and the secrets (names only). See `docs/zacatek.md`.

`codex-session.yml` (T3a, #125) is installed only with `adapters.sessions: codex`: the caller of `teamwain-lib-codex-session.yml` (`workflow_dispatch` only, started by the adapter `sessions-codex`; one Codex session per issue, a draft PR + `## REPORT pro Chat`, never merges). See docs/adaptery.md.

`codex-login.yml` (T29, #469) is installed with it: the one-time (repeatable) ChatGPT device login of Codex for a hosted runner without an own runner (`workflow_dispatch`; the link and the one-time code go to the run summary; auth.json goes to the environment secret `CODEX_AUTH_JSON`, written with the token `CODEX_SECRETS_TOKEN`). It shares the concurrency group `codex-auth` with `codex-session.yml`. Private repositories only. See docs/adaptery.md.


`agent-session.yml` (T5b, #159) is installed only with `adapters.sessions: agent-cli`: the caller of `teamwain-lib-agent-session.yml` (`workflow_dispatch` only, started by the adapter `sessions-agent-cli`; the agent is fixed by the project config, one session per issue, a draft PR + `## REPORT pro Chat`, never merges). With `auth: google-cloud` the file is made of `agent-session-google.yml` instead (T45j, #1179): the same session with `id-token: write`, generated by `scripts/workflows/agent-google.mjs`; not verified live.

T4f templates: `deploy-manual-gate.yml`, `deploy-prod-read.yml` and `deploy-admin-fn.yml` (all `workflow_dispatch`; installed only with the `firebase` deploy adapter; the file name of the admin caller must start with `deploy-` for the WIF condition).

`setup-check.yml` (T9h, #250) calls `teamwain-lib-setup-check.yml` (`label` created / edited / deleted, daily cron `23 5 * * *`, `workflow_dispatch`; permissions `contents: read` + `issues: write`, no secret): the task `setup-check`
verifies what the workflow token can see and rewrites the checklist issue (label `teamwain:setup`); the items that need admin rights stay ⚠️, a person's tick there is kept; a closed issue switches the check off. It uses only `__REPO__`, `__DEFAULT_BRANCH__`, `__RUNS_ON_HOSTED__` and `__TEAMWAIN_REF__`. It is installed for every project.

`help.yml` (T10g2, #264) calls `teamwain-lib-help.yml` (`issues` opened + `workflow_run` completed of the main factory workflows; permissions `actions: read` + `contents: read` + `issues: write`, no secret): the task `help` writes ONE comment under a new issue with the label `teamwain:help`
(made with the form `templates/<lang>/issue-forms/help.yml`, which `init` installs to `.github/ISSUE_TEMPLATE/`) saying in plain words what the last failed run did, and keeps the SINGLE issue "Something went wrong" (label `teamwain:failure`: created, one row per failing workflow, closed by the nightly summary when all pass again).
Only runs of the default branch, never a pull request or a fork; log lines are redacted BEFORE they are cut. It uses only `__REPO__`, `__DEFAULT_BRANCH__`, `__RUNS_ON_HOSTED__` and `__TEAMWAIN_REF__`; the names in `workflow_run.workflows` are the display names of the templates (keep them equal).

T12c (#267): `update.yml` (`schedule` weekly + `workflow_dispatch`) calls `teamwain-lib-update.yml`: it compares the exact pins `uses: teamwain/teamwain/...@vX.Y.Z` of the installed workflows with the latest release (public API, no token)
and opens / updates / closes the ONE issue "New Teamwain version" (label `teamwain:update`) with the section "Pro uživatele" of the release and the clicks (`GITHUB_TOKEN` may not change `.github/workflows/`). The only secret is the OPTIONAL
`TEAMWAIN_UPDATE_TOKEN` (a token that may change workflows), mapped by name as `UPDATE_TOKEN` (T24d: store it in the environment named by the repository variable `TEAMWAIN_UPDATE_ENVIRONMENT`, not as a repository secret; same for `TEAMWAIN_UNDO_TOKEN` / `TEAMWAIN_UNDO_ENVIRONMENT`; `teamwain doctor --online` warns): with it the run opens a PR instead. Texts follow `project.language` (`locales/*/update.json`); no placeholder beyond the usual ones.

T12b (#266): `undo.yml` (`workflow_dispatch` only, one optional text input `pr`) calls `teamwain-lib-undo.yml`: "Undo the last change" with one tap. The task `undo` prepares a REVERT PULL REQUEST (GitHub's `revertPullRequest`) of the last merged change
(empty input / `latest`) or of the typed number; it never pushes, never force-pushes and never writes to the default branch, the revert goes through the normal gate (and waits for the approval at risk B). A conflict or a refusal = a message
in plain words (job summary + red run) and nothing is changed; a second tap while the revert is open makes no second PR. Permissions: `contents: write` + `pull-requests: write` (GitHub's revert creates the branch and the PR), no secret. The repository setting
"Allow GitHub Actions to create and approve pull requests" must be on. A PR made with the workflow token does not start the `pull_request` checks by itself: the PR text says to close and reopen it. The dashboard (Help tab) links to the run page `actions/workflows/undo.yml`.
Uses only `__REPO__`, `__DEFAULT_BRANCH__`, `__RUNS_ON_HOSTED__` and `__TEAMWAIN_REF__`; texts follow `project.language` (`locales/*/undo.json`).

T86b3 (#976): `approve.yml` (`issue_comment` created) calls `teamwain-lib-approve.yml`: a change approved in the overview is checked, merged and published by the project itself. Installed only with `trust.approvalAppId` (T156: every new project of the wizard has it, and the template carries the file); no secret.

T132 (#1288): `office.yml` (`workflow_dispatch`, `issues` labeled `teamwain:office`, `issue_comment` created) calls `teamwain-lib-office.yml`: the company desk and apps with shared data without a terminal. Installed only with `office.actions: true`, works only in a private project; a plan first, then the answer "yes". Secrets of the project: `TEAMWAIN_CLOUDFLARE_SETUP`, `TEAMWAIN_DEPLOY_KEY`.

T202 (#1413): `trial-place.yml` (`issue_comment` created, `workflow_run` of `PR Tests`) is a STANDALONE caller without secrets: `who` lets only a comment of a person whose word counts into the queue (reads only), `move` puts the checked version into the branch `teamwain/zkouska` (`contents: write`), `mark` writes under the change what is there (`issues: write`). Installed only with `office.trial: true`, needs `office.trialUrl`. Moves nothing while making trials is switched off (`TRIALS_ON` in `core/office/trial.mjs`).

The T14e templates (#319) are the PROFILE workflows of the superset (`app-preview.yml`, `app-build.yml`, `app-schedule.yml`, `backend-migrate.yml`, `backend-keepalive.yml`): STANDALONE skeletons (no reusable workflow) rendered only with
`adapters.deploy: pages` (the BEGINNER template; `PROFILE_WORKFLOWS` of core/init/workflows.mjs). Each starts with the job `profile` = the literal pattern `profileGateJob(ids, { slug })` (T14d; a test pins the text),
which reads `app.profile` of the default branch at run time; every other job has `needs: profile` and `if: needs.profile.outputs.on == 'true' && <fork guard>`. Out of the profile the jobs are skipped and the run is green.
`eas` (expo) builds nothing yet: on `__RUNS_ON_LIGHT__`, with no permission and no secret, it ends RED with "No app was built" in the run summary (T95a), never as a green no-op. `android` (T14j) builds the Gradle starter on `__RUNS_ON_HOSTED__` (`contents: read`, SHA-pinned actions, the debug APK as the artifact `apk-debug`, no key, no environment). `ios` (T14i) runs on `__RUNS_ON_MACOS__` (`runners.macos`, default `macos-15`; T14i2) (`contents: read`, SHA-pinned actions, `swift test`, then `xcodebuild test` without signing once the Xcode project exists; no key, no environment, no store upload) - by hand or a `v*` tag only. Minutes and triggers: docs/workflows.md.
`app-schedule.yml` (T17c, #419; profile `python-data`) runs `python -m app.main --once` on a schedule (`schedule` from `app.schedule.cron` + `workflow_dispatch`) on `__RUNS_ON_HOSTED__`: the Python rules of `app-build › python` (image Python verified, `--require-hashes --no-deps`, SHA-pinned actions), the job `run` in the environment `app-schedule` with `contents: read`; the secrets `APP_API_KEY` / `APP_BOT_TOKEN` are the only ones, and only in the env of the step that runs the script. Both jobs run only on the default branch. The files of `out/` are the artifact `app-output`; with `app.schedule.reportIssue` the job `report` (`issues: write`, no secret, no environment) adds ONE comment per run (the start of `out/report.md`, 3000 characters). The cron is an input of the rendering (unlike `app.profile`): without `app.schedule` every profile renders the same bytes; an invalid cron (`cronProblems`: 5 fields, ranges, at least 5 minutes) is a config error and `init` / `sync` write nothing. Both jobs run only on the default branch (`github.ref_name == github.event.repository.default_branch`), so a branch of a pull request never meets the secrets. Not verified on GitHub itself: that `default_branch` is in the `schedule` payload (if not, the jobs are skipped, never run) and that GitHub creates a missing environment empty.
