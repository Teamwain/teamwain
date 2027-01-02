// core/doctor/checks-sessions.mjs — the `codex` sessions adapter (T3a2): offline settings checks and the online "public repository" warning. No adapter code is imported
// except its constants (tiers, hosted-runner pattern); the checks read the RAW adapterOptions so that every problem is reported, not only the first one the adapter would throw.
// Messages carry option keys only, never a value.
import { AUTH_SECRET_NAME, ENV_NAME_RE, HOSTED_RUNNER_RE, OPTIONS_KEY, TIERS } from '#adapters/sessions-codex/lib/constants.mjs';
import { readOptions } from '#adapters/sessions-codex/lib/options.mjs';
import { AGENTS, AGENT_NAMES, isPlanned, ENDPOINT_AGENTS, FORBIDDEN_KEY_ENV_RE, OPTIONS_KEY as AGENT_CLI_KEY, VERSION_RE, parseEndpoint } from '#adapters/sessions-agent-cli/lib/constants.mjs';
import { GLOBAL_LOCATION, GOOGLE_CLOUD_AGENTS, GOOGLE_CLOUD_AUTH, googleCloudProblems } from '#adapters/sessions-agent-cli/lib/google-cloud.mjs';
import { rolesKeptAway } from '#adapters/sessions-agent-cli/lib/planned.mjs';
import { storedLoginRefused } from '#adapters/sessions-agent-cli/lib/stored-login.mjs';
import { authFindings } from '#adapters/sessions-codex/lib/auth-secret.mjs';
import { loadProjectFile } from '#core/config/index.mjs';
import { forbiddenEnvName, rolesOf, sharedRolesOf } from '#core/setup/routines.mjs';
import { error, info, warn } from './finding.mjs';
import { trOf } from './msg.mjs';
import { named, nameOnly, usesAi } from './account-name.mjs';

const usesCodex = (config) => config?.adapters?.sessions === 'codex';
const optionsOf = (config) => { const o = config.adapterOptions?.[OPTIONS_KEY]; return o && typeof o === 'object' && !Array.isArray(o) ? o : {}; };
/** Mode `mention` starts no workflow, so the runner / environment / models of the workflow are not needed there (same condition as readOptions). */
const isAction = (o) => (o.mode ?? 'action') === 'action';
const chatgpt = (o) => (o.auth ?? 'chatgpt') === 'chatgpt';
/** T59S: what only the administrator of the server can see to; the session itself refuses to start without it. */
const serverNeeds = (runsOn, t, at) => ([].concat(runsOn).includes('self-hosted') ? [info('sessions-own-server', t('doctor.agentCli.ownServer', { at }))] : []);

/** (b) auth chatgpt without a self-hosted runner, (c) empty codexEnvironment, (d) a model tier without a model. */
export function checkSessionsCodex(facts) {
  if (!usesCodex(facts.config)) return []; // T9g (#246): `checkSessionsRoutines` has its own slot in CHECKS (the T9f detour through this function is gone)
  const { config } = facts;
  const t = trOf(facts);
  const o = optionsOf(config);
  if (!isAction(o)) return [];
  const out = [];
  const runsOn = o.runsOn ?? (chatgpt(o) ? ['self-hosted', 'Linux'] : 'ubuntu-24.04');
  const labels = Array.isArray(runsOn) ? runsOn : [runsOn];
  // T29b: ChatGPT login has two stores - a self-hosted runner with a persistent codexHome, or a HOSTED runner with auth.json in the secret CODEX_AUTH_JSON (no codexHome). A mix or neither is an error.
  const selfHosted = labels.includes('self-hosted');
  const hosted = labels.some((l) => HOSTED_RUNNER_RE.test(String(l)));
  if (chatgpt(o) && selfHosted === hosted) out.push(error('sessions-codex-runner', t('doctor.codex.runner', { at: `adapterOptions.${OPTIONS_KEY}` })));
  else if (chatgpt(o) && hosted && typeof o.codexHome === 'string' && o.codexHome !== '') out.push(error('sessions-codex-home', t('doctor.codex.hostedHome', { at: `adapterOptions.${OPTIONS_KEY}` })));
  if (typeof o.codexEnvironment !== 'string' || o.codexEnvironment === '') out.push(error('sessions-codex-environment', t('doctor.codex.environment', { at: `adapterOptions.${OPTIONS_KEY}` })));
  const models = o.models && typeof o.models === 'object' && !Array.isArray(o.models) ? o.models : {};
  const missing = TIERS.filter((t) => typeof models[t] !== 'string' || models[t] === '');
  if (missing.length) out.push(error('sessions-codex-models', t('doctor.codex.models', { at: `adapterOptions.${OPTIONS_KEY}`, tiers: missing.join(', ') })));
  if (!out.length) out.push(...serverNeeds(labels, t, `adapterOptions.${OPTIONS_KEY}`));
  return out;
}

