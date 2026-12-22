// Ported from <upstream> scripts/findings/lib/model.mjs @ 9e9928a761237dd9cd9611c59687ae68c0bf097c (UPSTREAM.md)
// core/findings/lib/model.mjs — paths, schema and loading of findings (C6, D98).
//
// The only place that knows WHERE findings live and WHICH states exist. The ledger location, prefix, sibling
// ledgers and legacy-id shapes come from the project, never from this code:
//
//   precedence (highest first), per key:
//     1. <dir>/findings.config.json   ledger-local file (existing ledgers keep working; snake_case keys, e.g. legacy_ledger)
//     2. teamwain.config.json          `findings` block (dir, prefix, legacyLedger, siblings, allowlistFile) + `project.*`
//     3. defaults below               generic: no legacy ids, no siblings, no cross-repo links
//
// `dir` itself can only come from teamwain.config.json (the ledger file lives inside it).
// A root without teamwain.config.json (a sibling ledger) is read from its findings.config.json alone.

import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { CONFIG_FILE as PROJECT_CONFIG_FILE, loadProjectConfig, projectRoot, findingsAllowlistPath, DEFAULT_FINDINGS_DIR as CONFIG_DEFAULT_DIR, FINDINGS_ALLOWLIST_NAME } from '#core/config/index.mjs';
import { splitFinding, HeaderError } from './yaml.mjs';

export const DEFAULT_FINDINGS_DIR = CONFIG_DEFAULT_DIR;
export const DEFAULT_PREFIX = 'FND';
export const INBOX_FILE = 'INBOX.md';
export const BASELINE_FILE = 'baseline.json';
export const CONFIG_FILE = 'findings.config.json';
export const ALLOWLIST_FILE_NAME = FINDINGS_ALLOWLIST_NAME;

// D98 b
export const MAIN_STATES = ['INBOX', 'OPEN', 'FIXED', 'CLOSED'];
export const TERMINAL_STATES = ['WONTFIX', 'DUPLICATE', 'NOT-A-BUG'];
export const MIGRATION_STATES = ['UNVERIFIED'];
export const STATES = [...MAIN_STATES, ...TERMINAL_STATES, ...MIGRATION_STATES];
/** States counted as open debt in the overview. */
export const OPEN_LIKE = ['INBOX', 'OPEN', 'UNVERIFIED'];

export const AREAS = ['app', 'web', 'admin', 'backend', 'email', 'obsah', 'nastroje'];
export const SEVERITIES = ['P0', 'P1', 'P2', 'P3'];
// Optional labels; `security` + open state + P0–P2 is `sensitive` (D101 e).
export const LABELS = ['security'];
export const REQUIRED = ['type', 'repo', 'id', 'title', 'status', 'area', 'severity', 'source'];
export const COMMIT_RE = /^[0-9a-f]{7,40}$/;

const PREFIX_RE = /^[A-Z]{2,5}$/;

function readJsonFile(path, what) {
  try {
    return JSON.parse(readFileSync(path, 'utf8').replace(/^﻿/, '')); // BOM from Windows editors
  } catch (err) {
    throw new Error(`${what}: ${err.message}`);
  }
}

/** Project config of `root`, or null when `root` has none (a sibling ledger). A broken config is an error. */
function projectConfigOf(root) {
  return existsSync(join(root, PROJECT_CONFIG_FILE)) ? loadProjectConfig(root) : null;
}

/** Ledger directory (relative to `root`) as configured in teamwain.config.json, else the generic default. */
export function findingsRel(root = projectRoot()) {
  return projectConfigOf(root)?.findings?.dir ?? DEFAULT_FINDINGS_DIR;
}

export function findingsDir(root = projectRoot()) {
  return join(root, findingsRel(root));
}

/** Prefixes of sibling ledgers joined into the default cross-ledger link pattern (`APP-\d{3,}`), or null for none. */
const crossPatternOf = (siblings) => {
  const prefixes = Object.keys(siblings);
  return prefixes.length ? prefixes.map((p) => String.raw`${p}-\d{3,}`).join('|') : null;
};

/**
 * Configuration of the ledger in `root`. A broken file is an error (a silent fallback would
 * file findings of another repo under the wrong prefix).
 */
