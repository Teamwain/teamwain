// core/init/project.mjs — what `init` / `sync` read from a project: config, template variables, the release-train data (all through the symlink checks).
import { CONFIG_FILE, loadProjectConfig, loadProjectFile } from '#core/config/index.mjs';
import { flatten } from '#core/templates/context.mjs';
import { trainNames } from '#core/train/names.mjs';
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

/** A data file named in `files.<key>` of `config` (the config itself does not have to be on the disk yet); missing, damaged, linked or outside the project = undefined. */
function optionalData(root, config, key) {
  const path = config.files?.[key];
  try { return path && stateOf(root, path) === 'file' ? JSON.parse(readText(root, path)) : undefined; } catch { return undefined; }
}

/**
 * T74h (#883): the release-train and queue data a project has BEFORE `init` / the adoption, so the crons are right at once and not only after the next `sync`.
 * `config` = the one just made. `newConfig` (no config on the disk): train data with unusable `names` count as damaged; with a config of the project they stay an error of the rendering.
 */
export function existingData(root, config, { newConfig = false } = {}) {
  const releaseTrain = optionalData(root, config, 'releaseTrain');
  return { releaseTrain: newConfig && !trainNames(releaseTrain).ok ? undefined : releaseTrain, workQueue: optionalData(root, config, 'workQueue') };
}

/** Config (defaults applied), vars, release-train data, work queue data and Dispatcher data (undefined when the file is not set / does not exist yet / does not parse), manifest. */
export function loadProject(root) {
  if (stateOf(root, CONFIG_FILE) === 'missing') throw new Error(`${CONFIG_FILE} not found in ${root} (run \`teamwain init\` first)`);
  const config = loadProjectConfig(root);
  const rt = config.files?.releaseTrain;
  const releaseTrain = rt && stateOf(root, rt) === 'file' ? loadProjectFile('releaseTrain', root) : undefined;
  // T6e: the Dispatcher data only decides whether the canary workflow is rendered; unreadable = unknown (the old behaviour), never an error of sync.
  // T74f: the queue data only gives the time zone of the night summary, so the same holds for it.
  return { config, vars: loadVars(root), releaseTrain, workQueue: optionalData(root, config, 'workQueue'), dispatch: optionalData(root, config, 'dispatch'), manifest: loadManifest(root) };
}
