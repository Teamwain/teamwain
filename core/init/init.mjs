// core/init/init.mjs — `teamwain init`: config + rendered templates into a project. Never overwrites: one existing target = report + exit 1, nothing written.
import { NEW_PROJECT_RUNNERS } from '#core/runners/job-sizes.mjs';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { CONFIG_FILE, parseProjectConfig } from '#core/config/index.mjs';
import { TEAMWAIN_APP_ID } from '#core/connections/wizard-app.mjs';
import { SESSION_BOT_BY_ADAPTER } from '#core/dispatch/session-bots.mjs';
import { BEGINNER_REPO_REF } from '#core/github/ruleset.mjs';
import { DISPATCH_MODES } from '#core/dispatch/actions-config.mjs';
import { AI_MODES_ALL, AI_MODE_AUTOMATION, AI_MODE_CHAT_TASK, AI_WINDOW_FORMS, startOf, validTimezone, windowOfChoice } from '#core/dispatch/ai-mode.mjs';
import { realRoot, stateOf, isLink, writeSafe } from './fs-safe.mjs';
import { buildAdapterKnown, buildStarter } from '#core/build/starter.mjs';
import { ADAPTERS_DIR } from '#core/adapters/load.mjs';
import { SCHEMA_FILE } from '#core/config/index.mjs';
import { MANIFEST_FILE, manifestText, entryOf } from './manifest.mjs';
import { takeoverLost, takeoverLostText } from './takeover-state.mjs';
import { hasOwnInstructions } from './instructions.mjs';
import { TEMPLATES_DIR, TEAMWAIN_ROOT, buildPlan } from './plan.mjs';
import { defaultTeamwainDir } from './teamwain-dir.mjs';
import { REPO_REFS } from './workflows.mjs';
import { VARS_FILE, existingData } from './project.mjs';
import { buildContext } from '#core/templates/context.mjs';
import { chatLanguageProblem, renderChat } from './chat.mjs';
import { REVIEW_FILE, REVIEW_VAR } from './review-file.mjs';
import { STARTER_DIR, dispatchDataFor, starterFilesSection, withoutSecurityStarter } from './starter.mjs';
import { planAdoption } from '#core/template/adopt.mjs';
import { OPTIONS_KEY as ROUTINES_KEY, mergeRoutinesOptions, rolesOf, sharedRolesOf } from '#core/setup/routines.mjs';
import { COMMAND_KEYS, LOCK_FILE, PACKAGE_FILE, PACKAGE_MODES, lacksPackageJson, minimalLockfile, minimalPackageJson, missingScripts } from './node-project.mjs';
import { DEFAULT_LANGUAGE, languageProblem, pickLanguage, t, translator } from '#core/i18n/index.mjs';

export const defaultRef = () => `v${JSON.parse(readFileSync(join(TEAMWAIN_ROOT, 'package.json'), 'utf8')).version}`;

/** Placeholder values of the `firebase` adapter: the project edits them (public identifiers only, no secrets). */
const FIREBASE_STARTER = {
  adapterOptions: { 'deploy-firebase': { projectId: 'my-firebase-project', region: 'us-central1', discoveryTimeout: 300 } },
  files: { fingerprintsDir: 'docs/fingerprints', buildMigrated: 'ops/build-sa-migrated.json', rulesTestDir: 'test/rules' },
  commands: { rulesTest: 'npm run test:rules' },
  workflows: {
    wifProvider: 'projects/000000000000/locations/global/workloadIdentityPools/POOL/providers/PROVIDER', deployerSa: 'deployer@my-firebase-project.iam.gserviceaccount.com',
    dotenvLine: 'APP_ENV=production', liveEnvDefaults: 'ops/live-env-defaults.json', hostingApprovalEnvironment: 'hosting-rollback',
    adminDeployerSa: 'admin-deployer@my-firebase-project.iam.gserviceaccount.com', readerSa: 'reader@my-firebase-project.iam.gserviceaccount.com', newFnApprovalEnvironment: 'new-function-deploy', adminFnApprovalEnvironment: 'admin-deploy', manualGateApprovalEnvironment: 'manual-gate',
    rulesDeployerSa: 'rules-deployer@my-firebase-project.iam.gserviceaccount.com', rulesApprovalEnvironment: 'rules-deploy',
  },
};

