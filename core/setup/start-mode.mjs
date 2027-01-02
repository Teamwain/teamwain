// core/setup/start-mode.mjs - T83b (#1147): the two ways without a key: a person starts ChatGPT (`ai.mode: person-start`), Copilot runs as an automation on GitHub (`github-automation`).
// What the setup changes in its answers, the step of the checklist, and the comment under a new task with the message to copy. Pure: no file, no network. Neither way was tried live yet, and every text says so.
import { AI_MODE_AUTOMATION, AI_MODE_PERSON, AI_PROCEDURE_FILE, startOf } from '#core/dispatch/ai-mode.mjs';
import { githubAddresses } from '#core/github/host.mjs';
import { PREPARE_COMMAND } from '#core/init/person-text.mjs';
import { ackMarker } from '#core/dispatch/ack.mjs';
import { t, translator } from '#core/i18n/index.mjs';

/** Where the person sends the message (Codex in ChatGPT). Not tried live. */
export const CHATGPT_URL = 'https://chatgpt.com/codex';
/** How to create an automation of Copilot. Not tried live. */
export const AUTOMATION_URL = 'https://docs.github.com/en/copilot/how-tos/use-copilot-agents/cloud-agent/create-automations';

/** The addresses the environment must reach: the project and the tools, and the queue. */
const HOSTS = Object.freeze(['web', 'api'].map((k) => new URL(githubAddresses()[k]).hostname));

/** T223 (#1472): not a mode of the settings: what `connectedAi` (ci.mjs) says of a project whose settings have no AI. Its texts ask for no key, no login and no Dispatcher. */
export const NO_AI = 'no-ai';

/** T246 (#1542): the id of the checklist item "connect an AI". */
export const CONNECT_AI = 'connect-ai';

/** The answers of the setup for a start mode: no session adapter, no Dispatcher (so nothing asks for a key); any other mode = the answers as they are. */
export const answersFor = (answers, aiMode) => (startOf(aiMode) ? { ...answers, sessions: 'none', run: 'manual', aiMode } : aiMode === NO_AI ? { ...answers, sessions: 'none', run: 'manual' } : answers);

/** The link to the procedure in the project: `HEAD` = its default branch. */
export const procedureUrl = (repo, branch = 'HEAD') => `https://github.com/${repo}/blob/${encodeURI(branch)}/${AI_PROCEDURE_FILE}`;

/** T212 (#1423): what the person sets in ChatGPT before the first message: the keys of the steps (at most six), without a key or a password to paste. */
const PERSON_STEPS = Object.freeze(['connect', 'environment', 'script', 'network', 'apps', 'send']);
/** The steps as sentences, in order. From the documentation of Codex cloud, not tried live. */
export const personSteps = (repo, tr) => PERSON_STEPS.map((k) => tr(`setup.startMode.step.${k}`, { repo, url: CHATGPT_URL, command: PREPARE_COMMAND, hosts: HOSTS.join(', ') }));

/** The checklist item of the mode (without `verify`: the first real run, as for Claude), or null. The id stays the one of the provider; reading the labels needs no admin right. */
export function startItem({ repo, aiMode, sessions, run }) {
  // T246 (#1542): the Dispatcher is on and has no AI to start: one step, ticked by nothing (with an AI the item is gone)
  if (aiMode === NO_AI && sessions === 'none' && run === 'actions') return { who: 'user', needsAdmin: false, textKey: 'overview.item.connect-ai', id: CONNECT_AI, minutes: 10, url: null, verify: () => 'todo' };
  const base = { who: 'user', needsAdmin: false, textKey: `setup.startMode.item.${aiMode}` };
  if (aiMode === AI_MODE_PERSON) return { ...base, id: 'finish-with-codex', minutes: 10, url: CHATGPT_URL, steps: (lang) => personSteps(repo, translator(lang)) };
  if (aiMode === AI_MODE_AUTOMATION) return { ...base, id: 'finish-with-copilot', minutes: 10, url: AUTOMATION_URL, extraUrl: procedureUrl(repo) };
  return null;
}

/** The message for ChatGPT: ONLY the number (where the comment lies, a note and not an order: the procedure takes the work from the queue) and the link to the procedure. It takes no title and no text of the task, so foreign text cannot get into it. */
export function startMessage({ number, repo, branch, lang }) {
  if (!Number.isSafeInteger(number) || number <= 0) throw new Error('startMessage: the number of the task must be a positive integer');
  return t('setup.startMode.message', { number, url: procedureUrl(repo, branch) }, lang);
}

/** The comment under a new task: what the person does, and the message to copy. */
export const startComment = ({ key, number, repo, branch, lang }) => [ackMarker(key), t('setup.startMode.comment.intro', { url: CHATGPT_URL, repo }, lang), '', '```text', startMessage({ number, repo, branch, lang }), '```', '', t('setup.startMode.comment.next', {}, lang)].join('\n');

/** The lines of the closing comment after the link to the first task: the message is under it, or (it could not be written there) the message itself. */
export const firstTaskNote = ({ written, number, repo, lang }) => (written ? [t('setup.startMode.firstTask.written', {}, lang)] : [t('setup.startMode.firstTask.failed', {}, lang), '', '```text', startMessage({ number, repo, lang }), '```']);
