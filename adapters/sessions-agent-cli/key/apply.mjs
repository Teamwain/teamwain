// adapters/sessions-agent-cli/key/apply.mjs - T59W: the settings of a project whose AI is paid by a key or runs on a model of its own. PURE: the old settings in, the new ones out; nothing else in them changes and no key is ever among them.
import { HOSTED_RUNNER_RE, parseEndpoint } from '../lib/constants.mjs';
import { readOptions } from '../lib/options.mjs';
import { PROVIDERS, VERSIONS } from './providers.mjs';

/** What `withAi` itself writes when a model is reached only from the network of the company. */
const NEAR = ['self-hosted', 'Linux'];
export const ENVIRONMENT = 'agent-session', SECRET = 'AGENT_API_KEY', INSTALLED = '.github/workflows/agent-session.yml';

/** @returns {{ config: object, before: string, repo: string, workflowFile: string, environment: string, runner: boolean, stays: string[]|null, leaves: boolean }} `before` = what started the AI until now ('' = nothing), `environment` = where the key belongs, `runner` = a computer has to be connected first, `stays` = the tasks go on running on the company's own computers, although the new AI does not need them, `leaves` = they move from such a computer to GitHub. Throws when the result would not be valid settings. */
export function withAi(old, { provider, models, endpoint = '', key = false }) {
  const p = PROVIDERS[provider], own = provider === 'own', config = structuredClone(old), before = config.ai?.mode ?? (config.adapters?.sessions && config.adapters.sessions !== 'none' ? config.adapters.sessions : '');
  const kept = config.adapterOptions?.['sessions-agent-cli'] ?? {}, still = Object.fromEntries(['repo', 'workflowFile', 'dispatchTokenEnv', 'roleTiers'].filter((k) => kept[k] !== undefined).map((k) => [k, kept[k]])); // has nothing to do with which AI works
  const near = own && parseEndpoint(endpoint)?.private, labels = [kept.runsOn ?? []].flat(), ours = labels.includes('self-hosted') && !labels.some((l) => HOSTED_RUNNER_RE.test(l)); // a model in one's own network is reached only from a computer in it
  const leftover = !near && kept.auth === 'endpoint' && JSON.stringify(kept.runsOn) === JSON.stringify(NEAR); // from the model of one's own that worked here until now
  const runsOn = near && !ours ? NEAR : leftover ? undefined : kept.runsOn;
  config.adapters = { ...config.adapters, sessions: 'agent-cli' };
  delete config.ai; // `ai.mode` names a way without a key (an hourly task of Claude, a person, an automation): two of them at once would do every task twice
  config.trust = { ...config.trust, sessionBots: [...new Set([...(config.trust?.sessionBots ?? []), 'github-actions[bot]'])] };
  config.adapterOptions = { ...config.adapterOptions, 'sessions-agent-cli': {
    agent: p.agent, auth: own ? 'endpoint' : 'api-key', ...(own ? { endpoint } : {}), agentEnvironment: kept.agentEnvironment || ENVIRONMENT, ...(VERSIONS[p.agent] ? { agentVersion: VERSIONS[p.agent] } : {}),
    ...(!own || key ? { apiKeyEnv: p.keyEnv } : {}), models, ...(runsOn ? { runsOn } : {}), ...still,
  } };
  const { repo, workflowFile } = readOptions({ config });
  return { config, before, repo, workflowFile, environment: kept.agentEnvironment || ENVIRONMENT, runner: near && !ours, stays: !near && ours && !leftover ? labels : null, leaves: leftover };
}

const REPO = (repo) => `https://github.com/${repo}`;
/** Where a person puts the key and where they start a task by hand: in the repository where the sessions of this project really run. */
export const pages = ({ repo, workflowFile: workflow }) => ({ secret: `${REPO(repo)}/settings/environments`, run: `${REPO(repo)}/actions/workflows/${workflow}`, requests: `${REPO(repo)}/settings/actions`, runners: `${REPO(repo)}/settings/actions/runners/new` });