/** Placeholder values of the `codex` sessions adapter (T3a): the self-hosted variant (codexHome). The hosted variant (T29b: runsOn a hosted label, NO codexHome, login in the secret CODEX_AUTH_JSON via codex-login.yml) is chosen by editing these two options; the `attention` line names it. The project edits them (names / paths only, no secrets). The model names are deliberately NOT real: the project picks them (docs/adaptery.md). */
const CODEX_STARTER = {
  adapterOptions: { 'sessions-codex': { mode: 'action', auth: 'chatgpt', codexEnvironment: 'codex-session', codexHome: '/var/lib/teamwain-codex/home', runsOn: ['self-hosted', 'Linux'], models: { small: 'SET-SMALL-MODEL', medium: 'SET-MEDIUM-MODEL', large: 'SET-LARGE-MODEL' } } },
};
/** Agents of the `agent-cli` sessions adapter (with PLANNED_AGENTS the same list as adapters/sessions-agent-cli/lib/constants.mjs AGENT_NAMES; a test pins the equality - core never imports an adapter). */
export const SESSION_AGENTS = ['codex', 'opencode', 'gemini', 'aider'];
/** T256: being prepared. `init --agent` takes it, the wizard (core/setup) does not offer it. */
export const PLANNED_AGENTS = ['muse'];
/** Placeholder values of the `agent-cli` sessions adapter (T5b): the project edits them (names / paths / exact versions only, no secrets). Version and model names are deliberately NOT real. */
const AGENT_CLI_STARTER = (agent) => ({
  adapterOptions: { 'sessions-agent-cli': { agent, auth: 'api-key', agentEnvironment: 'agent-session', ...(agent === 'codex' || agent === 'muse' ? {} : { agentVersion: '0.0.0' }), ...(agent === 'codex' ? {} : { apiKeyEnv: { gemini: 'GEMINI_API_KEY', muse: 'META_API_KEY' }[agent] ?? 'SET_API_KEY_VARIABLE' }), models: { small: 'SET-SMALL-MODEL', medium: 'SET-MEDIUM-MODEL', large: 'SET-LARGE-MODEL' } } },
});
/** Placeholders of the `github-copilot` sessions adapter (T5a): names only; model names are project data, empty = Copilot default. */
const COPILOT_STARTER = { adapterOptions: { 'sessions-github-copilot': { assignTokenEnv: 'COPILOT_ASSIGN_TOKEN', models: {} } } };
/** Placeholders of the `command` deploy adapter (T5d): the project edits them (argv words / variable and secret NAMES only, never a token). `SET-` / `SET_` marks what must be replaced (doctor refuses it). */
const COMMAND_STARTER = { adapterOptions: { 'deploy-command': { deployCommand: ['SET-DEPLOY-PROGRAM'], tokenEnv: 'SET_TOKEN_VARIABLE', tokenSecret: 'DEPLOY_TOKEN', environment: 'deploy-command' } } };
export const DEPLOY_CHOICES = ['none', 'firebase', 'command', 'pages'];
export const SESSIONS_CHOICES = ['none', 'claude-routines', 'codex', 'copilot', 'github-copilot', 'agent-cli'];
/** `--sessions copilot` is the short form of the adapter name `github-copilot`. */
export const sessionsAdapterName = (s) => (s === 'copilot' ? 'github-copilot' : s);

/** Notify adapters `init` can switch on (T5c); `console` is the default and needs nothing (a channel with its own secrets other than a webhook is set by editing the config). */
/** T6b: further notify channels = the installed `adapters/notify-<name>` (core knows none by name); their options are only NAMES of environment variables, taken from the schema defaults. */
const NOTIFY_BUILTIN = ['console', 'webhook'];
export const notifyChannels = (dir = ADAPTERS_DIR) => (existsSync(dir) ? readdirSync(dir).filter((d) => /^notify-[a-z0-9-]+$/.test(d)).map((d) => d.slice(7)).filter((n) => !NOTIFY_BUILTIN.includes(n)).sort() : []);
export const NOTIFY_CHOICES = [...NOTIFY_BUILTIN, ...notifyChannels()];
/** `adapterOptions` of a notify channel: every `*Env` property of the schema that has a default (a NAME of a variable, never a value). `{}` when the channel has none. */
export function notifyStarter(name, schemaFile = SCHEMA_FILE) {
  const props = JSON.parse(readFileSync(schemaFile, 'utf8')).properties?.adapterOptions?.properties?.[`notify-${name}`]?.properties ?? {};
  const names = Object.fromEntries(Object.entries(props).filter(([k, v]) => /Env$/.test(k) && typeof v.default === 'string').map(([k, v]) => [k, v.default]));
  return Object.keys(names).length ? { adapterOptions: { [`notify-${name}`]: names } } : { adapterOptions: {} };
}
/** Formats of the `webhook` notify adapter (the same list as adapters/notify-webhook/lib/constants.mjs FORMATS; a test pins the equality - core never imports an adapter here). */
export const WEBHOOK_FORMATS = ['slack', 'discord', 'teams', 'json'];

