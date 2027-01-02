// Placeholders of the caller workflow agent-session.yml and of its variant for Google Cloud (T45j) (moved out of core/init/workflows.mjs, T45i). Input = the validated project config.
import { stateLabel } from '#core/protocol/tokens.mjs';
import { OPTIONS_KEY, parseEndpoint } from './constants.mjs';
import { GOOGLE_CLOUD_AUTH } from './google-cloud.mjs';

/** The two templates of the caller; exactly one is installed, always under the name of the first, which the adapter starts. */
export const AGENT_CLI_TEMPLATES = Object.freeze({ common: 'agent-session.yml', google: 'agent-session-google.yml' });
export const agentCliTemplate = (config) => (config.adapterOptions?.[OPTIONS_KEY]?.auth === GOOGLE_CLOUD_AUTH ? AGENT_CLI_TEMPLATES.google : AGENT_CLI_TEMPLATES.common);

/** T59W: a session of any program starts only on a task in the state "ready". The workflows of Teamwain know only the Czech names by themselves, so every project says its own (in its language or renamed in the queue data). */
export const stateValues = (config, workQueue) => ({ __STATE_READY__: stateLabel('pripraveno', workQueue, config.project.language), __STATE_RUNNING__: stateLabel('bezi', workQueue, config.project.language), __STATE_REVIEW__: stateLabel('review', workQueue, config.project.language) });

/** Never throws: a project whose AI part is switched off (a takeover) renders the other files whatever is here. */
export function agentCliValues(config) {
  const o = config.adapterOptions?.[OPTIONS_KEY] ?? {};
  const auth = o.auth ?? 'api-key';
  const google = auth === GOOGLE_CLOUD_AUTH ? o.googleCloud ?? {} : null;
  return {
    __RUNS_ON_AGENT__: JSON.stringify(o.runsOn ?? (auth === 'home' || (auth === 'endpoint' && parseEndpoint(o.endpoint)?.private) ? ['self-hosted', 'Linux'] : 'ubuntu-24.04')),
    __AGENT__: o.agent, __AGENT_VERSION__: o.agentVersion ?? '', __AGENT_AUTH__: auth, __AGENT_HOME__: o.agentHome ?? '', __AGENT_KEY_ENV__: o.apiKeyEnv ?? (auth === 'endpoint' ? 'OPENAI_API_KEY' : ''), __AGENT_ENVIRONMENT__: o.agentEnvironment,
    ...(google ? { __GOOGLE_PROJECT__: google.project, __GOOGLE_LOCATION__: google.location, __GOOGLE_PROVIDER__: google.provider, __GOOGLE_SERVICE_ACCOUNT__: google.serviceAccount ?? '' } : {}),
  };
}
