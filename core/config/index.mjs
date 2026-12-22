// Project config loader. Project data lives in the project repo, never next to the teamwain code.
import { readFileSync, existsSync, realpathSync } from 'node:fs';
import { resolve, isAbsolute, relative, join } from 'node:path';
import { applyDefaults, validate } from './validate.mjs';
import { roleProblems } from './team-roles.mjs';
import { macosRunnerProblems } from './runners-macos.mjs';
import { appConfigProblems } from '#core/profiles/catalog.mjs';

export const CONFIG_FILE = 'teamwain.config.json';
export const SCHEMA_FILE = resolve(import.meta.dirname, '..', '..', 'schemas', 'teamwain.config.schema.json');

/** Project root: TEAMWAIN_PROJECT_ROOT, then GITHUB_WORKSPACE, then cwd. Never derived from code location. */
export function projectRoot(env = process.env, cwd = process.cwd()) {
  return resolve(env.TEAMWAIN_PROJECT_ROOT || env.GITHUB_WORKSPACE || cwd);
}

/** T12a3: in the gate the project data (config, scanner allowlist) come from the TRUSTED copy named here; the PR tree (`projectRoot`) is only what is scanned. */
export const TRUSTED_ROOT_ENV = 'TEAMWAIN_TRUSTED_ROOT';
/** Root of the trusted project data: TEAMWAIN_TRUSTED_ROOT when set (gate), else `fallback` (local runs: the project itself). */
export function trustedDataRoot(env = process.env, fallback = projectRoot(env)) {
  return env[TRUSTED_ROOT_ENV] ? resolve(env[TRUSTED_ROOT_ENV]) : fallback;
}

function readJson(file, what) {
  if (!existsSync(file)) throw new Error(`${what} not found: ${file}`);
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (e) {
    throw new Error(`${what} is not valid JSON (${file}): ${e.message}`);
  }
}

export function loadSchema() {
  return readJson(SCHEMA_FILE, 'Config schema');
}

/** Validate a parsed config object; returns it with defaults filled in or throws with all field errors. */
export function parseProjectConfig(raw, schema = loadSchema()) {
  const config = applyDefaults(schema, raw);
  // T8g: a role login outside trust.actors is refused here (the schema cannot say "subset of").
  // T14d: `app.undecided` only with the default profile (the schema cannot say "only together with"; one source: core/profiles/catalog.mjs).
  const errors = [...validate(schema, config), ...roleProblems(config.trust), ...appConfigProblems(config.app), ...macosRunnerProblems(config.runners)];
  if (errors.length) throw new Error(`Invalid ${CONFIG_FILE}:\n  ${errors.join('\n  ')}`);
  return config;
}

export function loadProjectConfig(root = projectRoot()) {
  const file = resolve(root, CONFIG_FILE);
  // Review of PR #32: the control file itself must not be a symlink (a protected name pointing at an unprotected file).
  if (existsSync(file) && realpathSync(file) !== join(realpathSync(resolve(root)), CONFIG_FILE)) throw new Error(`${CONFIG_FILE} must not be a symlink`);
  return parseProjectConfig(readJson(file, CONFIG_FILE));
}

/** Load a data JSON named in `files.<name>` (path relative to the project root, must stay inside it). */
export function loadProjectFile(name, root = projectRoot()) {
  const { files } = loadProjectConfig(root);
  if (!(name in files)) throw new Error(`Unknown project file "${name}" (known: ${Object.keys(files).join(', ')})`);
  const abs = resolve(root, files[name]);
  const rel = relative(resolve(root), abs);
  if (rel.startsWith('..') || isAbsolute(rel)) throw new Error(`files.${name} points outside the project root: ${files[name]}`);
  // A symlink inside the project must not lead outside it either (review of PR #28).
  if (existsSync(abs)) {
    // Review of PR #32: no symlink anywhere on the path, even inside the root (a protected name pointing at an unprotected file
    // would let a change of the real file pass as risk A).
    if (realpathSync(abs) !== join(realpathSync(resolve(root)), relative(resolve(root), abs))) throw new Error(`files.${name} resolves outside the project root (symlink): ${files[name]}`);
    const realRel = relative(realpathSync(resolve(root)), realpathSync(abs));
    if (realRel.startsWith('..') || isAbsolute(realRel)) throw new Error(`files.${name} resolves outside the project root (symlink): ${files[name]}`);
  }
  return readJson(abs, `Project file "${name}"`);
}

/**
 * Files that steer the factory itself (teamwain.config.json and every data file it points to). Changing them changes who is trusted,
 * which adapters run and which risk rules apply, so they are always risk B and never taken by an unattended Routine (review of PR #28).
 */
export function protectedProjectPaths(root = projectRoot()) {
  const config = loadProjectConfig(root);
  // Review of PR #44: a files.* entry may be a directory (an adapter state dir) - protect everything under it too (`p/**` is harmless for a file).
  const files = Object.values(config.files).flatMap((p) => [p, `${p}/**`]);
  // Port fix (review PR #78): the Semgrep rules dir and `.semgrepignore` steer a security gate like a data file (upstream: protected via PM's risk.json).
  let semgrepDir = '.semgrep';
  if (config.files.semgrep) { try { const d = loadProjectFile('semgrep', root); if (typeof d?.configDir === 'string') semgrepDir = d.configDir; } catch { /* unreadable data = default dir */ } }
  const semgrep = config.files.semgrep ? [`${semgrepDir}/**`, '**/.semgrepignore'] : [];
  return [...new Set([CONFIG_FILE, ...files, findingsAllowlistPath(config), ...semgrep])];
}

export const DEFAULT_FINDINGS_DIR = 'docs/ledgers/findings';
export const FINDINGS_ALLOWLIST_NAME = 'verify-allowlist.json';

/**
 * Allowlist of commands `findings verify` may execute. Only teamwain.config.json decides where it is (never a file inside the ledger,
 * which sessions edit routinely), and the file is a protected control file (review of PR #30; upstream kept it in reviewed code).
 */
export function findingsAllowlistPath(config) {
  return config.findings?.allowlistFile ?? `${config.findings?.dir ?? DEFAULT_FINDINGS_DIR}/${FINDINGS_ALLOWLIST_NAME}`;
}