/** (a) online: `auth: chatgpt` on a PUBLIC repository (OpenAI advises against ChatGPT auth in CI for public / open-source repos). `gh` = the read-only client of online.mjs. */
export async function checkPublicRepo(gh, facts) {
  const { config } = facts;
  const t = trOf(facts);
  if (!usesAi(facts, 'codex')) return []; // T258: also an account of the Dispatcher
  const o = optionsOf(config);
  if (!isAction(o) || !chatgpt(o)) return [];
  const repo = config.project.repo;
  let data;
  try { data = await gh.call('GET', `/repos/${repo}`); } catch (e) { return named(facts, 'codex', [warn('online-sessions-codex-public', t('doctor.codex.repoUnreadable', { status: e?.status ?? String(e?.message ?? e).slice(0, 60) }))]); }
  if (data?.private === false) return named(facts, 'codex', [warn('online-sessions-codex-public', t('doctor.codex.public', { repo }))]);
  return [];
}

/**
 * T29b (online): the hosted ChatGPT login lives in an ENVIRONMENT secret. Names of the environment secrets (never a value) go to `authFindings` (missing CODEX_AUTH_JSON = error, missing CODEX_SECRETS_TOKEN = warning);
 * the age is the `updated_at` of CODEX_AUTH_JSON (the secret is written only at login and after a renewal, so it tracks the last renewal; a value cannot be read). Not hosted / not chatgpt = nothing.
 */
export async function checkCodexAuthOnline(gh, facts) {
  const { config } = facts;
  const t = trOf(facts);
  if (!usesAi(facts, 'codex')) return [];
  let options;
  try { options = readOptions({ config }); } catch { return []; } // an invalid option is reported by the offline checks
  if (options.mode !== 'action' || options.authStore !== 'secret' || options.codexEnvironment === '') return [];
  const repo = options.repo;
  let data;
  try { data = await gh.call('GET', `/repos/${repo}/environments/${encodeURIComponent(options.codexEnvironment)}/secrets?per_page=100`); } catch (e) { return named(facts, 'codex', [warn('online-sessions-codex-auth', t('doctor.codex.authUnreadable', { env: options.codexEnvironment, status: e?.status ?? String(e?.message ?? e).slice(0, 60) }))]); }
  const secrets = Array.isArray(data?.secrets) ? data.secrets : [];
  const authLastRefresh = secrets.find((x) => x?.name === AUTH_SECRET_NAME)?.updated_at ?? null;
  return named(facts, 'codex', authFindings({ options, secretNames: secrets.map((x) => x?.name), authLastRefresh }).map((f) => (f.level === 'error' ? error : warn)(f.id, t(`setup.${f.key}`, f.params))));
}

const usesAgentCli = (config) => config?.adapters?.sessions === 'agent-cli';

