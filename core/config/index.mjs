// Project config loader. Project data lives in the project repo, never next to the teamwain code.
import { readFileSync, existsSync, realpathSync } from 'node:fs';
import { resolve, isAbsolute, relative, join } from 'node:path';
import { applyDefaults, validate } from './validate.mjs';
import { roleProblems } from './team-roles.mjs';
import { macosRunnerProblems } from './runners-macos.mjs';
import { legacyRegistryPath, upgradeDispatch } from './dispatch-legacy.mjs';
import { appConfigProblems } from '#core/profiles/catalog.mjs';
import { siteProblems } from '#core/sites/sites.mjs';
import { hostProblems } from '#core/github/host.mjs';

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

const INVALID_JSON = 'INVALID_JSON';
function readJson(file, what) {
  if (!existsSync(file)) throw new Error(`${what} not found: ${file}`);
  const text = readFileSync(file, 'utf8');
  try {
    return JSON.parse(text);
  } catch (e) {
    // T94m: the message of JSON.parse quotes the file (a secret may stand there), so only the line it names is passed on, and no `cause`.
    const line = / \(line (\d+) column \d+\)$/.exec(e.message)?.[1];
    throw Object.assign(new Error(`${what} is not valid JSON (${file}${line ? `, line ${line}` : ''})`), { code: INVALID_JSON });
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
  const errors = [...validate(schema, config), ...(typeof config.project?.host === 'string' ? hostProblems(config.project.host) : []), ...roleProblems(config.trust), ...siteProblems(config.trust?.sites), ...appConfigProblems(config.app), ...macosRunnerProblems(config.runners)];
  if (errors.length) throw new Error(`Invalid ${CONFIG_FILE}:\n  ${errors.join('\n  ')}`);
  return config;
}

export function loadProjectConfig(root = projectRoot()) {
  const file = resolve(root, CONFIG_FILE);
  // Review of PR #32: the control file itself must not be a symlink (a protected name pointing at an unprotected file).
  if (existsSync(file) && realpathSync(file) !== join(realpathSync(resolve(root)), CONFIG_FILE)) throw new Error(`${CONFIG_FILE} must not be a symlink`);
  return parseProjectConfig(readJson(file, CONFIG_FILE));
}

export const DEFAULT_STATE_LINE = 'Teamwain';
/** The word that starts the state line of the Dispatcher (`names.stateLine`). A config that cannot be read = the default: the state text must not fail on it. */
export function stateLineName(root = projectRoot()) {
  try { return loadProjectConfig(root).names?.stateLine ?? DEFAULT_STATE_LINE; } catch { return DEFAULT_STATE_LINE; }
}

/** JSON at `path` (relative to the project root, must stay inside it); `label` = the config key for the messages. */
function readInside(root, path, label, what) {
  const abs = resolve(root, path);
  const rel = relative(resolve(root), abs);
  if (rel.startsWith('..') || isAbsolute(rel)) throw new Error(`${label} points outside the project root: ${path}`);
  // A symlink inside the project must not lead outside it either (review of PR #28).
  if (existsSync(abs)) {
    // Review of PR #32: no symlink anywhere on the path, even inside the root (a protected name pointing at an unprotected file
    // would let a change of the real file pass as risk A).
    if (realpathSync(abs) !== join(realpathSync(resolve(root)), relative(resolve(root), abs))) throw new Error(`${label} resolves outside the project root (symlink): ${path}`);
    const realRel = relative(realpathSync(resolve(root)), realpathSync(abs));
    if (realRel.startsWith('..') || isAbsolute(realRel)) throw new Error(`${label} resolves outside the project root (symlink): ${path}`);
  }
  return readJson(abs, what);
}

/** T94m: the Dispatcher data as written + the older registry file next to it (null = there is none; `error` = it cannot be read, `notJson` = because it is not valid JSON). */
export function readDispatchSource(root = projectRoot(), { files } = loadProjectConfig(root)) {
  const raw = readInside(root, files.dispatch, 'files.dispatch', 'Project file "dispatch"');
  const path = legacyRegistryPath(files.dispatch);
  if (path === files.dispatch || !existsSync(resolve(root, path))) return { raw, registry: null };
  try { return { raw, registry: { path, data: readInside(root, path, path, path) } }; } catch (e) { return { raw, registry: { path, error: path, notJson: e.code === INVALID_JSON } }; }
}

/** Load a data JSON named in `files.<name>` (path relative to the project root, must stay inside it). `dispatch` comes in today's notation (T94m). */
export function loadProjectFile(name, root = projectRoot()) {
  const config = loadProjectConfig(root);
  const { files } = config;
  if (!(name in files)) throw new Error(`Unknown project file "${name}" (known: ${Object.keys(files).join(', ')})`);
  if (name === 'dispatch') { const { raw, registry } = readDispatchSource(root, config); return upgradeDispatch(raw, registry).data; }
  return readInside(root, files[name], `files.${name}`, `Project file "${name}"`);
}

/**
 * Files that steer the factory itself (teamwain.config.json and every data file it points to). Changing them changes who is trusted,
 * which adapters run and which risk rules apply, so they are always risk B and never taken by an unattended Routine (review of PR #28).
 */
export function protectedProjectPaths(root = projectRoot()) {
  const config = loadProjectConfig(root);
  let semgrepDir;
  if (config.files.semgrep) { try { semgrepDir = loadProjectFile('semgrep', root)?.configDir; } catch { /* unreadable data = default dir */ } }
  return protectedPathsOf(config, { semgrepDir });
}

/** The same list for a config that is already parsed (pure): the captain reads its config from the default branch (core/train/cli/context.mjs). The ONE place that decides which files are protected. */
export function protectedPathsOf(config, { semgrepDir } = {}) {
  // Review of PR #44: a files.* entry may be a directory (an adapter state dir) - protect everything under it too (`p/**` is harmless for a file).
  const files = Object.values(config.files).flatMap((p) => [p, `${p}/**`]);
  // Port fix (review PR #78): the Semgrep rules dir and `.semgrepignore` steer a security gate like a data file (upstream: protected via PM's risk.json).
  const semgrep = config.files.semgrep ? [`${typeof semgrepDir === 'string' ? semgrepDir : '.semgrep'}/**`, '**/.semgrepignore'] : [];
  // T94m: the older registry file steers the target repos like the data it stands next to; protected even while it does not exist (a PR that adds it is a change of the factory).
  const registry = config.files.dispatch ? [legacyRegistryPath(config.files.dispatch)] : [];
  // T94q: the list of today's approvals decides whether merging and deploying may be switched on.
  const approvals = config.takeover?.approvals ? [config.takeover.approvals] : [];
  return [...new Set([CONFIG_FILE, ...files, ...registry, ...approvals, findingsAllowlistPath(config), ...semgrep])];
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
