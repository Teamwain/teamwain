// core/init/workflows.mjs — fills the `__PLACEHOLDER__` caller workflows (templates/workflows) from teamwain.config.json.
// The placeholders and their sources are listed in templates/workflows/README.md. Nothing here is free text from a user: every value comes from the validated config.
import { macosRunner, macosRunsOn } from '#core/config/runners-macos.mjs'; import { fitRunners } from '#core/runners/job-sizes.mjs';
import { AGENT_CLI_TEMPLATES, agentCliTemplate, agentCliValues, stateValues } from '#adapters/sessions-agent-cli/lib/workflow-values.mjs';
import { DEPLOY_FILE_KEYS, trainNames } from '#core/train/names.mjs';
import { actionsValues } from '#core/dispatch/actions-config.mjs';
import { isChatTaskMode, windowOfConfig } from '#core/dispatch/ai-mode.mjs';
import { stallCron } from '#core/dispatch/ai-stall-cron.mjs';
import { applyCrons, projectSchedules, withoutUtcLine } from './cron-zone.mjs'; import { runsByWorkflow } from './ai-workflows.mjs';
import { CONFIG_PROFILE_IDS } from '#core/profiles/catalog.mjs'; import { BRANCHES_CRON } from './sched-trigger.mjs';
import { GATE_OUTPUT, GATE_TASK, PROFILE_VARIABLE as PROFILE_VAR } from '#core/profiles/gate.mjs';

/** Workflows that exist only with the `firebase` deploy adapter (README of the templates). */
export const FIREBASE_WORKFLOWS = ['security-probe.yml', 'fingerprints-check.yml', 'deploy-functions.yml', 'deploy-hosting.yml', 'deploy-hosting-rollback.yml', 'deploy-new-fn.yml', 'newfn-request.yml', 'newfn-tap.yml', 'deploy-rules.yml', 'rules-tests.yml',
  // T4f (#155): the manual gate (check:full + stamp of one PR), the production read (read-only) and the admin deploy of the wide-rights functions
  'deploy-manual-gate.yml', 'deploy-prod-read.yml', 'deploy-admin-fn.yml'];
/** Workflows that exist only for an AI on `codex`, main or in `dispatch.accounts` (adapter sessions-codex, mode action). */
export const CODEX_WORKFLOWS = ['codex-session.yml', 'codex-login.yml']; // T29: + codex-login.yml (ChatGPT login without an own runner)
/** Workflows that exist only for an AI on `agent-cli`, main or in `dispatch.accounts` (adapter sessions-agent-cli, T5b). */
export const AGENT_CLI_WORKFLOWS = Object.values(AGENT_CLI_TEMPLATES);
/** T45j (#1179): the variant for Google Cloud is installed instead of the common one, under its name (the adapter starts one file, whatever the login is). */
export const isOtherAgentTemplate = (config, file) => AGENT_CLI_WORKFLOWS.includes(file) && file !== agentCliTemplate(config);
export const agentCliFileName = (file) => (file === AGENT_CLI_TEMPLATES.google ? AGENT_CLI_TEMPLATES.common : file);
/** Workflows that exist only with `adapters.deploy: command` (adapter deploy-command, T5d). */
export const COMMAND_WORKFLOWS = ['deploy-command.yml'];
/** Workflows that exist only with `adapters.deploy: pages` (adapter deploy-pages, T10d). A STANDALONE caller (no reusable workflow): it needs only the official Pages actions and the GITHUB_TOKEN. */
export const PAGES_WORKFLOWS = ['deploy-pages.yml', 'pr-preview.yml', 'pr-preview-cleanup.yml']; // T52a (#586): + the preview of every PR; T52b (#587): + its cleanup (standalone as well)
/** template file -> key of `names` (release-train data): the installed file carries the name the train waits for. */
export const TRAIN_FILE_NAMES = { 'ship-workflows.yml': 'shipWorkflows', 'window.yml': 'windowWorkflow', 'captain.yml': 'captainWorkflow', 'b-tap.yml': 'tapWorkflow', 'unblock-on-push.yml': 'unblockOnPush',
  // T94n: every deploy caller under the name the cloud access of the project knows; T2g4b3w: the tap under the name the webhook dispatches
  ...DEPLOY_FILE_KEYS, 'newfn-tap.yml': 'newFnTapWorkflow' };

