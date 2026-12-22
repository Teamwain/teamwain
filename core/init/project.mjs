// core/init/project.mjs — what `init` / `sync` read from a project: config, template variables, the release-train data (all through the symlink checks).
import { CONFIG_FILE, loadProjectConfig, loadProjectFile } from '#core/config/index.mjs';
import { flatten } from '#core/templates/context.mjs';
import { readText, stateOf } from './fs-safe.mjs';
import { MANIFEST_FILE, parseManifest } from './manifest.mjs';

export const VARS_FILE = 'teamwain.templates.json';

/** Variables of the project that are NOT part of the config (`teamwainDir`, paths, rule globs ...): `{ "vars": { ... } }`. */
export function loadVars(root) {
  if (stateOf(root, VARS_FILE) === 'missing') return {};
  let data;
  try { data = JSON.parse(readText(root, VARS_FILE)); } catch (e) { throw new Error(`${VARS_FILE} is not valid JSON: ${e.message}`); }
  if (data?.schemaVersion !== 1 || data.vars === null || typeof data.vars !== 'object' || Array.isArray(data.vars)) throw new Error(`${VARS_FILE}: expected { "schemaVersion": 1, "vars": { ... } }`);
  return flatten(data.vars);
}

export const loadManifest = (root) => parseManifest(stateOf(root, MANIFEST_FILE) === 'missing' ? null : readText(root, MANIFEST_FILE));

/** Config (defaults applied), vars, release-train data and Dispatcher data (undefined when the file is not set / does not exist yet / does not parse), manifest. */
export function loadProject(root) {
  if (stateOf(root, CONFIG_FILE) === 'missing') throw new Error(`${CONFIG_FILE} not found in ${root} (run \`teamwain init\` first)`);
  const config = loadProjectConfig(root);
  const rt = config.files?.releaseTrain;
  const releaseTrain = rt && stateOf(root, rt) === 'file' ? loadProjectFile('releaseTrain', root) : undefined;
  // T6e: the Dispatcher data only decides whether the canary workflow is rendered; unreadable = unknown (the old behaviour), never an error of sync.
  const dp = config.files?.dispatch;
  let dispatch;
  try { dispatch = dp && stateOf(root, dp) === 'file' ? loadProjectFile('dispatch', root) : undefined; } catch { dispatch = undefined; }
  return { config, vars: loadVars(root), releaseTrain, dispatch, manifest: loadManifest(root) };
}
