// core/setup/steps/secret-names.mjs — which secrets `teamwain setup` may offer to store, and in which environment (T6b, issue #182).
// NAMES only, taken from the project config and from the constants the factory itself uses (ACTIONS_SECRETS); never a value. A name that is not here is never set.
import { ACTIONS_SECRETS, actionsValues, isActionsMode } from '#core/dispatch/actions-config.mjs';
import { requireTrainNames } from '#core/train/names.mjs';
import { LEGACY_LANGUAGE, t } from '#core/i18n/index.mjs';

const PLACEHOLDER = /^SET[-_]/;
const NAME_RE = /^[A-Za-z_][A-Za-z0-9_]{0,99}$/;

/**
 * @param {{ beginner?: boolean }} [opts] T10j (#284): the beginner profile keeps the Dispatcher secrets in the REPOSITORY secrets (`scope: 'repo'`, no environment to set up);
 *   the GitHub read token is then OPTIONAL (`optional: true`: without it the Dispatcher uses the token of the run), only `TEAMWAIN_DISPATCH_ENV` is required.
 * @returns {{ name: string, env: string, scope: 'env'|'repo', optional: boolean, why: string }[]} `why` in `lang` (default: the legacy language); `env` stays the environment a classic install would use
 */
export function wantedSecrets(config, releaseTrain, lang = LEGACY_LANGUAGE, { beginner = false } = {}) {
  const why = (k, v) => t(`setup.secrets.${k}`, v, lang);
  const out = new Map();
  const add = (name, env, why, extra = {}) => { if (typeof name === 'string' && NAME_RE.test(name) && !PLACEHOLDER.test(name) && typeof env === 'string' && env && !PLACEHOLDER.test(env)) out.set(`${env}/${name}`, { name, env, scope: 'env', optional: false, why, ...extra }); };
  if (isActionsMode(config)) {
    const env = actionsValues(config).environment;
    add(ACTIONS_SECRETS.env, env, why('whyActionsEnv'), beginner ? { scope: 'repo' } : {});
    add(ACTIONS_SECRETS.githubToken, env, why('whyActionsToken'), beginner ? { scope: 'repo', optional: true } : {});
  }
  const notifyEnv = requireTrainNames(releaseTrain).notifyEnvironment;
  const channel = config.adapters?.notify;
  for (const [k, v] of Object.entries(config.adapterOptions?.[`notify-${channel}`] ?? {})) if (/Env$/.test(k)) add(v, notifyEnv, why('whyNotify', { channel }));
  const dc = config.adapterOptions?.['deploy-command'];
  if (config.adapters?.deploy === 'command') add(dc?.tokenSecret, dc?.environment, why('whyDeploy'));
  const ac = config.adapterOptions?.['sessions-agent-cli'];
  if (config.adapters?.sessions === 'agent-cli' && (ac?.auth ?? 'api-key') === 'api-key') add('AGENT_API_KEY', ac?.agentEnvironment, why('whyAgent'));
  // T45i: auth `google-cloud` has no key at all, so it asks for no secret (neither condition here may match it)
  // T76a: an endpoint server may need no key (local Ollama), so the secret is optional
  if (config.adapters?.sessions === 'agent-cli' && ac?.auth === 'endpoint') add('AGENT_API_KEY', ac?.agentEnvironment, why('whyAgentEndpoint'), { optional: true });
  return [...out.values()];
}