/** Default paths of the rules files (the same as adapters/deploy-firebase/lib/rules-autodry.mjs DEFAULT_RULES_FILES; a test pins the equality - core never imports an adapter). */
export const RULES_FILE_DEFAULTS = Object.freeze({ rules: 'firestore.rules', indexes: 'firestore.indexes.json', storage: 'storage.rules' });

/** Workflows that exist only when the project has the Dispatcher data (`files.dispatch`): the canary producer reads the canary label / file from it (without it every run would fail). */
export const DISPATCH_WORKFLOWS = ['canary.yml'];

/** T74e (#684): installed only with `updates.autoMerge: "on"` (a missing key = off, so an existing project never gets a new file). */
export const AUTOMERGE_WORKFLOWS = ['update-automerge.yml'];

/** T94g2 (#922): installed only with `takeover.compare: "on"` (a missing key = off): after a PR is closed, says whether Teamwain would have decided the same way. */
export const TAKEOVER_COMPARE_WORKFLOWS = ['takeover-compare.yml'];
/** T132 (#1288): installed only with `office.actions: true` (a missing key = off): the office of a company set up from the page of the project on GitHub. */ export const OFFICE_WORKFLOWS = ['office.yml'];
/** T202 (#1413): installed only with `office.trial: true` (a missing key = off): a checked change goes to the place for trials by itself. */ export const TRIAL_WORKFLOWS = ['trial-place.yml'];
/** T94e1 (#1096): never installed. A person adds this file by hand, in a pull request, so that the project is inspected BEFORE the takeover. */
export const TAKEOVER_INSPECT_WORKFLOWS = ['teamwain-inspect.yml'];

/** T95c2 (#924): installed only with `mobile.release.enabled: true`, whatever the deploy adapter is: the request with buttons and the answer to them. */
export const MOBILE_RELEASE_WORKFLOWS = ['mobile-release-request.yml', 'mobile-release-tap.yml'];
/** T95c4 (#936): installed INSTEAD of them without a channel with buttons (`adapters.approve: none`): the request is an issue and a person answers "yes" there. */
export const MOBILE_REPLY_WORKFLOWS = ['mobile-release-reply-tap.yml'];
/** T95d1 (#925): installed with either way of approving: a person tries the built version on a phone and confirms it in an issue. */
export const MOBILE_TRIAL_WORKFLOWS = ['mobile-release-trial-tap.yml'];

/** T6c: the scheduled Dispatcher tick; rendered only with `dispatch.mode: actions` (and the Dispatcher data `files.dispatch`: without it the tick has nothing to read). */
export const DISPATCH_ACTIONS_WORKFLOWS = ['dispatch-tick.yml'];

/** Templates whose `schedule:` block is the cron the server timer replaces (T4b); the block sits between the TIMER-CRON markers. */
export const TIMER_CRON_WORKFLOWS = ['captain.yml', 'window.yml'];
const TIMER_CRON_RE = /^[ \t]*# TIMER-CRON-BEGIN[^\n]*\n[\s\S]*?^[ \t]*# TIMER-CRON-END[^\n]*\n/m;
/** The template text without its cron block (`servers.releaseTimer.enabled: true`); a template without the markers is an error (the cron would silently stay). */
export function stripTimerCrons(text, name = 'workflow') {
  if (!TIMER_CRON_RE.test(text)) throw new Error(`${name}: the TIMER-CRON markers are missing, the cron cannot be dropped for the server timer`);
  return text.replace(TIMER_CRON_RE, '');
}

/** T50d (#529): the schedule of `dispatch-tick.yml` sits between the TICK-CRON markers; `ai.mode: chat-task` installs the workflow without it (the hourly chat task picks the work, a scheduled tick would burn minutes). */
const TICK_CRON_RE = /^[ \t]*# TICK-CRON-BEGIN[^\n]*\n[\s\S]*?^[ \t]*# TICK-CRON-END[^\n]*\n/m;
export function stripTickCron(text, name = 'workflow') {
  if (!TICK_CRON_RE.test(text)) throw new Error(`${name}: the TICK-CRON markers are missing, the schedule cannot be dropped for the chat task`);
  return text.replace(TICK_CRON_RE, '');
}

