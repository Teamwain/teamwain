// Adapter options: config.adapterOptions['sessions-github-copilot']. Names only - never a token.
import { BRANCH_RE, DEFAULT_TIER, DEFAULT_TOKEN_ENV, ENV_NAME_RE, MODEL_RE, OPTIONS_KEY, REPO_RE, ROLE_RE, TIERS } from './constants.mjs';

const bad = (path, what) => new Error(`adapterOptions.${OPTIONS_KEY}.${path} ${what}`);
const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);

/** @returns validated options with defaults; throws on an invalid value (never echoes it). */
export function readOptions(ctx = {}) {
  const cfg = ctx?.config ?? {};
  const raw = cfg.adapterOptions?.[OPTIONS_KEY] ?? {};
  if (!isObj(raw)) throw bad('', 'must be an object');
  const repo = raw.repo ?? cfg.project?.repo;
  if (typeof repo !== 'string' || !REPO_RE.test(repo)) throw bad('repo', 'must be owner/name (default: project.repo)');
  const defaultBranch = cfg.project?.defaultBranch ?? 'main';
  if (typeof defaultBranch !== 'string' || !BRANCH_RE.test(defaultBranch)) throw new Error('project.defaultBranch has an invalid shape');
  // T8i: the credential of an ACCOUNT (dispatch.accounts) arrives as `ctx.secretEnv` = the NAME of a variable; it replaces the default one. A value pasted here is refused without being echoed.
  const accountEnv = ctx?.secretEnv;
  if (accountEnv !== undefined && !(typeof accountEnv === 'string' && ENV_NAME_RE.test(accountEnv))) throw new Error('secretEnv must be the NAME of an environment variable');
  const assignTokenEnv = accountEnv ?? raw.assignTokenEnv ?? DEFAULT_TOKEN_ENV;
  if (typeof assignTokenEnv !== 'string' || !ENV_NAME_RE.test(assignTokenEnv)) throw bad('assignTokenEnv', 'must be the NAME of an environment variable (A-Z, 0-9, _)');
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
  const customAgent = raw.customAgent ?? '';
  if (typeof customAgent !== 'string' || !/^[A-Za-z0-9_.-]{0,100}$/.test(customAgent)) throw bad('customAgent', 'must be a custom agent name');
  const tierOf = (role) => roleTiers[role] ?? DEFAULT_TIER;
  return { repo, defaultBranch, assignTokenEnv, models, roleTiers, customAgent, tierOf, modelOf: (role) => models[tierOf(role)] ?? '' };
}
