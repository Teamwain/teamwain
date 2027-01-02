// Options come from config.adapterOptions['build-codemagic']: the NAME of the token variable, the app id and the workflow id(s) (identifiers, not secrets). The token itself only from the environment.
import { DEFAULT_TOKEN_ENV, ENV_NAME_RE, ID_RE, LABEL_RE, MAX_LABELS, MAX_WORKFLOWS, OPTIONS_KEY, PLACEHOLDER_RE, REF_RE, WORKFLOW_ID_RE, WORKFLOW_NAME_RE } from './constants.mjs';

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
const at = (k) => `adapterOptions.${OPTIONS_KEY}.${k}`;

/** @returns {{tokenEnv: string, appId: string, workflowId: string|undefined, workflows: Record<string,string>}} validated; throws a message with option keys only (never a value of a secret). */
export function readOptions(ctx = {}) {
  const raw = ctx?.config?.adapterOptions?.[OPTIONS_KEY];
  if (!isObj(raw)) throw new Error(`${OPTIONS_KEY}: adapterOptions.${OPTIONS_KEY} is missing`);
  const tokenEnv = raw.tokenEnv ?? DEFAULT_TOKEN_ENV;
  if (typeof tokenEnv !== 'string' || !ENV_NAME_RE.test(tokenEnv)) throw new Error(`${at('tokenEnv')} must be the NAME of an environment variable (A-Z, 0-9, _), never the token`);
  if (typeof raw.appId !== 'string' || !ID_RE.test(raw.appId) || PLACEHOLDER_RE.test(raw.appId)) throw new Error(`${at('appId')} is empty, a placeholder or not a valid application id`);
  if (raw.workflowId !== undefined && (typeof raw.workflowId !== 'string' || !WORKFLOW_ID_RE.test(raw.workflowId) || PLACEHOLDER_RE.test(raw.workflowId))) throw new Error(`${at('workflowId')} is empty, a placeholder or not a valid workflow id`);
  const workflows = raw.workflows ?? {};
  if (!isObj(workflows) || Object.keys(workflows).length > MAX_WORKFLOWS) throw new Error(`${at('workflows')} must be an object name -> workflow id (at most ${MAX_WORKFLOWS})`);
  for (const [name, id] of Object.entries(workflows)) {
    if (!WORKFLOW_NAME_RE.test(name) || typeof id !== 'string' || !WORKFLOW_ID_RE.test(id) || PLACEHOLDER_RE.test(id)) throw new Error(`${at('workflows')}.${name.slice(0, 40)} is not a valid name -> workflow id pair`);
  }
  if (raw.workflowId === undefined && Object.keys(workflows).length === 0) throw new Error(`${at('workflowId')} is missing (or list the workflows in ${at('workflows')})`);
  return { tokenEnv, appId: raw.appId, workflowId: raw.workflowId, workflows };
}

/** The workflow id for the requested NAME (never a raw id from the command line); no name = the default `workflowId`. @returns {{id: string}|{error: string}} */
export function pickWorkflow(options, name) {
  if (name === undefined || name === null || name === '') return options.workflowId ? { id: options.workflowId } : { error: `no workflow named: set ${at('workflowId')} or pass one of ${Object.keys(options.workflows).join(', ')}` };
  if (typeof name !== 'string' || !Object.hasOwn(options.workflows, name)) return { error: `unknown workflow "${String(name).slice(0, 40)}" (the names are listed in ${at('workflows')})` };
  return { id: options.workflows[name] };
}

/** `main` / `refs/heads/main` → `{ branch }`, `refs/tags/v1` → `{ tag }`; anything else is refused. @returns {{branch: string}|{tag: string}|{error: string}} */
export function parseRef(ref) {
  const s = String(ref ?? '');
  const tag = s.startsWith('refs/tags/');
  const name = s.replace(/^refs\/(?:heads|tags)\//, '');
  if (!REF_RE.test(name) || name.includes('..') || name.includes('//') || name.endsWith('/') || name.endsWith('.lock')) return { error: 'ref must be a branch (main, refs/heads/<b>) or a tag (refs/tags/<t>) of safe characters' };
  return tag ? { tag: name } : { branch: name };
}

/** @returns {{labels: string[]}|{error: string}} */
export function parseLabels(labels) {
  if (labels === undefined || labels === null) return { labels: [] };
  if (!Array.isArray(labels) || labels.length > MAX_LABELS || !labels.every((l) => typeof l === 'string' && LABEL_RE.test(l))) return { error: `labels must be a list of at most ${MAX_LABELS} short tags (letters, digits, . _ : -)` };
  return { labels };
}