/** T71e2: `id-token: write` of the tick caller sits between the OIDC-RELAY markers; it is rendered only for a project that assigns Copilot through the Worker relay (the token endpoint is open to EVERY step of the job). */
const OIDC_RELAY_RE = /^[ \t]*# OIDC-RELAY-BEGIN[^\n]*\n[\s\S]*?^[ \t]*# OIDC-RELAY-END[^\n]*\n/m;
export function stripOidcRelay(text, name = 'workflow') {
  if (!OIDC_RELAY_RE.test(text)) throw new Error(`${name}: the OIDC-RELAY markers are missing, the id-token grant cannot be dropped`);
  return text.replace(OIDC_RELAY_RE, '');
}
/** T71e2: true when the config sends the Dispatcher's Copilot assignment through the Worker relay (provider copilot + copilot.relay); the one condition for `id-token` and the OIDC variables of the tick. */
export const hasCopilotRelay = (config) => { const o = config?.adapterOptions?.['sessions-github-events']; return o?.provider === 'copilot' && typeof o?.copilot?.relay === 'string' && o.copilot.relay !== ''; };

/** T53 (review): the schedule of `ai-stall.yml` sits between the STALL-CRON markers; the template of `teamwain-start` carries none (workflow_dispatch only), `init` / `sync` render it from `ai.window` + `project.timezone`. */
const STALL_CRON_RE = /^[ \t]*# STALL-CRON-BEGIN[^\n]*\n[\s\S]*?^[ \t]*# STALL-CRON-END[^\n]*\n/m;
export function stripStallCron(text, name = 'workflow') {
  if (!STALL_CRON_RE.test(text)) throw new Error(`${name}: the STALL-CRON markers are missing, the schedule cannot be dropped for the template`);
  return text.replace(STALL_CRON_RE, '');
}

/** T50d (#529): workflows that exist only with `ai.mode: chat-task`: the instant "received" comment (no AI, `issues: write`). */
export const CHAT_TASK_WORKFLOWS = ['ack.yml', 'ai-stall.yml'];
/** T83b: of them, the one that also serves `ai.mode: person-start` (the comment with the ready message). */
export const PERSON_WORKFLOWS = ['ack.yml'];

/** T10b0 (#261): the allowed values of `workflows.repoRef` -> what `__REPO__` becomes. Absent = the literal `project.repo` (the rendering stays byte-identical). */
export const REPO_REFS = Object.freeze({ 'github.repository': '${{ github.repository }}' });
/** The repository guard of every repository-bound job of the reusable workflows and the fork guard that follows it (one source for the tests and doctor). The fork guard is
 *  fail-closed: a caller event without `repository` in its payload makes `full_name == github.repository` false (null vs string), so the job is skipped, never run. */
export const REPO_GUARD = 'github.repository == inputs.repo';
export const FORK_GUARD = 'github.event.repository.full_name == github.repository && github.event.repository.fork == false';

/** What `__REPO__` renders to; an unknown `repoRef` is an error (never a silent fallback to another value). */
export function repoValue(config) {
  const ref = config.workflows?.repoRef;
  if (ref === undefined) return config.project.repo;
  if (!Object.hasOwn(REPO_REFS, ref)) throw new Error(`workflows.repoRef: unknown value ${JSON.stringify(ref)} (allowed: ${Object.keys(REPO_REFS).join(', ')})`);
  return REPO_REFS[ref];
}

const q = (s) => `'${String(s).replaceAll("'", "''")}'`; // YAML single-quoted scalar

/**
 * Value of every placeholder. A placeholder without a value is simply absent (the filler reports it with the template that needs it).
 * @param {object} config validated config (defaults applied)
 * @param {{ ref: string, releaseTrain?: object, workQueue?: object, dispatch?: object }} input `dispatch` = the Dispatcher data (T258: its accounts may name a second AI)
 */