/** T5b: adapter `agent-cli`. Offline: unknown agent, missing / loose version, missing environment, missing model of a tier, key variable, runner vs auth. Messages carry option keys only, never a value. */
export function checkSessionsAgentCli(facts) {
  const { config } = facts;
  const t = trOf(facts);
  if (!usesAgentCli(config)) return [];
  const raw = config.adapterOptions?.[AGENT_CLI_KEY];
  const o = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const k = `adapterOptions.${AGENT_CLI_KEY}`;
  const out = [];
  const known = typeof o.agent === 'string' && AGENT_NAMES.includes(o.agent);
  if (!known) out.push(error('sessions-agent-cli-agent', t('doctor.agentCli.agent', { at: k, list: AGENT_NAMES.join(' | ') })));
  if (known) {
    const needsVersion = AGENTS[o.agent].pkg !== null;
    const v = typeof o.agentVersion === 'string' ? o.agentVersion : '';
    if (needsVersion && !VERSION_RE.test(v)) out.push(error('sessions-agent-cli-version', t('doctor.agentCli.version', { at: k })));
    if (!needsVersion && v !== '') out.push(error('sessions-agent-cli-version', t(o.agent === 'codex' ? 'doctor.agentCli.versionCodex' : 'planned.versionPinned', { at: k, agent: o.agent })));
    if (isPlanned(o.agent)) {
      out.push(warn('sessions-agent-cli-planned', t('planned.soon', { agent: o.agent })));
      if (!rolesKeptAway(facts.dispatch)) out.push(warn('sessions-agent-cli-roles', t('planned.roles', { agent: o.agent })));
    } else if (AGENTS[o.agent].status !== 'overeno') out.push(warn('sessions-agent-cli-experimental', t('doctor.agentCli.experimental', { agent: o.agent })));
  }
  if (typeof o.agentEnvironment !== 'string' || o.agentEnvironment === '') out.push(error('sessions-agent-cli-environment', t('doctor.agentCli.environment', { at: k })));
  const models = o.models && typeof o.models === 'object' && !Array.isArray(o.models) ? o.models : {};
  if (known && (o.agentVersion === '0.0.0' || Object.values(models).some((m) => String(m).startsWith('SET-')) || String(o.apiKeyEnv ?? '').startsWith('SET_'))) out.push(warn('sessions-agent-cli-unfilled', t('doctor.agentCli.unfilled', { at: k }))); // T59W: what `init` leaves there on purpose
  const missing = TIERS.filter((t) => typeof models[t] !== 'string' || models[t] === '');
  if (missing.length) out.push(error('sessions-agent-cli-models', t('doctor.agentCli.models', { at: k, tiers: missing.join(', ') })));
  const auth = o.auth ?? 'api-key';
  if (auth !== GOOGLE_CLOUD_AUTH && o.googleCloud !== undefined) out.push(error('sessions-agent-cli-google-cloud', t('doctor.agentCli.googleOnly', { at: k })));
  if (auth === 'api-key') {
    const keyEnv = o.apiKeyEnv ?? (known ? AGENTS[o.agent].keyEnv : null);
    if (typeof keyEnv !== 'string' || keyEnv === '') out.push(error('sessions-agent-cli-key-env', t('doctor.agentCli.keyEnvMissing', { at: k })));
    else if (known && AGENTS[o.agent].fixedKeyEnv && keyEnv !== AGENTS[o.agent].keyEnv) out.push(error('sessions-agent-cli-key-env', t('planned.keyEnvFixed', { at: k, agent: o.agent, name: AGENTS[o.agent].keyEnv })));
    else if (FORBIDDEN_KEY_ENV_RE.test(keyEnv)) out.push(error('sessions-agent-cli-key-env', t('doctor.agentCli.keyEnvForbidden', { at: k })));
  } else if (storedLoginRefused({ agent: o.agent, auth })) out.push(error('sessions-agent-cli-stored-login', t('doctor.agentCli.homeRefused', { at: k, agent: o.agent })));
  else if (auth === 'home') {
    const runsOn = o.runsOn ?? ['self-hosted', 'Linux'];
    const labels = Array.isArray(runsOn) ? runsOn : [runsOn];
    if (!labels.includes('self-hosted') || labels.some((l) => HOSTED_RUNNER_RE.test(String(l)))) out.push(error('sessions-agent-cli-runner', t('doctor.agentCli.runner', { at: k })));
    if (typeof o.agentHome !== 'string' || o.agentHome === '') out.push(error('sessions-agent-cli-home', t('doctor.agentCli.home', { at: k })));
  } else if (auth === 'endpoint') {
    // T76a: an OpenAI-compatible address; a private one needs a self-hosted runner (offline; the live /models check is checks-endpoint.mjs)
    const ep = parseEndpoint(o.endpoint);
    if (!ep) out.push(error('sessions-agent-cli-endpoint', t('doctor.endpoint.invalid', { at: `${k}.endpoint` })));
    if (known && !ENDPOINT_AGENTS.includes(o.agent)) out.push(error('sessions-agent-cli-endpoint-agent', t('doctor.agentCli.endpointAgent', { at: k, list: ENDPOINT_AGENTS.join(' | ') })));
    if (typeof o.apiKeyEnv === 'string' && (!/^[A-Z][A-Z0-9_]{0,63}$/.test(o.apiKeyEnv) || FORBIDDEN_KEY_ENV_RE.test(o.apiKeyEnv))) out.push(error('sessions-agent-cli-key-env', t('doctor.agentCli.keyEnvForbidden', { at: k })));
    const labels = [].concat(o.runsOn ?? (ep?.private ? ['self-hosted', 'Linux'] : 'ubuntu-24.04'));
    if (ep?.private && (!labels.includes('self-hosted') || labels.some((l) => HOSTED_RUNNER_RE.test(String(l))))) out.push(error('sessions-agent-cli-runner', t('doctor.agentCli.runnerPrivate', { at: k })));
  } else if (auth === GOOGLE_CLOUD_AUTH) {
    // T45i: Google Cloud without a key. Offline shape checks only; a message names the field, never the value (a secret may have been pasted there)
    if (known && !GOOGLE_CLOUD_AGENTS.includes(o.agent)) out.push(error('sessions-agent-cli-google-agent', t('doctor.agentCli.googleAgent', { at: k, list: GOOGLE_CLOUD_AGENTS.join(' | ') })));
    const { bad, unknown } = googleCloudProblems(o.googleCloud);
    if (bad.length) out.push(error('sessions-agent-cli-google-cloud', t('doctor.agentCli.googleFields', { at: k, fields: bad.join(', ') })));
    if (unknown) out.push(error('sessions-agent-cli-google-cloud', t('doctor.agentCli.googleUnknown', { at: k })));
    if (o.apiKeyEnv !== undefined) out.push(error('sessions-agent-cli-key-env', t('doctor.agentCli.googleKey', { at: k })));
    if (o.endpoint !== undefined) out.push(error('sessions-agent-cli-endpoint', t('doctor.agentCli.googleEndpoint', { at: k })));
    if (o.googleCloud?.location === GLOBAL_LOCATION) out.push(warn('sessions-agent-cli-google-location', t('doctor.agentCli.googleGlobal', { at: k })));
    out.push(warn('sessions-agent-cli-google-untested', t('doctor.agentCli.googleUntested', { at: k })));
  } else out.push(error('sessions-agent-cli-auth', t('doctor.agentCli.auth', { at: k })));
  if (auth !== GOOGLE_CLOUD_AUTH && !out.some((f) => f.level === 'error')) out.push(...serverNeeds(o.runsOn ?? (auth === 'home' || (auth === 'endpoint' && parseEndpoint(o.endpoint)?.private) ? 'self-hosted' : ''), t, k));
  return out;
}
// ---- T5a: the `github-copilot` sessions adapter ----
const COPILOT_KEY = 'sessions-github-copilot';
const usesCopilot = (config) => config?.adapters?.sessions === 'github-copilot';
const copilotOptions = (config) => { const o = config.adapterOptions?.[COPILOT_KEY]; return o && typeof o === 'object' && !Array.isArray(o) ? o : {}; };

