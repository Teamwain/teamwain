// T21a (#409): `slop` config for the slop guard (core/checks/slop-guard.mjs). Two sources, both validated with the `slop` part of the project schema (fail closed):
//   - `slop` of teamwain.config.json (defaults filled in by the schema) - read from the TRUSTED copy of the project in the gate, so a PR cannot raise its own budget;
//   - a standalone file (`--config`, e.g. teamwain.slop.json of a repository that has no teamwain.config.json): a JSON object of the same shape.
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { applyDefaults, validate } from './validate.mjs';
import { loadProjectConfig, loadSchema, trustedDataRoot } from './index.mjs';

/** Standalone config file name used by repositories without teamwain.config.json (tovarna-dev). */
export const STANDALONE_SLOP_FILE = 'teamwain.slop.json';

/** Validate a parsed `slop` object against the project schema; returns it with defaults filled in or throws with all field errors. */
export function parseSlopConfig(raw, schema = loadSchema()) {
  const sub = schema.properties.slop;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('slop config must be a JSON object');
  const config = applyDefaults(sub, raw);
  const errors = validate(sub, config, 'slop');
  if (errors.length) throw new Error(`Invalid slop config:\n  ${errors.join('\n  ')}`);
  return config;
}

/** Relative path inside `dir`, not a symlink; the file is a control file (its change moves a budget), so it must not point elsewhere. */
function readStandalone(dir, file) {
  if (isAbsolute(file) || file.split('/').includes('..')) throw new Error(`slop config path must stay inside the project: ${file}`);
  const abs = join(dir, file);
  if (!existsSync(abs)) throw new Error(`slop config not found: ${file}`);
  if (lstatSync(abs).isSymbolicLink()) throw new Error(`slop config must not be a symlink: ${file}`);
  try { return JSON.parse(readFileSync(abs, 'utf8')); } catch (e) { throw new Error(`slop config is not valid JSON (${file}): ${e.message}`); }
}

/**
 * The slop config: `file` (standalone, relative to the trusted data root) or `slop` of teamwain.config.json of the trusted data root.
 * @param {{ file?: string, dataRoot?: string }} [o] `dataRoot` default = trusted root (gate) or the project root
 */
export function loadSlopConfig({ file, dataRoot = trustedDataRoot() } = {}) {
  if (file) return parseSlopConfig(readStandalone(dataRoot, file));
  return loadProjectConfig(dataRoot).slop;
}