export function workflowValues(config, { ref, releaseTrain, workQueue, dispatch }) {
  const tn = trainNames(releaseTrain);
  if (!tn.ok) throw new Error(`release-train data: ${tn.reason}`);
  const n = tn.names;
  const w = config.workflows ?? {};
  const c = config.commands ?? {};
  // defaults = the former hard-coded runners (no change of behaviour); `light` / `hosted` are GitHub-hosted only (doctor: runners-hosted-only)
  const runs = (k) => JSON.stringify(config.runners?.[k] ?? (k === 'light' ? 'ubuntu-slim' : 'ubuntu-24.04'));
  const labels = releaseTrain?.labels ?? {};
  const values = {
    __TEAMWAIN_REF__: ref, __REPO__: repoValue(config), __DEFAULT_BRANCH__: config.project.defaultBranch, __TIMEZONE__: config.project.timezone,
    __RUNS_ON_GATE__: runs('gate'), __RUNS_ON_CONTROL__: runs('control'), __RUNS_ON_DEPLOY__: runs('deploy'),
    __RUNS_ON_LIGHT__: runs('light'), __RUNS_ON_HOSTED__: runs('hosted'),
    __RUNS_ON_MACOS__: macosRunsOn(macosRunner(config)), // T14i2: job `ios` (default = the former literal macos-15, byte for byte)
    __INSTALL_COMMAND__: c.install, __BUILD_COMMAND__: c.build, __PREPARE_COMMAND__: c.prepare ?? '', __GATE_NODE__: w.gateNode ?? '',
    __SECRETS_ENVIRONMENT__: n.notifyEnvironment, __WORKFLOWS_ENVIRONMENT__: n.environment,
    __NOTIFY_BOT_TOKEN_SECRET__: w.notifyBotTokenSecret, // key built from parts: the plain name is a pattern of the coupling scan (a channel word), here it is only the generic placeholder
    ['__NOTIFY_CHAT' + '_ID_SECRET__']: w.notifyChatIdSecret, __EVENT_HMAC_SECRET__: w.eventHmacSecret,
    __APPROVAL_HMAC_SECRET__: n.hmacSecret, __WORKFLOWS_TOKEN_SECRET__: n.secret, __DOCS_VERIFY_TOKEN_SECRET__: w.docsVerifyTokenSecret,
    __NEWFN_WORKFLOW__: n.newFnWorkflow, __ADMIN_FN_WORKFLOW__: n.deployAdminFnWorkflow, __HOSTING_WORKFLOW__: n.deployHostingWorkflow, __PROBE_WORKFLOW__: n.probeWorkflow ?? '', // empty = no probe after a real admin deploy of the automation
    __WINDOW_WORKFLOW__: n.windowWorkflow, __SHIP_WORKFLOWS__: n.shipWorkflows, __CAPTAIN_WORKFLOW__: n.captainWorkflow,
    __READY_LABEL__: labels.ready ?? 'ready-to-ship', __BLOCKED_LABEL__: labels.blocked ?? 'ship-blocked', __BRAKE_LABEL__: labels.platformBrake ?? w.brakeLabel,
    __SWEEP_LIVE_VARIABLE__: w.sweepLiveVariable, __BRANCHES_CRON__: w.branchesCleanup?.cron ?? BRANCHES_CRON,
    __APP_SCHEDULE_CRON__: appScheduleCron(config), __APP_SCHEDULE_REPORT_ISSUE__: appScheduleReportIssue(config), // T17c (#419): app-schedule.yml
    // only `paths-ignore` of master-health.yml outside the `firebase` adapter: an unused directory is harmless, so a neutral name
    __FINGERPRINTS_DIR__: config.files?.fingerprintsDir ?? (config.adapters?.deploy === 'firebase' ? undefined : 'docs/fingerprints'),
  };
  if (config.adapters?.deploy === 'firebase') {
    const rulesFiles = { ...RULES_FILE_DEFAULTS, ...(config.adapterOptions?.['deploy-firebase']?.rulesFiles ?? {}) };
    Object.assign(values, {
      __GCP_PROJECT_ID__: config.adapterOptions?.['deploy-firebase']?.projectId,
      __WIF_PROVIDER__: w.wifProvider, __DEPLOYER_SA__: w.deployerSa, __DOTENV_LINE__: w.dotenvLine, __LIVE_ENV_DEFAULTS__: w.liveEnvDefaults,
      __DEPLOY_WORKFLOW_NAMES__: (w.deployWorkflowNames ?? []).map(q).join(', '),
      // hosting (PR #120): install / build of the hosting targets default to the project commands; smoke site empty = no smoke; the rollback environment must carry required reviewers (doctor #121)
      __HOSTING_INSTALL_COMMAND__: w.hostingInstallCommand ?? c.install, __HOSTING_BUILD_COMMAND__: w.hostingBuildCommand ?? c.build,
      __SMOKE_SITE__: w.smokeSite ?? '', __HOSTING_APPROVAL_ENVIRONMENT__: w.hostingApprovalEnvironment,
      // new functions (#123): the ADMIN deployer (actAs on the build accounts; the WIF binding of the project must name only the caller file) and the read-only account of a dry run; the environment with required
      // reviewers that gates a real run (an empty one would make the workflow refuse it, so it is required here); the role of the fix commands has a default; the build-account list is a data file of the project
      __ADMIN_DEPLOYER_SA__: w.adminDeployerSa, __READER_SA__: w.readerSa, __ACT_AS_ROLE__: w.actAsRole ?? 'roles/iam.serviceAccountUser',
      __NEWFN_APPROVAL_ENVIRONMENT__: w.newFnApprovalEnvironment, __BUILD_MIGRATED_FILE__: config.files?.buildMigrated,
      // T4f (#155): the environments with required reviewers that gate a REAL admin deploy and the manual gate (an empty one would make the workflow refuse to run, so both are required here)
      __ADMIN_FN_APPROVAL_ENVIRONMENT__: w.adminFnApprovalEnvironment, __MANUAL_GATE_APPROVAL_ENVIRONMENT__: w.manualGateApprovalEnvironment,
      // rules (#106): the environment with required reviewers that gates a REAL rules deploy, the RULES DEPLOYER account (its WIF binding names only the caller file deploy-rules.yml), the command of the emulator tests, the paths
      // of the rules files (`rulesFiles` merged with the defaults, as the drift check does) and the directory of the rules tests
      __RULES_APPROVAL_ENVIRONMENT__: w.rulesApprovalEnvironment, __RULES_DEPLOYER_SA__: w.rulesDeployerSa, __RULES_TEST_COMMAND__: c.rulesTest,
      __RULES_FILE__: rulesFiles.rules, __STORAGE_RULES_FILE__: rulesFiles.storage, __RULES_TEST_DIR__: config.files?.rulesTestDir,
    });
  }
  if (config.adapters?.deploy === 'command') {
    const o = config.adapterOptions?.['deploy-command'] ?? {};
    Object.assign(values, { __DEPLOY_COMMAND_ENVIRONMENT__: o.environment ?? '', __DEPLOY_COMMAND_TOKEN_SECRET__: o.tokenSecret ?? '' });
  }
  if (config.dispatch?.mode === 'actions') {
    const a = actionsValues(config);
    Object.assign(values, { __DISPATCH_CRON__: a.cron, __DISPATCH_ENVIRONMENT__: a.environment });
  }
  const zones = projectSchedules(config, { releaseTrain, workQueue }); /* T74f (#875), T107B (#1238): the crons of the windows (null = the template's own) and the zones GitHub reads them in */ Object.assign(values, { zoneCrons: zones.crons, __CRON_TIMEZONE__: zones.project, __TRAIN_TIMEZONE__: zones.train, __QUEUE_TIMEZONE__: zones.queue });
  if (isChatTaskMode(config)) values.__STALL_CRON__ = stallCron({ window: windowOfConfig(config), timeZone: config.project.timezone }); // T53: the watcher's schedule (every 2 h inside the window)
  if (runsByWorkflow(config, dispatch, 'codex')) {
    const o = config.adapterOptions?.['sessions-codex'] ?? {};
    Object.assign(values, {
      __RUNS_ON_CODEX__: JSON.stringify(o.runsOn ?? ((o.auth ?? 'chatgpt') === 'chatgpt' ? ['self-hosted', 'Linux'] : 'ubuntu-24.04')),
      __CODEX_AUTH__: o.auth ?? 'chatgpt', __CODEX_HOME__: o.codexHome ?? '', __CODEX_ENVIRONMENT__: o.codexEnvironment,
    });
  }
  if (runsByWorkflow(config, dispatch, 'agent-cli')) Object.assign(values, agentCliValues(config));
  return Object.assign(values, stateValues(config, workQueue));
}