/** Offline: the token variable is set in THIS environment (warning only: doctor often runs where the Dispatcher token is not), plus the standing hint about workflow approval on Copilot PRs. Names only, never a value. */
export function checkSessionsCopilot(facts) {
  const { config } = facts;
  const t = trOf(facts);
  if (!usesCopilot(config)) return [];
  const o = copilotOptions(config);
  const name = o.assignTokenEnv ?? 'COPILOT_ASSIGN_TOKEN';
  const out = [];
  if (!String((facts.env ?? process.env)?.[name] ?? '').trim()) out.push(warn('sessions-copilot-token', t('doctor.copilot.token', { name: nameOnly(name, ENV_NAME_RE) ?? 'assignTokenEnv', at: `adapterOptions.${COPILOT_KEY}.assignTokenEnv` })));
  out.push(warn('sessions-copilot-approval', t('doctor.copilot.approval')));
  return out;
}

/** Online (GET only): Copilot is among the assignable users of the repository. The documented check is GraphQL (`suggestedActors`), which this read-only client cannot call; the REST list is a best-effort proxy, so a miss is a WARNING. */
export async function checkCopilotEnabled(gh, facts) {
  const { config } = facts;
  const t = trOf(facts);
  if (!usesAi(facts, 'github-copilot')) return [];
  const repo = copilotOptions(config).repo ?? config.project.repo;
  let data;
  try { data = await gh.call('GET', `/repos/${repo}/assignees?per_page=100`); } catch (e) { return named(facts, 'github-copilot', [warn('online-sessions-copilot-enabled', t('doctor.copilot.unreadable', { repo, status: e?.status ?? String(e?.message ?? e).slice(0, 60) }))]); }
  const found = Array.isArray(data) && data.some((u) => /^copilot(-swe-agent)?(\[bot\])?$/i.test(String(u?.login ?? '')));
  return found ? [] : named(facts, 'github-copilot', [warn('online-sessions-copilot-enabled', t('doctor.copilot.notEnabled', { repo }))]);
}

