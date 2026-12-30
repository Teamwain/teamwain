// Project-owned list of local checks (files.localChecks, default deploy/local-checks.json). Replaces the upstream constants
// FAST_CHECKS / SIBLING_CHECKS / FUNCTIONS_TEST_CHECKS / EMULATOR_CHECKS / FULL_ONLY / SEC_GATE_CHECKS / PARALLEL_PREREQUISITES
// (<upstream> scripts/local-checks.mjs). Everything is validated on load and fails closed: a broken file is an error, never "no checks".
import { existsSync, realpathSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { loadProjectFile, projectRoot } from '#core/config/index.mjs';
import { TEAMWAIN_PLACEHOLDER } from './lib/teamwain-root.mjs';

export const CHECKS_FILE_KEY = 'localChecks';
/** Kinds in run order: fast (pre-push, plus fullOnly ones in check:full), then functions tests, sibling-repo checks, emulator checks. */
export const KINDS = ['fast', 'functions-tests', 'sibling', 'emulator'];
const NAME_RE = /^[A-Z][A-Z0-9_]*$/;
const ENV_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const PLACEHOLDER_RE = /\{([A-Z][A-Z0-9_]*)\}/g;
const CHECK_KEYS = new Set(['name', 'kind', 'argv', 'cwd', 'env', 'fullOnly', 'secGate', 'prerequisite', 'source', 'homePassthrough', 'homeCopy']);

/** Relative path inside the project: no absolute path, no `.` / `..` segments, no backslashes, no empty segments. */
export function isSafeRelPath(p) {
  return typeof p === 'string' && p.length > 0 && !p.includes('\\') && !p.includes('\0') && !isAbsolute(p) && !/^[A-Za-z]:/.test(p)
    && p.split('/').every((seg) => seg !== '' && seg !== '.' && seg !== '..');
}

/** Absolute directory for a check's `cwd` (null = project root). Throws when it leaves the root, also through a symlink. */
export function resolveCwd(root, cwd) {
  if (cwd === undefined || cwd === null) return resolve(root);
  if (!isSafeRelPath(cwd)) throw new Error(`cwd must be a relative path inside the project: ${JSON.stringify(cwd)}`);
  const abs = resolve(root, cwd);
  if (existsSync(abs)) {
    const rel = relative(realpathSync(resolve(root)), realpathSync(abs));
    if (rel.startsWith('..') || isAbsolute(rel)) throw new Error(`cwd resolves outside the project root (symlink): ${cwd}`);
  }
  return abs;
}

function validateEnv(env, where, errors) {
  if (env === undefined) return;
  if (!env || typeof env !== 'object' || Array.isArray(env)) { errors.push(`${where}.env: must be an object`); return; }
  for (const [k, v] of Object.entries(env)) {
    const ok = typeof v === 'string' || (v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).join() === 'append' && typeof v.append === 'string' && v.append.length > 0);
    if (!ENV_RE.test(k) || /^GIT_/i.test(k) || !ok) errors.push(`${where}.env.${k}: name must be a plain variable (not GIT_*), value a string or { "append": "<string>" }`);
  }
}

function validateCheck(c, i, siblingNames, seen, errors) {
  const where = `checks[${i}]`;
  if (!c || typeof c !== 'object' || Array.isArray(c)) { errors.push(`${where}: must be an object`); return; }
  for (const k of Object.keys(c)) if (!CHECK_KEYS.has(k)) errors.push(`${where}.${k}: unknown field`);
  if (typeof c.name !== 'string' || c.name.trim() === '') errors.push(`${where}.name: required non-empty string`);
  else if (seen.has(c.name)) errors.push(`${where}.name: duplicate "${c.name}"`);
  else seen.add(c.name);
  if (!KINDS.includes(c.kind)) errors.push(`${where}.kind: one of ${KINDS.join(', ')}`);
  if (!Array.isArray(c.argv) || c.argv.length === 0 || !c.argv.every((a) => typeof a === 'string')) errors.push(`${where}.argv: non-empty array of strings (no shell, one element per argument)`);
  else {
    const cmd = c.argv[0];
    if (cmd === '' || isAbsolute(cmd) || cmd.split('/').includes('..')) errors.push(`${where}.argv[0]: command must be a bare name or a relative path without ..`);
    // Review of PR #32: upstream substituted only arguments, never the command; and only sibling checks need a sibling path.
    if (/\{[A-Z][A-Z0-9_]*\}/.test(cmd)) errors.push(`${where}.argv[0]: placeholders are not allowed in the command`);
    for (const a of c.argv) for (const m of a.matchAll(PLACEHOLDER_RE)) {
      if (m[1] === TEAMWAIN_PLACEHOLDER) continue; // reserved: root of the teamwain code, allowed for every kind (not in the command)
      if (!siblingNames.includes(m[1])) errors.push(`${where}.argv: placeholder {${m[1]}} has no entry in siblings`);
      else if (c.kind !== 'sibling' && c.kind !== 'emulator') errors.push(`${where}.argv: placeholder {${m[1]}} only allowed for kind "sibling" or "emulator"`);
    }
  }
  if (c.source !== undefined && (typeof c.source !== 'string' || c.source === '')) errors.push(`${where}.source: non-empty string (documentation only, e.g. file:line)`);
  if (c.cwd !== undefined && !isSafeRelPath(c.cwd)) errors.push(`${where}.cwd: relative path inside the project (no .., no absolute path)`);
  validateEnv(c.env, where, errors);
  for (const flag of ['fullOnly', 'secGate', 'prerequisite']) {
    if (c[flag] === undefined) continue;
    if (typeof c[flag] !== 'boolean') errors.push(`${where}.${flag}: boolean`);
    else if (c[flag] && c.kind !== 'fast') errors.push(`${where}.${flag}: only valid for kind "fast"`);
  }
  // POUCENI(#1275): every check gets its own empty HOME. `homePassthrough` (the check needs the real HOME, e.g. a persistent tool cache that cannot be copied)
  // and `homeCopy` (relative paths under the real HOME copied into the empty one, e.g. an emulator cache) are the only exceptions, per check.
  if (c.homePassthrough !== undefined && typeof c.homePassthrough !== 'boolean') errors.push(`${where}.homePassthrough: boolean`);
  if (c.homeCopy !== undefined && (!Array.isArray(c.homeCopy) || !c.homeCopy.every(isSafeRelPath))) errors.push(`${where}.homeCopy: array of relative paths (no .., no absolute path)`);
  if (c.homePassthrough && c.homeCopy !== undefined) errors.push(`${where}: homePassthrough and homeCopy are mutually exclusive`);
  if (c.secGate && c.prerequisite) errors.push(`${where}: secGate and prerequisite are mutually exclusive`);
}