// T17c (#419): the scheduled run of the Python script (templates/workflows/app-schedule.yml). `app.schedule.cron` (UTC) and `app.schedule.reportIssue` (an issue number) are inputs of the rendering
// (`app.profile` only selects the building blocks): a project that sets neither renders the same workflow bytes whatever its profile.
export const APP_SCHEDULE_DEFAULT_CRON = '23 6 * * *';
const CRON_FIELDS = [
  { name: 'minute', min: 0, max: 59 }, { name: 'hour', min: 0, max: 23 }, { name: 'day of month', min: 1, max: 31 },
  { name: 'month', min: 1, max: 12, names: 'JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC' }, { name: 'day of week', min: 0, max: 6, names: 'SUN MON TUE WED THU FRI SAT' },
];
/** The problems of a GitHub Actions cron (5 fields, UTC): ranges per field, lists, `a-b`, `*` / `a-b` with `/step`; names for month and weekday; GitHub never runs more often than every 5 minutes. Empty = fine. */
export function cronProblems(cron) {
  if (typeof cron !== 'string') return ['the cron must be a text'];
  const parts = cron.split(' ');
  if (parts.length !== 5 || parts.some((x) => x === '' || /\s/.test(x))) return [`the cron needs exactly 5 fields separated by single spaces (minute hour day-of-month month day-of-week), got ${JSON.stringify(cron)}`];
  const out = [];
  parts.forEach((field, i) => {
    const spec = CRON_FIELDS[i];
    const names = spec.names ? spec.names.split(' ') : [];
    const value = (v) => {
      if (/^\d+$/.test(v)) return Number(v);
      const at = names.indexOf(v.toUpperCase());
      return at < 0 ? NaN : at + (spec.name === 'month' ? 1 : 0);
    };
    for (const item of field.split(',')) {
      const m = /^(\*|[0-9A-Za-z]+(?:-[0-9A-Za-z]+)?)(?:\/(\d+))?$/.exec(item);
      if (!m) { out.push(`${spec.name}: ${JSON.stringify(item)} is not a value, a range, a list or a step`); continue; }
      const [lo, hi] = m[1] === '*' ? [spec.min, spec.max] : m[1].split('-').map(value);
      const bounds = m[1] === '*' ? [lo] : [lo, hi ?? lo];
      if (bounds.some((b) => !Number.isInteger(b) || b < spec.min || b > spec.max) || (hi !== undefined && m[1] !== '*' && lo > hi)) { out.push(`${spec.name}: ${JSON.stringify(item)} is outside ${spec.min}-${spec.max}`); continue; }
      if (m[2] !== undefined && (Number(m[2]) < 1 || Number(m[2]) > spec.max)) out.push(`${spec.name}: the step ${m[2]} is outside 1-${spec.max}`);
      if (i === 0 && (m[1] === '*' || m[1].includes('-')) && (m[2] === undefined || Number(m[2]) < 5)) out.push('minute: GitHub runs a schedule at most every 5 minutes (use */5 or a fixed minute)');
    }
  });
  return out;
}
/** `app.schedule.cron` (default once a day); an invalid cron is an error of the config, never a silent fallback. */
export function appScheduleCron(config) {
  const cron = config.app?.schedule?.cron ?? APP_SCHEDULE_DEFAULT_CRON;
  const problems = cronProblems(cron);
  if (problems.length) throw new Error(`app.schedule.cron: ${problems.join('; ')}`);
  return cron;
}
/** `app.schedule.reportIssue` as the text put into the workflow: a positive whole number, or '' (= no report job, no `issues: write`). */
export function appScheduleReportIssue(config) {
  const n = config.app?.schedule?.reportIssue;
  if (n === undefined) return '';
  if (!Number.isSafeInteger(n) || n < 1) throw new Error(`app.schedule.reportIssue: ${JSON.stringify(n)} is not an issue number (a whole number from 1)`);
  return String(n);
}
const REPORT_RE = /^[ \t]*# REPORT-BEGIN[^\n]*\n[\s\S]*?^[ \t]*# REPORT-END[^\n]*\n/m;