/** The new config (object) from the example file; `repo` is `owner/name`. */
export function starterConfig({ repo, owner, language, deploy, agent, sessionAgent, server, runners, sessions, releaseTimer, pulse, notify, format, build, dispatch, actors, commands, repoRef, aiMode, aiWindow, timezone, isPrivate, officeActions }, templatesDir = TEMPLATES_DIR) {
  const cfg = JSON.parse(readFileSync(join(templatesDir, 'teamwain.config.example.json'), 'utf8'));
  cfg.project.repo = repo;
  cfg.project.language = language ?? DEFAULT_LANGUAGE; // T7c: always explicit (an unset language of an existing config means `cs`)
  cfg.runners = { ...NEW_PROJECT_RUNNERS }; // T280: short jobs on the small machine (an existing config keeps what it has)
  cfg.files = starterFilesSection(); // T6e: the starter data files (templates/starter) are named in the config, `init` writes them
  cfg.plan = { first: true }; // T102 (#1197): a NEW project builds only from a plan a person confirmed (an existing config without the key works as before)
  cfg.updates = { autoMerge: 'on' }; // T74e: a NEW project merges the pin updates by itself (an existing config without the key stays off)
  cfg.trust.actors = [...new Set([owner ?? repo.split('/')[0], ...(actors ?? [])])]; // T6b: the owner first, then the other approvers
  cfg.adapters.deploy = deploy;
  if (typeof isPrivate === 'boolean') cfg.project.private = isPrivate; // T69a: the visibility `setup` read from GitHub (the cost estimate of `doctor`); not given = the key stays out (unknown)
  if (officeActions === true && isPrivate === true) cfg.office = { actions: true }; // T144 (#1312): only where GitHub said "private"; anything else = no key, as before
  if (agent) cfg.agent = agent; // only when asked for: the default (`claude`) stays out of the short file
  if (timezone) cfg.project.timezone = timezone; // T50g: the time zone of the person (the window of the hourly task is counted in it); not given = the example's `UTC`
  if (aiMode === AI_MODE_CHAT_TASK) cfg.ai = { mode: aiMode, ...(aiWindow ? { window: windowOfChoice(aiWindow) } : {}) }; // T50g: `ai.window` only with the chat task and only when chosen (no value = `always`, the old behaviour); T50e (#533): `routines-api` / nothing stays out of the short file
  if (aiMode === AI_MODE_CHAT_TASK && repoRef === BEGINNER_REPO_REF) cfg.trust.approvalAppId = TEAMWAIN_APP_ID; // T156: only a project the wizard makes (`repoRef` = the template repository) has the page with the button "approve"; `actors` still decide who may
  if (startOf(aiMode)) cfg.ai = { mode: aiMode }; // T83b: nothing of ours starts the AI; `withoutStarter` already dropped the adapter and the Dispatcher
  if (dispatch) cfg.dispatch = { mode: dispatch }; // T6c: who starts the Dispatcher tick (actions | server | manual); `server` also writes the `server` section
  if (server || dispatch === 'server') cfg.server = {}; // `--server`: render the Dispatcher server templates (all values default, see schemas/teamwain.config.schema.json)
  if (runners) cfg.servers = { runnerPool: {}, ctlRunner: {} }; // `runners`: render the server templates of the self-hosted runners (T4a; defaults in the schema)
  // T4b: the release-train timer / the pulse probe run the code of the Dispatcher snapshot, so either one also writes the `server` section (all defaults); the timer starts switched OFF (`enabled: false` = the crons stay).
  if (releaseTimer || pulse) { cfg.server ??= {}; cfg.servers = { ...(cfg.servers ?? {}), ...(releaseTimer ? { releaseTimer: { enabled: false } } : {}), ...(pulse ? { pulse: {} } : {}) }; }
  sessions = sessionsAdapterName(sessions);
  if (sessions) cfg.adapters.sessions = sessions;
  if (SESSION_BOT_BY_ADAPTER[sessions]) cfg.trust.sessionBots = [...SESSION_BOT_BY_ADAPTER[sessions]]; // T5a2: the bot that publishes the REPORT counts as the REPORT only, never as an actor
  if (aiMode === AI_MODE_AUTOMATION) cfg.trust.sessionBots = [...SESSION_BOT_BY_ADAPTER['github-copilot']]; // T83b: Copilot opens the PR under the same bot (not tried live)
  if (sessions === 'github-copilot') cfg.adapterOptions = { ...cfg.adapterOptions, ...COPILOT_STARTER.adapterOptions };
  if (sessions === 'codex') cfg.adapterOptions = { ...cfg.adapterOptions, ...CODEX_STARTER.adapterOptions };
  // T9f: the role map (role -> NAMES of the variables with the routine id and token) for every routine of the starter dispatch data; no values, no `TEAMWAIN_` prefix (the Dispatcher refuses it)
  const starterDispatch = sessions === 'claude-routines' ? JSON.parse(readFileSync(join(templatesDir, STARTER_DIR, 'dispatch.json'), 'utf8')) : null;
  if (sessions === 'claude-routines') cfg.adapterOptions = { ...cfg.adapterOptions, [ROUTINES_KEY]: mergeRoutinesOptions(cfg.adapterOptions?.[ROUTINES_KEY], rolesOf(starterDispatch), sharedRolesOf(starterDispatch)) };
  if (sessions === 'agent-cli') cfg.adapterOptions = { ...cfg.adapterOptions, ...AGENT_CLI_STARTER(sessionAgent).adapterOptions };
  if (deploy === 'command') cfg.adapterOptions = { ...cfg.adapterOptions, ...COMMAND_STARTER.adapterOptions };
  if (notify) cfg.adapters.notify = notify;
  if (build) { cfg.adapters.build = build; cfg.adapterOptions = { ...cfg.adapterOptions, ...buildStarter(build).adapterOptions }; } // T5e: placeholders from adapters/build-<name>/starter.json
  if (notify && !NOTIFY_BUILTIN.includes(notify)) cfg.adapterOptions = { ...cfg.adapterOptions, ...notifyStarter(notify).adapterOptions }; // T6b: a channel adapter: only the variable NAMES
  if (notify === 'webhook') cfg.adapterOptions = { ...cfg.adapterOptions, 'notify-webhook': { urlEnv: 'NOTIFY_WEBHOOK_URL', format } };
  if (deploy === 'firebase') {
    cfg.adapterOptions = { ...cfg.adapterOptions, ...FIREBASE_STARTER.adapterOptions };
    cfg.files = { ...cfg.files, ...FIREBASE_STARTER.files };
    cfg.commands = { ...cfg.commands, ...FIREBASE_STARTER.commands };
    cfg.workflows = { ...cfg.workflows, ...FIREBASE_STARTER.workflows };
  }
  if (repoRef) cfg.workflows = { ...cfg.workflows, repoRef }; // T10b (#252): the workflows name no repository (`${{ github.repository }}`), so a template repository can carry them
  if (commands && Object.keys(commands).length) cfg.commands = { ...cfg.commands, ...commands }; // T9e: the commands of a project with another stack (given by the person) win over every starter
  return cfg;
}

