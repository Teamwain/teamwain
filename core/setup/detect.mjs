// core/setup/detect.mjs — T67 (#616): what state is the target directory in? `teamwain setup` branches on it:
//   fresh     nothing of the factory is there            -> `init` writes everything (as before)
//   installed teamwain.config.json + .teamwain/manifest.json -> the wizard only adds what is missing (e.g. AI switched on later)
//   foreign   a config / manifest / vars file without the pair, or files `init` would write (a manual or older installation, a project with its own `.claude/**`)
//                                                            -> the wizard adopts the project: fills the config, tracks identical files, leaves different ones to the project
// Pure apart from reading the existence of three files (through the symlink checks of core/init).
import { CONFIG_FILE } from '#core/config/index.mjs';
import { stateOf } from '#core/init/fs-safe.mjs';
import { MANIFEST_FILE } from '#core/init/manifest.mjs';
import { VARS_FILE } from '#core/init/project.mjs';
import { t } from '#core/i18n/index.mjs';

export const STATES = Object.freeze(['fresh', 'installed', 'foreign']);

/**
 * @param {string} root real project root
 * @param {{ conflicts?: boolean }} [o] `conflicts` = `init` would hit an existing file (the caller asked it with a dry run) although no factory file is there
 * @returns {{ state: 'fresh'|'installed'|'foreign', reason: 'fresh'|'installed'|'foreign'|'foreignFiles' }} `reason` = the key of the sentence for the plan
 */
export function detectState(root, { conflicts = false } = {}) {
  const has = (f) => stateOf(root, f) === 'file';
  const [config, manifest, vars] = [CONFIG_FILE, MANIFEST_FILE, VARS_FILE].map(has);
  if (config && manifest) return { state: 'installed', reason: 'installed' };
  if (config || manifest || vars) return { state: 'foreign', reason: 'foreign' };
  if (conflicts) return { state: 'foreign', reason: 'foreignFiles' };
  return { state: 'fresh', reason: 'fresh' };
}

/** The one sentence about the state, for the plan and the report. */
export const stateSentence = (detected, lang) => t(`setup.adopt.state.${detected.reason}`, {}, lang);
