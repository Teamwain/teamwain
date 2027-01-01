// Adapter options: config.adapterOptions['sessions-agent-cli']. Names of environment variables, runner labels and paths only - never a token or a key.
import { AGENTS, AGENT_HOME_RE, AGENT_NAMES, AUTH_MODES, BRANCH_RE, DEFAULT_TIER, DEFAULT_TOKEN_ENV, DEFAULT_WORKFLOW_FILE, ENDPOINT_AGENTS, ENV_NAME_RE, FORBIDDEN_KEY_ENV_RE, HOSTED_RUNNER_RE, MODEL_RE, OPTIONS_KEY, REPO_RE, ROLE_RE, TIERS, VERSION_RE, WORKFLOW_FILE_RE, parseEndpoint } from './constants.mjs';
import { GOOGLE_CLOUD_AGENTS, GOOGLE_CLOUD_AUTH, GOOGLE_CLOUD_FIELDS, googleCloudProblems } from './google-cloud.mjs';
import { storedLoginError, storedLoginRefused } from './stored-login.mjs';

const bad = (path, what) => new Error(`adapterOptions.${OPTIONS_KEY}.${path} ${what}`);
const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);

/** @returns validated options with defaults; throws on any invalid value (a pasted secret is refused, never echoed). */
export function readOptions(ctx = {}) {
  const cfg = ctx?.config ?? {};
  const raw = cfg.adapterOptions?.[OPTIONS_KEY] ?? {};
  if (!isObj(raw)) throw bad('', 'must be an object');
  const agent = raw.agent;
  if (typeof agent !== 'string' || !AGENT_NAMES.includes(agent)) throw bad('agent', `must be one of ${AGENT_NAMES.join(' | ')}`);
  const repo = raw.repo ?? cfg.project?.repo;
  if (typeof repo !== 'string' || !REPO_RE.test(repo)) throw bad('repo', 'must be owner/name (default: project.repo)');
  const defaultBranch = cfg.project?.defaultBranch ?? 'main';
  if (typeof defaultBranch !== 'string' || !BRANCH_RE.test(defaultBranch)) throw new Error('project.defaultBranch has an invalid shape');
  const workflowFile = raw.workflowFile ?? DEFAULT_WORKFLOW_FILE;
  if (typeof workflowFile !== 'string' || !WORKFLOW_FILE_RE.test(workflowFile)) throw bad('workflowFile', 'must be a workflow file name (*.yml)');
  // T8i: the credential of an ACCOUNT (dispatch.accounts) arrives as `ctx.secretEnv` = the NAME of a variable; it replaces the default one. A value pasted here is refused without being echoed.
  const accountEnv = ctx?.secretEnv;
  if (accountEnv !== undefined && !(typeof accountEnv === 'string' && ENV_NAME_RE.test(accountEnv))) throw new Error('secretEnv must be the NAME of an environment variable');
  const dispatchTokenEnv = accountEnv ?? raw.dispatchTokenEnv ?? DEFAULT_TOKEN_ENV;
  if (typeof dispatchTokenEnv !== 'string' || !ENV_NAME_RE.test(dispatchTokenEnv)) throw bad('dispatchTokenEnv', 'must be the NAME of an environment variable (A-Z, 0-9, _)');
  const auth = raw.auth ?? 'api-key';
  if (!AUTH_MODES.includes(auth)) throw bad('auth', `must be one of ${AUTH_MODES.join(' | ')}`);
  if (storedLoginRefused({ agent, auth })) throw storedLoginError(agent, cfg);
  const agentVersion = raw.agentVersion ?? '';
  if (typeof agentVersion !== 'string') throw bad('agentVersion', 'must be a string');
  if (AGENTS[agent].pkg === null ? agentVersion !== '' : !VERSION_RE.test(agentVersion)) throw bad('agentVersion', AGENTS[agent].pkg === null ? `must be empty for ${agent} (pinned by ${agent === 'codex' ? 'its action' : 'the workflow'})` : 'must be an exact version x.y.z');
  const agentEnvironment = raw.agentEnvironment ?? '';
  if (typeof agentEnvironment !== 'string' || !/^[A-Za-z0-9_.-]*$/.test(agentEnvironment)) throw bad('agentEnvironment', 'must be a GitHub environment name');
  const agentHome = raw.agentHome ?? '';
  if (typeof agentHome !== 'string' || (agentHome !== '' && !AGENT_HOME_RE.test(agentHome))) throw bad('agentHome', 'must be an absolute path without .. (persistent home of the agent on the runner)');
  const endpoint = raw.endpoint ?? '';
  const ep = auth === 'endpoint' ? parseEndpoint(endpoint) : null;
  if (auth !== 'endpoint' && endpoint !== '') throw bad('endpoint', 'is only allowed with auth "endpoint"');
  if (auth === 'endpoint') {
    if (!ENDPOINT_AGENTS.includes(agent)) throw bad('auth', `"endpoint" is supported only for ${ENDPOINT_AGENTS.join(' | ')}`);
    if (!ep) throw bad('endpoint', 'must be http(s)://host[:port][/path] without credentials, query or fragment');
    if (endpoint.startsWith('http://') && !ep.private) throw bad('endpoint', 'must use https for a public host (http is allowed only for a private address; the key would travel in clear text)');
    if (!isObj(raw.models ?? {}) || Object.keys(raw.models ?? {}).length === 0) throw bad('models', 'is required for auth "endpoint" (the model the server serves)');
  }
  const google = auth === GOOGLE_CLOUD_AUTH;
  if (!google && raw.googleCloud !== undefined) throw bad('googleCloud', `is only allowed with auth "${GOOGLE_CLOUD_AUTH}"`);
  if (google) {
    if (!GOOGLE_CLOUD_AGENTS.includes(agent)) throw bad('auth', `"${GOOGLE_CLOUD_AUTH}" is supported only for ${GOOGLE_CLOUD_AGENTS.join(' | ')}`);
    if (raw.apiKeyEnv !== undefined) throw bad('apiKeyEnv', `is not allowed with auth "${GOOGLE_CLOUD_AUTH}" (there is no key)`);
    if (!isObj(raw.googleCloud)) throw bad('googleCloud', `is required for auth "${GOOGLE_CLOUD_AUTH}" (an object with project, location, provider)`);
    const { bad: fields, unknown } = googleCloudProblems(raw.googleCloud);
    if (fields.length) throw bad(`googleCloud.${fields[0]}`, `must be ${GOOGLE_CLOUD_FIELDS[fields[0]].what}`);
    if (unknown) throw bad('googleCloud', `may only have ${Object.keys(GOOGLE_CLOUD_FIELDS).join(', ')}`);
  }
  // the key is optional for a local server; the variable name defaults to the OpenAI one both agents read
  const keyEnv = raw.apiKeyEnv ?? (auth === 'endpoint' ? 'OPENAI_API_KEY' : google ? '' : AGENTS[agent].keyEnv ?? '');
  if (typeof keyEnv !== 'string' || (keyEnv !== '' && (!ENV_NAME_RE.test(keyEnv) || FORBIDDEN_KEY_ENV_RE.test(keyEnv)))) throw bad('apiKeyEnv', 'must be the NAME of an environment variable that is not a GitHub / runner / loader variable');
  if (AGENTS[agent].fixedKeyEnv && keyEnv !== AGENTS[agent].keyEnv) throw bad('apiKeyEnv', `must be ${AGENTS[agent].keyEnv} for agent "${agent}" (the only variable it reads and hides from its commands)`);
  if (auth === 'api-key' && keyEnv === '') throw bad('apiKeyEnv', `is required for agent "${agent}" with auth "api-key" (the variable the agent reads its key from)`);
  const runsOn = raw.runsOn ?? (auth === 'home' || ep?.private ? ['self-hosted', 'Linux'] : 'ubuntu-24.04');
  const labelOk = (l) => typeof l === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(l);
  if (!(labelOk(runsOn) || (Array.isArray(runsOn) && runsOn.length > 0 && runsOn.length <= 8 && runsOn.every(labelOk)))) throw bad('runsOn', 'must be a runner label or a list of labels');
  const models = raw.models ?? {};
  if (!isObj(models)) throw bad('models', 'must be an object tier -> model');
  for (const [t, m] of Object.entries(models)) {
    if (!TIERS.includes(t)) throw bad('models', `has an unknown tier (${TIERS.join(' | ')})`);
    if (typeof m !== 'string' || !MODEL_RE.test(m)) throw bad(`models.${t}`, 'must be a model name');
  }
  const roleTiers = raw.roleTiers ?? {};
  if (!isObj(roleTiers)) throw bad('roleTiers', 'must be an object role -> tier');
  for (const [r, t] of Object.entries(roleTiers)) {
    if (!ROLE_RE.test(r)) throw bad('roleTiers', 'has an invalid role name');
    if (!TIERS.includes(t)) throw bad(`roleTiers.${r}`, `must be one of ${TIERS.join(' | ')}`);
  }
  const labels = Array.isArray(runsOn) ? runsOn : [runsOn];
  // a persistent home (a renewed login) is safe only on a runner the project owns
  if (auth === 'home' && (!labels.includes('self-hosted') || labels.some((l) => HOSTED_RUNNER_RE.test(l)))) throw bad('runsOn', 'must contain "self-hosted" (and no hosted label) for auth "home"');
  // a private address is reachable only from a runner inside that network, never from a GitHub-hosted one
  if (ep?.private && (!labels.includes('self-hosted') || labels.some((l) => HOSTED_RUNNER_RE.test(l)))) throw bad('runsOn', 'must contain "self-hosted" (and no hosted label) for a private endpoint address');
  if (auth === 'home' && agentHome === '') throw bad('agentHome', 'is required for auth "home" (persistent home of a self-hosted runner)');
  return { agent, repo, defaultBranch, workflowFile, dispatchTokenEnv, auth, endpoint, agentVersion, agentEnvironment, agentHome, apiKeyEnv: keyEnv, ...(google ? { googleCloud: { ...raw.googleCloud } } : {}), runsOn, models, roleTiers, tierOf: (role) => roleTiers[role] ?? DEFAULT_TIER };
}
