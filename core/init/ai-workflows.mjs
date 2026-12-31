// core/init/ai-workflows.mjs — T258 (#1581): which AIs of the project need their own workflow. An AI is named by `adapters.sessions` (the main one) or by an account of the Dispatcher (`dispatch.accounts`).
// Only `codex` and `agent-cli` run by a workflow of the project; Claude and Copilot work in the cloud of their maker, so an account of theirs installs nothing. Pure.
import { accountsProblem, isNamedAi } from '#core/dispatch/accounts.mjs';
import { AGENT_CLI_TEMPLATES } from '#adapters/sessions-agent-cli/lib/workflow-values.mjs';
import { GOOGLE_CLOUD_AUTH, googleCloudProblems } from '#adapters/sessions-agent-cli/lib/google-cloud.mjs';

const filled = (v) => typeof v === 'string' && v !== '';
/** Has the second AI everything its workflow is rendered from? A half-filled one must not stop `sync` of the whole project: its files wait and doctor names what is missing (checks-accounts.mjs). */
const READY = Object.freeze({
  codex: (o) => (o.mode ?? 'action') === 'action' && filled(o.codexEnvironment),
  'agent-cli': (o) => filled(o.agent) && filled(o.agentEnvironment) && (o.auth !== GOOGLE_CLOUD_AUTH || googleCloudProblems(o.googleCloud).bad.length === 0),
});
/** Installed files per adapter (both variants of agent-cli carry one name). */
const FILES = Object.freeze({ codex: ['codex-session.yml', 'codex-login.yml'], 'agent-cli': [AGENT_CLI_TEMPLATES.common] });

/** Is the workflow of this AI part of the project? The main AI always (a missing setting is an error of `sync`, as before), a second one once its settings are filled in. */
export function runsByWorkflow(config, dispatch, adapter) {
  if (config.adapters?.sessions === adapter) return true;
  return isNamedAi(config, dispatch, adapter) && READY[adapter](config.adapterOptions?.[`sessions-${adapter}`] ?? {});
}

const AI_PATHS = new Set(Object.values(FILES).flat().map((f) => `.github/workflows/${f}`));
export const isAiWorkflow = (path) => AI_PATHS.has(path);

/** Workflows of AIs nobody names any more: `sync` removes them when it wrote them and nobody changed them. Dispatcher data that could not be read, or accounts of a wrong shape, say nothing about the accounts, so nothing leaves. */
export function leavingAiWorkflows(config, dispatch) {
  if (config.files?.dispatch && (dispatch === undefined || accountsProblem(dispatch?.accounts) !== null)) return [];
  return Object.entries(FILES).filter(([adapter]) => !isNamedAi(config, dispatch, adapter)).flatMap(([, files]) => files.map((f) => `.github/workflows/${f}`));
}