/** T9e: `packageJson` = `create` | `own`; `commands` only with `own` (another stack: the person names install / build / check / checkFull). @returns {string|null} an error text */
export function packageOptionsProblem(o) {
  if (o.packageJson !== undefined && !PACKAGE_MODES.includes(o.packageJson)) return `--package-json must be ${PACKAGE_MODES.map((x) => `"${x}"`).join(' or ')}, got ${JSON.stringify(o.packageJson)}`;
  const bad = Object.keys(o.commands ?? {}).filter((k) => !COMMAND_KEYS.includes(k) || typeof o.commands[k] !== 'string' || !o.commands[k].trim());
  if (bad.length) return `commands: ${bad.join(', ')} must be one of ${COMMAND_KEYS.join('|')} with a non-empty command`;
  if (o.packageJson === 'own' && !COMMAND_KEYS.every((k) => o.commands?.[k])) return `--package-json own needs the commands ${COMMAND_KEYS.join(', ')} (your own stack: what runs install, build, the fast check and the full check)`;
  if (o.packageJson !== 'own' && Object.keys(o.commands ?? {}).length) return 'commands are only valid with --package-json own';
  return null;
}

/** T9e: the package.json / lockfile targets of `create` (only what is MISSING; the manifest does not carry them: they are the project's own files). @returns {{ files: object[], kept: string[], created: boolean }} */
function packageTargets(root, o) {
  if (o.packageJson !== 'create') return { files: [], kept: [], created: false };
  if (!lacksPackageJson(root)) return { files: [], kept: [PACKAGE_FILE], created: false }; // an existing package.json is never overwritten
  const files = [{ path: PACKAGE_FILE, text: minimalPackageJson(o.repo), mode: 0o644 }];
  if (stateOf(root, LOCK_FILE) === 'missing') files.push({ path: LOCK_FILE, text: minimalLockfile(o.repo), mode: 0o644 });
  return { files, kept: [], created: true };
}

