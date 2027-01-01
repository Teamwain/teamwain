// core/office/builder.mjs - T150 (#1336): which AI builds the app, for the table of all apps in the office. Only what the settings of the project really say; several AIs, an unknown one or no settings = '' and the office says "not known".
import { parseEndpoint } from '#adapters/sessions-agent-cli/lib/constants.mjs';
import { loadProjectConfig } from '#core/config/index.mjs';
import { isChatTaskMode, startOf } from '#core/dispatch/ai-mode.mjs';
import { loadDispatchConfig } from '#core/config/dispatch.mjs';
import { aiOfProject } from '#core/init/ai-text.mjs';

/** The words the office knows (templates/starter-app/web-internal-people/src/office/overview.mjs, a test compares them). */
const WORDS = Object.freeze({ claude: 'claude', codex: 'chatgpt', copilot: 'copilot', gemini: 'gemini' }), OWN = 'own';

/** @param {object} config validated settings @param {object} [dispatch] the data of the Dispatcher, it may have more accounts @returns {string} '' = not known */
export function builderOf(config, dispatch) {
  const cli = config.adapters?.sessions === 'agent-cli' ? config.adapterOptions?.['sessions-agent-cli'] : null, others = isChatTaskMode(config) || startOf(config.ai?.mode) !== null || (dispatch?.accounts ?? []).some((a) => a?.adapter && a.adapter !== 'agent-cli');
  if (cli?.auth === 'endpoint') return !others && parseEndpoint(cli.endpoint)?.private ? OWN : ''; // the program is codex or opencode, the model behind the address is another one
  // Where nothing says who works, `aiOfProject` falls back to Claude for its texts; with `agents-md` it says that it does not know.
  return WORDS[aiOfProject({ ...config, agent: 'agents-md' }, dispatch)] ?? '';
}

/** The same for the project in `root`, but only when it is `repo`: the command may stand in the folder of another one. */
export function builderAt(root, repo) {
  try {
    const config = loadProjectConfig(root);
    return repo && config.project.repo.toLowerCase() === repo.toLowerCase() ? builderOf(config, config.files?.dispatch ? loadDispatchConfig(root) : undefined) : '';
  } catch { return ''; } // no settings, or they cannot be read
}
