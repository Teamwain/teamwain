// T24r (#1201): auth `home` = an AI login stored on the server of the project. Only Codex keeps its login and the network away from the commands of the model (T59S);
// OpenCode, the Gemini CLI and Aider would leave both open to a planted task, so for them it is refused: by the adapter, by doctor and by the workflow itself, always with the same sentence.
import { pickLanguage, translator } from '#core/i18n/index.mjs';
import { AGENT_NAMES, OPTIONS_KEY } from './constants.mjs';

/** Agents that may work with a stored login. */
export const STORED_LOGIN_AGENTS = Object.freeze(['codex']);
export const storedLoginRefused = ({ agent, auth } = {}) => auth === 'home' && AGENT_NAMES.includes(agent) && !STORED_LOGIN_AGENTS.includes(agent);
/** The one sentence, with what to use instead. @param {string} agent @param {(key: string, vars: object) => string} tr */
export const storedLoginText = (agent, tr) => tr('doctor.agentCli.homeRefused', { at: `adapterOptions.${OPTIONS_KEY}`, agent });
export const storedLoginError = (agent, config) => new Error(storedLoginText(agent, translator(pickLanguage({ config }))));