/**
 * T83b (#1147): the options of `init` for a mode in which nothing of ours starts the AI: no session adapter and no Dispatcher, so no key. `run: actions` is only the default answer of the setup, so it is
 * dropped; a server the person really asked for is refused, and so is Copilot in a public project (GitHub has no automations there).
 * @returns {{ options: object } | { problem: string }}
 */
export function withoutStarter(o) {
  const start = startOf(o.aiMode);
  if (!start) return { options: o };
  const sessions = sessionsAdapterName(o.sessions ?? 'none');
  if (sessions !== 'none' && sessions !== start.sessions) return { problem: `aiMode "${o.aiMode}" is for --sessions ${start.sessions}, got ${JSON.stringify(o.sessions)}` };
  if (o.server || o.releaseTimer || o.pulse || o.dispatch === 'server') return { problem: `aiMode "${o.aiMode}" needs no server: leave out --server / --dispatch server / --release-timer / --pulse` };
  if (o.aiMode === AI_MODE_AUTOMATION && o.isPrivate === false) return { problem: t('setup.startMode.publicProject', { repo: o.repo }, o.language ?? DEFAULT_LANGUAGE) };
  return { options: { ...o, sessions: 'none', dispatch: undefined } };
}

/** T74g (#881): the time zone of this computer, for `teamwain init` without `--timezone`; undefined (= the `UTC` of the example) when the runtime does not know it. Only the CLI asks: `setup --ci` runs on a machine of GitHub, its zone says nothing about the person. */
export function computerTimezone() {
  const zone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
  return validTimezone(zone) ? zone : undefined;
}

/**
 * @param {{ dir: string, language?: 'en'|'cs', chat?: boolean, chatLanguage?: string, repo?: string, owner?: string, deploy?: 'none'|'firebase', agent?: 'claude'|'agents-md'|'both', sessions?: 'none'|'claude-routines'|'codex'|'copilot'|'github-copilot', server?: boolean, runners?: boolean, releaseTimer?: boolean, pulse?: boolean, timezone?: string, teamwainDir?: string, ref?: string, app?: { profile?: string }, dryRun?: boolean }} o
 * @returns {{ code: number, lines: string[] }} exit code (0 ok, 1 conflict, 2 input / render problem) and the report
 */