/** SMYČKA-1: `keepWhenChanged` = [{ check, files }] — a fullOnly fast check that the fast run still runs when one of `files` changed. */
function validateKeep(cfg, errors) {
  if (cfg.keepWhenChanged === undefined) return;
  if (!Array.isArray(cfg.keepWhenChanged)) { errors.push('keepWhenChanged: must be an array'); return; }
  const fullOnly = new Set((Array.isArray(cfg.checks) ? cfg.checks : []).filter((c) => c?.kind === 'fast' && c.fullOnly === true).map((c) => c.name));
  cfg.keepWhenChanged.forEach((r, i) => {
    const where = `keepWhenChanged[${i}]`;
    if (!r || typeof r !== 'object' || Array.isArray(r)) { errors.push(`${where}: must be an object`); return; }
    for (const k of Object.keys(r)) if (!['check', 'files'].includes(k)) errors.push(`${where}.${k}: unknown field`);
    if (!fullOnly.has(r.check)) errors.push(`${where}.check: must name a fast check with fullOnly (got ${JSON.stringify(r.check)})`);
    if (!Array.isArray(r.files) || r.files.length === 0 || !r.files.every(isSafeRelPath)) errors.push(`${where}.files: non-empty array of relative paths inside the project`);
  });
}

/** Throws one Error listing every problem. Returns the config unchanged when valid. */
export function validateChecksFile(cfg) {
  const errors = [];
  if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) throw new Error('local-checks.json: must be an object');
  if (cfg.schemaVersion !== 1) errors.push('schemaVersion: must be 1');
  for (const k of Object.keys(cfg)) if (!['schemaVersion', 'siblings', 'checks', 'keepWhenChanged'].includes(k)) errors.push(`${k}: unknown field`);
  const siblings = cfg.siblings ?? {};
  if (typeof siblings !== 'object' || Array.isArray(siblings) || siblings === null) errors.push('siblings: must be an object');
  else {
    for (const [n, s] of Object.entries(siblings)) {
      if (!NAME_RE.test(n)) errors.push(`siblings.${n}: name must match ${NAME_RE.source}`);
      if (n === TEAMWAIN_PLACEHOLDER) errors.push(`siblings.${n}: name is reserved (root of the teamwain code)`);
      if (!s || typeof s.path !== 'string' || s.path === '' || isAbsolute(s.path) || s.path.includes('\\')) errors.push(`siblings.${n}.path: relative path to the sibling repo (e.g. ../app)`);
      if (s?.marker !== undefined && !isSafeRelPath(s.marker)) errors.push(`siblings.${n}.marker: relative file inside the sibling repo`);
      for (const k of Object.keys(s ?? {})) if (!['path', 'marker'].includes(k)) errors.push(`siblings.${n}.${k}: unknown field`);
    }
  }
  if (!Array.isArray(cfg.checks) || cfg.checks.length === 0) errors.push('checks: required non-empty array');
  else {
    const names = typeof siblings === 'object' && siblings ? Object.keys(siblings) : [];
    const seen = new Set();
    cfg.checks.forEach((c, i) => validateCheck(c, i, names, seen, errors));
    const rank = (c) => KINDS.indexOf(c?.kind);
    if (cfg.checks.some((c, i) => i > 0 && rank(c) >= 0 && rank(cfg.checks[i - 1]) > rank(c))) errors.push(`checks: must be ordered by kind (${KINDS.join(' → ')})`);
  }
  validateKeep(cfg, errors);
  if (errors.length) throw new Error(`Invalid local-checks.json:\n  ${errors.join('\n  ')}`);
  return cfg;
}

/** Load and validate; a missing or corrupt file is an error. */
export function loadChecksFile(root = projectRoot()) {
  return validateChecksFile(loadProjectFile(CHECKS_FILE_KEY, root));
}

/** Checks of one kind in file order, as the tuples the runner uses. */
export const checksOf = (cfg, kind) => cfg.checks.filter((c) => c.kind === kind);

/** Prefix for the pre-push run: fast checks minus the full-only ones. Same behaviour as upstream prePushChecks(). */
/** `keep` = names of fullOnly checks this run still runs (keep.mjs). */
export const prePushChecks = (cfg, { keep = new Set() } = {}) => checksOf(cfg, 'fast').filter((c) => !c.fullOnly || keep.has(c.name));