// ---- T9f: the `claude-routines` role map ----
const ROUTINES_KEY = 'sessions-claude-routines';
const usesRoutines = (config) => config?.adapters?.sessions === 'claude-routines';

/** Roles = the routines of the Dispatcher data. `facts.dispatch` (tests) or the file `files.dispatch` read here; unreadable / not set = no roles known (only the map itself is then checked). */
function dispatchRoles(facts) {
  let data = facts.dispatch;
  const rel = facts.config?.files?.dispatch;
  if (data === undefined && rel && facts.root) { try { data = loadProjectFile('dispatch', facts.root); } catch { data = null; } }
  return [...rolesOf(data), ...Object.keys(sharedRolesOf(data))]; // T10h: a role that shares a Routine still needs its entry in the map (same variables as the owner)
}

/** T9f: an empty / missing role map, a role without an entry (errors, with the fix), a variable name the Dispatcher refuses (reserved prefix). Names only, never a value. */
export function checkSessionsRoutines(facts) {
  const { config } = facts;
  const t = trOf(facts);
  if (!usesRoutines(config)) return [];
  const raw = config.adapterOptions?.[ROUTINES_KEY];
  const o = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const map = o.routines && typeof o.routines === 'object' && !Array.isArray(o.routines) ? o.routines : {};
  const roles = dispatchRoles(facts);
  const out = [];
  if (Object.keys(map).length === 0) out.push(error('sessions-routines-map', t('doctor.routines.map', { key: ROUTINES_KEY, roles: roles.join(', ') || '—' })));
  else {
    const lacking = roles.filter((r) => typeof map[r] !== 'string' || map[r] === '');
    if (lacking.length) out.push(error('sessions-routines-role', t('doctor.routines.role', { key: ROUTINES_KEY, roles: lacking.join(', ') })));
  }
  const groups = [['routines', Object.values(map)], ['tokenEnvByRole', Object.values(o.tokenEnvByRole && typeof o.tokenEnvByRole === 'object' ? o.tokenEnvByRole : {})], ['tokenEnv', [o.tokenEnv]]];
  for (const [at, names] of groups) {
    const bad = names.filter(forbiddenEnvName);
    if (bad.length) out.push(error('sessions-routines-prefix', t('doctor.routines.prefix', { key: ROUTINES_KEY, at, names: bad.join(', ') })));
  }
  return out;
}