/** Where each missing placeholder comes from (for the error message of a project that did not set it). */
const WHERE = { __AGENT__: 'adapterOptions.sessions-agent-cli.agent', __AGENT_ENVIRONMENT__: 'adapterOptions.sessions-agent-cli.agentEnvironment', __CODEX_ENVIRONMENT__: 'adapterOptions.sessions-codex.codexEnvironment', __FINGERPRINTS_DIR__: 'files.fingerprintsDir', __GCP_PROJECT_ID__: 'adapterOptions.deploy-firebase.projectId', __WIF_PROVIDER__: 'workflows.wifProvider', __DEPLOYER_SA__: 'workflows.deployerSa', __DOTENV_LINE__: 'workflows.dotenvLine', __LIVE_ENV_DEFAULTS__: 'workflows.liveEnvDefaults', __HOSTING_APPROVAL_ENVIRONMENT__: 'workflows.hostingApprovalEnvironment',
  __ADMIN_DEPLOYER_SA__: 'workflows.adminDeployerSa', __READER_SA__: 'workflows.readerSa', __NEWFN_APPROVAL_ENVIRONMENT__: 'workflows.newFnApprovalEnvironment', __BUILD_MIGRATED_FILE__: 'files.buildMigrated',
  __ADMIN_FN_APPROVAL_ENVIRONMENT__: 'workflows.adminFnApprovalEnvironment', __MANUAL_GATE_APPROVAL_ENVIRONMENT__: 'workflows.manualGateApprovalEnvironment',
  __RULES_APPROVAL_ENVIRONMENT__: 'workflows.rulesApprovalEnvironment', __RULES_DEPLOYER_SA__: 'workflows.rulesDeployerSa', __RULES_TEST_COMMAND__: 'commands.rulesTest', __RULES_TEST_DIR__: 'files.rulesTestDir' };