export function runInit(o) {
  const lines = [];
  const fail = (code, ...msgs) => ({ code, lines: [...lines, ...msgs] });
  const deploy = o.deploy ?? 'none';
  const language = o.language ?? DEFAULT_LANGUAGE;
  if (languageProblem(language)) return fail(2, `--${languageProblem(language)}`);
  if (!DEPLOY_CHOICES.includes(deploy)) return fail(2, `--adapter-deploy must be "firebase", "command", "pages" or "none", got ${JSON.stringify(deploy)}`);
  // `--agent` names the instruction files (claude | agents-md | both); with `--sessions agent-cli` it may instead name the AGENT that does the work (the two value sets do not overlap)
  const sessionAgent = [...SESSION_AGENTS, ...PLANNED_AGENTS].includes(o.agent) ? o.agent : undefined;
  if (sessionAgent && o.sessions !== 'agent-cli') return fail(2, `--agent ${sessionAgent} is only valid with --sessions agent-cli`);
  if (o.sessions === 'agent-cli' && !sessionAgent) return fail(2, `--sessions agent-cli needs --agent ${SESSION_AGENTS.join('|')}, got ${JSON.stringify(o.agent)}`);
  const instrAgent = sessionAgent ? undefined : o.agent;
  if (instrAgent !== undefined && !['claude', 'agents-md', 'both'].includes(instrAgent)) return fail(2, `--agent must be "claude", "agents-md" or "both", got ${JSON.stringify(o.agent)}`);
  if (o.sessions !== undefined && !SESSIONS_CHOICES.includes(o.sessions)) return fail(2, `--sessions must be ${SESSIONS_CHOICES.map((x) => `"${x}"`).join(', ')}, got ${JSON.stringify(o.sessions)}`);
  if (o.notify !== undefined && !NOTIFY_CHOICES.includes(o.notify)) return fail(2, `--notify must be ${NOTIFY_CHOICES.map((x) => `"${x}"`).join(', ')}, got ${JSON.stringify(o.notify)}`);
  if (o.notify === 'webhook' && !WEBHOOK_FORMATS.includes(o.format)) return fail(2, `--notify webhook needs --format ${WEBHOOK_FORMATS.join('|')}, got ${JSON.stringify(o.format)}`);
  if (o.format !== undefined && o.notify !== 'webhook') return fail(2, '--format is only valid with --notify webhook');
  if (o.build !== undefined && !buildAdapterKnown(o.build)) return fail(2, `--build must name an adapter in adapters/build-<name> (not "none"), got ${JSON.stringify(o.build)}`);
  if (o.dispatch !== undefined && !DISPATCH_MODES.includes(o.dispatch)) return fail(2, `--dispatch must be ${DISPATCH_MODES.map((x) => `"${x}"`).join(', ')}, got ${JSON.stringify(o.dispatch)}`);
  if (o.dispatch === 'actions' && (o.server || o.releaseTimer || o.pulse)) return fail(2, `--dispatch actions and --server / --release-timer / --pulse together (they write the \`server\` section): the server templates and a tick without a server exclude each other (doctor: dispatch-mode)`);
  if (o.aiMode !== undefined && !AI_MODES_ALL.includes(o.aiMode)) return fail(2, `aiMode must be ${AI_MODES_ALL.map((x) => `"${x}"`).join(' or ')}, got ${JSON.stringify(o.aiMode)}`);
  if (o.aiWindow !== undefined && (!windowOfChoice(o.aiWindow) || o.aiMode !== AI_MODE_CHAT_TASK)) return fail(2, `aiWindow must be ${AI_WINDOW_FORMS.map((x) => `"${x}"`).join(' or ')} and needs aiMode "chat-task", got ${JSON.stringify(o.aiWindow)}`);
  const starter = withoutStarter(o);
  if (starter.problem) return fail(2, starter.problem);
  o = starter.options;
  if (o.timezone !== undefined && !validTimezone(o.timezone)) return fail(2, `--timezone must be a time zone name known to the runtime (e.g. "Europe/Prague"), got ${JSON.stringify(o.timezone)}`);
  if (o.chatLanguage !== undefined && !o.chat) return fail(2, '--chat-language is only valid with --chat');
  if (o.chat && o.chatLanguage !== undefined && chatLanguageProblem(o.chatLanguage)) return fail(2, chatLanguageProblem(o.chatLanguage));
  if (o.repoRef !== undefined && !Object.hasOwn(REPO_REFS, o.repoRef)) return fail(2, `repoRef must be one of ${Object.keys(REPO_REFS).join('|')}, got ${JSON.stringify(o.repoRef)}`);
  const pkgProblem = packageOptionsProblem(o);
  if (pkgProblem) return fail(2, pkgProblem);
  if (!o.repo) return fail(2, '--repo owner/name is required (it goes into every rendered file)');
  const cfgArgs = { repo: o.repo, owner: o.owner, language, deploy, agent: instrAgent, sessionAgent, server: o.server, runners: o.runners, sessions: o.sessions, releaseTimer: o.releaseTimer, pulse: o.pulse, notify: o.notify, format: o.format, build: o.build, dispatch: o.dispatch, actors: o.actors, commands: o.commands, repoRef: o.repoRef, aiMode: o.aiMode, aiWindow: o.aiWindow, timezone: o.timezone, isPrivate: o.isPrivate, officeActions: o.officeActions };
  let root;
  let config;
  let written;
  try {
    root = realRoot(o.dir);
    const lost = takeoverLost(root);
    if (lost) return fail(2, takeoverLostText(language, lost));
    written = starterConfig(cfgArgs);
    if (planAdoption(root).adopt) withoutSecurityStarter(written); // T88e: only a new project gets the security checks
    config = parseProjectConfig(structuredClone(written)); // validates (defaults filled in for the render only; the file written below is the short one)
  } catch (e) { return fail(2, e.message); }
  const teamwainDir = o.teamwainDir ?? defaultTeamwainDir(o.sessions, o.aiMode);
  const ref = o.ref ?? defaultRef();
  const planVars = { teamwainDir, [REVIEW_VAR]: REVIEW_FILE }; // T37: a new project gets the review checklist (REVIEW.md) and the routines that read it
  // T74h: a project from the template repository (`repoRef`) has the data of the template, not its own: `init` records the crons of the template there (see projectCrons).
  const data = config.workflows?.repoRef === undefined ? existingData(root, config, { newConfig: true }) : {};
  // T89d2: `app` = the profile the caller writes into the config right after (`stagedInit`); the plan must know it now, or the first `sync` would differ. Never written here.
  const plan = buildPlan(o.app ? { ...config, app: o.app } : config, { vars: planVars, ref, ...data, dispatch: dispatchDataFor(root, config, TEMPLATES_DIR) });
  if (plan.missing.length || plan.errors.length) return fail(2, ...plan.missing.map((m) => `missing template variable: ${m}`), ...plan.errors);
  // T6e: a starter data file that already exists is the project's own data: kept (not a conflict, not in the manifest).
  let kept;
  try { kept = plan.files.filter((f) => f.starter && stateOf(root, f.path) === 'file').map((f) => f.path); } catch (e) { return fail(2, e.message); }
  try { kept.push(...plan.files.filter((f) => f.keepExisting && ((f.handover && isLink(root, f.path)) || stateOf(root, f.path) === 'file')).map((f) => f.path)); } catch (e) { return fail(2, e.message); } // T74a: the project's own Dependabot config stays
  plan.files = plan.files.filter((f) => !kept.includes(f.path));
  // T91: no CLAUDE.md next to the project's own AGENTS.md / .claude/CLAUDE.md (it would switch them off).
  try {
    if (hasOwnInstructions(root, { recorded: {}, own: new Set(), planFiles: plan.files })) plan.files = plan.files.filter((f) => !f.handover || stateOf(root, f.path) === 'file');
  } catch (e) { return fail(2, e.message); }
  // T3b: the Chat layer files (instructions + playbooks) are written next to the rest but are NOT part of the manifest / `sync` plan (documentation, not rendered project rules).
  const chat = o.chat ? renderChat(buildContext(config, { vars: planVars }).context, { language: o.chatLanguage, lang: pickLanguage({ config }) }) : { files: [], errors: [] };
  if (chat.errors.length) return fail(2, ...chat.errors);
  // T9e: a project without package.json gets the minimal one (+ lockfile) so `npm ci` and the placeholder scripts work; an existing file is NEVER touched (it is `kept`).
  let pkg;
  try { pkg = packageTargets(root, o); } catch (e) { return fail(2, e.message); }
  kept.push(...pkg.kept);
  const targets = [
    { path: CONFIG_FILE, text: `${JSON.stringify(written, null, 2)}\n`, mode: 0o644 },
    { path: VARS_FILE, text: `${JSON.stringify({ schemaVersion: 1, vars: planVars }, null, 2)}\n`, mode: 0o644 },
    ...plan.files,
    ...chat.files,
    ...pkg.files,
  ];
  let conflicts;
  try { conflicts = targets.filter((t) => stateOf(root, t.path) === 'file').map((t) => t.path); if (stateOf(root, MANIFEST_FILE) === 'file') conflicts.push(MANIFEST_FILE); } catch (e) { return fail(2, e.message); }
  if (conflicts.length) { const tr = translator(language); return fail(1, ...conflicts.map((p) => tr('cli.init.conflict', { path: p })), tr('cli.init.nothingWritten')); }
  // T94h1: every target was missing (checked above), so Teamwain is certainly the one who writes it. Only the workflows of a template repository (`repoRef`) are there already: `setup --ci` runs this in a copy without them.
  const wrote = (path) => (o.repoRef === undefined || !path.startsWith('.github/workflows/') ? true : undefined);
  const extras = [...targets.filter((f) => !plan.files.includes(f)), ...(o.app ? [{ path: CONFIG_FILE, text: `${JSON.stringify({ ...written, app: o.app }, null, 2)}\n` }] : [])]; // `app`: the settings as the caller completes them
  const manifest = manifestText(ref, Object.fromEntries(plan.files.map((f) => [f.path, entryOf(f.text, wrote(f.path))])), [], Object.fromEntries(extras.map((f) => [f.path, entryOf(f.text, true)])));
  const tr = translator(language);
  const agentPart = instrAgent ? tr('cli.init.agentPart', { agent: instrAgent }) : '';
  lines.push(tr(o.dryRun ? 'cli.init.headerDry' : 'cli.init.header', { root, deploy, agent: agentPart, ref }));
  lines.push(`  ${tr('init.languageNote', { language, configFile: CONFIG_FILE })}`);
  lines.push(`  ${tr('cli.init.timezone', { timezone: config.project.timezone, configFile: CONFIG_FILE })}`);
  if (o.aiMode === AI_MODE_AUTOMATION && typeof o.isPrivate !== 'boolean') lines.push(`  ${t('setup.startMode.uncheckedVisibility', { repo: o.repo }, language)}`); // T83b: `false` was refused above
  for (const f of [...targets, { path: MANIFEST_FILE }]) lines.push(tr(o.dryRun ? 'cli.init.wouldCreate' : 'cli.init.create', { path: f.path }));
  for (const p of kept) lines.push(tr('cli.init.keep', { path: p }));
  if (o.dryRun) return { code: 0, lines };
  try {
    for (const f of targets) writeSafe(root, f.path, f.text, { mode: f.mode });
    writeSafe(root, MANIFEST_FILE, manifest);
  } catch (e) { return fail(2, e.message); }
  const vars = { configFile: CONFIG_FILE };
  lines.push(tr('cli.init.next', vars));
  if (o.chat) lines.push(tr('cli.init.chat'));
  if (pkg.created) lines.push(tr('cli.init.attention.packageCreated'));
  const lacking = missingScripts(root, config.commands);
  if (lacking.length) lines.push(tr('cli.init.attention.scripts', { scripts: lacking.join(', ') }));
  if (o.dispatch === 'actions') lines.push(tr('cli.init.attention.dispatchActions'));
  if (o.dispatch === 'server') lines.push(tr('cli.init.attention.dispatchServer'));
  if (deploy === 'firebase') lines.push(tr('cli.init.attention.firebase', vars));
  if (deploy === 'command') lines.push(tr('cli.init.attention.command', vars));
  if (deploy === 'pages') lines.push(tr('cli.init.attention.pages', { ...vars, settings: `https://github.com/${o.repo ?? config.project.repo}/settings/pages` })); // T10d
  if (o.sessions === 'codex') lines.push(tr('cli.init.attention.codex', vars));
  if (o.sessions === 'claude-routines') lines.push(tr('cli.init.attention.routines', vars));
  if (o.sessions === 'agent-cli') lines.push(tr('cli.init.attention.agentCli', { ...vars, agentExtra: ['codex', 'muse'].includes(sessionAgent) ? '' : tr('cli.init.attention.agentCliExtra') }));
  if (PLANNED_AGENTS.includes(sessionAgent)) lines.push(tr('cli.init.attention.agentCliSoon'));
  if (o.build) lines.push(tr('cli.init.attention.build', { ...vars, build: o.build }));
  if (o.notify === 'webhook') lines.push(tr('cli.init.attention.webhook', { format: o.format }));
  if (sessionsAdapterName(o.sessions) === 'github-copilot') lines.push(tr('cli.init.attention.copilot'));
  return { code: 0, lines, files: [...targets.map((t) => t.path), MANIFEST_FILE] };
}