export function repoConfig(root = projectRoot()) {
  const proj = projectConfigOf(root);
  const tf = proj?.findings ?? {};
  const dir = tf.dir ?? DEFAULT_FINDINGS_DIR;
  const file = join(root, dir, CONFIG_FILE);
  let local = {};
  if (existsSync(file)) {
    local = readJsonFile(file, `${dir}/${CONFIG_FILE}`);
    if (local === null || typeof local !== 'object' || Array.isArray(local)) {
      throw new Error(`${dir}/${CONFIG_FILE}: must be an object {repo, prefix, …}`);
    }
  }
  const repo = local.repo ?? proj?.project.repo.split('/').pop();
  if (typeof repo !== 'string' || repo.trim() === '') throw new Error(`${CONFIG_FILE}: missing \`repo\` (set project.repo in ${PROJECT_CONFIG_FILE})`);
  const prefix = local.prefix ?? tf.prefix ?? DEFAULT_PREFIX;
  if (typeof prefix !== 'string' || !PREFIX_RE.test(prefix)) throw new Error(`${CONFIG_FILE}: \`prefix\` must be 2–5 capital letters`);
  const siblings = local.siblings ?? tf.siblings ?? {};
  const legacyPattern = local.legacy_id_pattern ?? null;
  const foreignPattern = local.foreign_legacy_id_pattern ?? null;
  const crossPattern = local.cross_repo_pattern ?? crossPatternOf(siblings);
  const never = /(?!)/;
  const wrap = (p) => (p ? new RegExp(`^(?:${p})$`) : never);
  return {
    repo,
    prefix,
    dir,
    legacyLedger: local.legacy_ledger ?? tf.legacyLedger ?? null,
    baseRef: local.base_ref ?? `origin/${proj?.project.defaultBranch ?? 'main'}`,
    // Never from findings.config.json inside the ledger (sessions edit it): only teamwain.config.json decides (review of PR #30).
    allowlistFile: findingsAllowlistPath(proj ?? { findings: tf }),
    siblings,
    idRe: new RegExp(String.raw`^${prefix}-\d{3}$`),
    fileRe: new RegExp(String.raw`^${prefix}-\d{3}\.md$`),
    legacyRe: wrap(legacyPattern),
    foreignLegacyRe: foreignPattern ? wrap(foreignPattern) : null,
    legacyScanRe: () => (legacyPattern ? new RegExp(`(?<![A-Za-z0-9-])(${legacyPattern})`, 'g') : never),
    crossRe: wrap(crossPattern),
  };
}

/** Number from an id of any ledger (`ABC-044` → 44). */
export function idToNumber(id) {
  return Number(id.slice(id.indexOf('-') + 1));
}

export function numberToId(n, prefix = DEFAULT_PREFIX) {
  if (!Number.isInteger(n) || n < 1 || n > 999) throw new Error(`finding number out of range 1–999: ${n}`);
  return `${prefix}-${String(n).padStart(3, '0')}`;
}

/**
 * Loads all `<PREFIX>-###.md` files. A parse error is not thrown but returned as `parseError`, so lint
 * reports ALL broken files at once.
 */
export function loadFindings(root = projectRoot()) {
  const cfg = repoConfig(root);
  const dir = join(root, cfg.dir);
  if (!existsSync(dir)) return [];
  const out = [];
  for (const name of readdirSync(dir).sort()) {
    // Only <PREFIX>-###.md are findings; README.md, INBOX.md and other documents in the folder are skipped.
    if (!cfg.fileRe.test(name)) continue;
    const rel = `${cfg.dir}/${name}`;
    const content = readFileSync(join(dir, name), 'utf8');
    const repo = { repo: cfg.repo, prefix: cfg.prefix };
    try {
      const { header, body } = splitFinding(content);
      out.push({ file: rel, name, header, body, content, ...repo });
    } catch (err) {
      if (!(err instanceof HeaderError)) throw err;
      out.push({ file: rel, name, header: null, body: '', content, parseError: err.message, ...repo });
    }
  }
  return out;
}

/** Ids from the legacy ledger (`###` headings), so `related`/`legacy_id` links can be verified. No legacy ledger = none. */
export function loadLegacyIds(root = projectRoot()) {
  const cfg = repoConfig(root);
  if (!cfg.legacyLedger) return new Set();
  // legacy_ledger may come from findings.config.json inside the ledger (sessions edit it): it must stay inside the project root,
  // also through symlinks (review of PR #30; upstream had a fixed path).
  const p = resolve(root, cfg.legacyLedger);
  const inside = (abs) => { const r = relative(resolve(root), abs); return r !== '' && !r.startsWith('..') && !isAbsolute(r); };
  if (!inside(p)) throw new Error(`legacy_ledger points outside the project root: ${cfg.legacyLedger}`);
  if (!existsSync(p)) return new Set();
  const real = relative(realpathSync(resolve(root)), realpathSync(p));
  if (real === '' || real.startsWith('..') || isAbsolute(real)) throw new Error(`legacy_ledger resolves outside the project root (symlink): ${cfg.legacyLedger}`);
  const ids = new Set();
  for (const line of readFileSync(p, 'utf8').split('\n')) {
    if (!line.startsWith('### ')) continue;
    for (const m of line.matchAll(cfg.legacyScanRe())) ids.add(m[1]);
  }
  return ids;
}

export function loadAllowlist(root = projectRoot()) {
  const p = join(root, repoConfig(root).allowlistFile);
  if (!existsSync(p)) return [];
  const data = JSON.parse(readFileSync(p, 'utf8'));
  return (data.commands ?? []).map((c) => ({ ...c, re: new RegExp(c.pattern) }));
}

/** The allowlist entry that matches the WHOLE command. */
export function matchAllowlist(command, allowlist) {
  if (typeof command !== 'string') return null;
  return allowlist.find((c) => c.re.test(command)) ?? null;
}

export function loadBaseline(root = projectRoot()) {
  const p = join(findingsDir(root), BASELINE_FILE);
  if (!existsSync(p)) return null;
  return JSON.parse(readFileSync(p, 'utf8'));
}

export function countByStatus(findings) {
  const counts = Object.fromEntries(STATES.map((s) => [s, 0]));
  for (const f of findings) {
    if (f.header && STATES.includes(f.header.status)) counts[f.header.status]++;
  }
  return counts;
}