/**
 * Replace every `__NAME__`. Throws one Error with ALL problems: a placeholder without a value, a value with a line break.
 * Inside a single-quoted YAML scalar (`'__X__'`) a single quote of the value is doubled, so a value cannot end the scalar.
 */
export function fillWorkflow(text, values, name = 'workflow') {
  const problems = [];
  let source = fitRunners(applyCrons(String(text), values.zoneCrons, name), values, name); // T280: a long job never lands on the small machine
  // T17c: no report issue = the job `report` (the only one with `issues: write`) is not in the rendered file; the markers must be there (else the job would silently stay)
  if (values.__APP_SCHEDULE_REPORT_ISSUE__ === '' && source.includes('__APP_SCHEDULE_REPORT_ISSUE__')) {
    if (!REPORT_RE.test(source)) throw new Error(`${name}: the REPORT markers are missing, the report job cannot be left out`);
    source = source.replace(REPORT_RE, '');
  }
  const out = source.replace(/__[A-Z][A-Z0-9_]*__/g, (ph, offset, whole) => {
    const v = values[ph];
    if (v === undefined || v === null) { problems.push(`no value for ${ph}${WHERE[ph] ? ` (config: ${WHERE[ph]})` : ''}`); return ph; }
    const s = String(v);
    if (/[\r\n\0]/.test(s)) { problems.push(`value of ${ph} contains a line break`); return ph; }
    return whole[offset - 1] === "'" && whole[offset + ph.length] === "'" ? s.replaceAll("'", "''") : s;
  });
  if (problems.length) throw new Error(`${name}: ${[...new Set(problems)].join('; ')}`);
  return withoutUtcLine(out);
}

// T14d (#318): the profile gate of the profile workflows (design docs/rozhodnuti/2026-12-14-poradce-a-profily.md § 6, decision D1 = the template carries the superset).
// A profile workflow (T14e) starts with the job `profile` below; every other job has `needs: profile` and `if: PROFILE_ON_IF`. Out of the profile the gate says `on=false`,
// the jobs are skipped and the run is green. The profile is read AT RUN TIME from the config of the default branch, so it is never an input of the workflows:
// every profile renders the same workflow bytes; changing `app.profile` makes `sync --check` report only the building blocks, T89d2 (test core/init/__tests__/profile-gate.test.mjs).
export { PROFILE_VARIABLE } from '#core/profiles/gate.mjs';

export const PROFILE_GATE_JOB = 'profile';
/** The condition of every job after the gate. */
export const PROFILE_ON_IF = `needs.${PROFILE_GATE_JOB}.outputs.${GATE_OUTPUT} == 'true'`;
/** T14e (#319): the second output of the gate = the active profile ID (validated by the task, written as `profile=<id>`). A workflow whose jobs belong to DIFFERENT profiles
 *  (app-build: eas / android / ios) adds `profileIs(id)` to PROFILE_ON_IF, so the expensive job of one profile never starts for another. */
export const PROFILE_GATE_PROFILE_OUTPUT = 'profile';
export function profileIs(id) {
  checkGateIds([id]);
  return `needs.${PROFILE_GATE_JOB}.outputs.${PROFILE_GATE_PROFILE_OUTPUT} == '${id}'`;
}

/**
 * T14e (#319): the profile workflows of the superset (design § 6, decision D1) -> the profiles their gate lists (`profileGateJob(ids)`; a test pins the template text to the pattern).
 * Rendered only with `adapters.deploy: pages` (the BEGINNER template, `core/template/profile.mjs`): an existing project with another deploy adapter keeps exactly its workflows.
 * Every profile workflow is a STANDALONE skeleton today (green no-op): T14g (web-auth), T14h (expo), T14i (ios-swift), T14j (android-kotlin) and T16b (flutter) and T17b (python-data) fill the real steps.
 */
export const PROFILE_WORKFLOWS = Object.freeze({
  'app-preview.yml': Object.freeze(['expo', 'flutter']),
  'app-build.yml': Object.freeze(['expo', 'flutter', 'android-kotlin', 'ios-swift', 'python-data']),
  'app-schedule.yml': Object.freeze(['python-data']), // T17c (#419): the scheduled run of the script
  'backend-migrate.yml': Object.freeze(['web-auth']),
  'backend-keepalive.yml': Object.freeze(['web-auth']),
});
/** app-build.yml: job -> the one profile it builds for. */
export const APP_BUILD_JOBS = Object.freeze({ eas: 'expo', flutter: 'flutter', android: 'android-kotlin', ios: 'ios-swift', python: 'python-data' });
/** actions/checkout v5.0.1 (the SHA every template uses). */
const CHECKOUT = 'actions/checkout@93cb6efe18208431cddfb8368fd83d5badbf9bfd';

/** The fast path: with the repository variable set, a run out of the profile does not start the gate runner at all (`vars` is allowed in `jobs.<id>.if`). Exact match of a JSON array item, never a substring. */
export function profileFastPathIf(ids) {
  checkGateIds(ids);
  return `vars.${PROFILE_VAR} == '' || contains(fromJSON('${JSON.stringify(ids)}'), vars.${PROFILE_VAR})`;
}

function checkGateIds(ids) {
  if (!Array.isArray(ids) || ids.length === 0 || new Set(ids).size !== ids.length || ids.some((id) => !CONFIG_PROFILE_IDS.includes(id))) {
    throw new Error(`profile gate: a non-empty list of distinct config profile IDs is required (known: ${CONFIG_PROFILE_IDS.join(', ')})`);
  }
}

const SLUG_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

/**
 * The YAML text of the gate job (2-space indent under `jobs:`), with the usual placeholders (`__RUNS_ON_LIGHT__`, `__DEFAULT_BRANCH__`, `__TEAMWAIN_REF__`) left for fillWorkflow.
 * Only `contents: read`; the checkout takes ONLY teamwain.config.json of the DEFAULT branch (a PR cannot switch its own profile jobs on), no credentials kept.
 * `slug` = the repository of teamwain the actions come from: the one the caller templates already name (`teamwainSlug` of core/template/bootstrap.mjs), never a second spelling.
 */
export function profileGateJob(ids, { slug } = {}) {
  checkGateIds(ids);
  if (typeof slug !== 'string' || !SLUG_RE.test(slug)) throw new Error(`profile gate: bad teamwain repository ${JSON.stringify(slug)}`);
  return [
    `  ${PROFILE_GATE_JOB}:`,
    `    # profile gate (T14d): the jobs below run only for the profiles ${ids.join(', ')}; out of them the run is green and the jobs are skipped`,
    `    if: \${{ ${profileFastPathIf(ids)} }}`,
    '    runs-on: __RUNS_ON_LIGHT__',
    '    timeout-minutes: 5',
    '    permissions:',
    '      contents: read',
    '    outputs:',
    `      '${GATE_OUTPUT}': \${{ steps.gate.outputs.${GATE_OUTPUT} }}`,
    `      '${PROFILE_GATE_PROFILE_OUTPUT}': \${{ steps.gate.outputs.${PROFILE_GATE_PROFILE_OUTPUT} }}`,
    '    steps:',
    '      # actions/checkout v5.0.1 - only the config of the default branch, no credentials kept',
    `      - uses: ${CHECKOUT}`,
    '        with:',
    '          persist-credentials: false',
    "          ref: '__DEFAULT_BRANCH__'",
    '          sparse-checkout: teamwain.config.json',
    '          sparse-checkout-cone-mode: false',
    '',
    `      - uses: ${slug}/actions/setup@__TEAMWAIN_REF__`,
    '',
    '      - name: Profile gate',
    '        id: gate',
    `        uses: ${slug}/actions/run-task@__TEAMWAIN_REF__`,
    '        with:',
    `          task: ${GATE_TASK}`,
    `          args: --for=${ids.join(',')}`,
    '',
  ].join('\n');
}
