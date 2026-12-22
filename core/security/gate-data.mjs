// core/security/gate-data.mjs - data files of the T2d2 gates (`files.depsAudit`, `files.semgrep`): loading + validation.
// New in the port (generalisation, not upstream behaviour): upstream hard-coded the folders, the Semgrep scan dirs and the install location.
// Fail closed: not configured, missing, not JSON, a symlink / path outside the project (loadProjectFile) or a wrong shape = an ERROR (exit 2 in the CLIs), never "clean".
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { loadProjectConfig, loadProjectFile } from '#core/config/index.mjs';
import { isSafeRelPath } from '#core/checks/checks-file.mjs';

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
/** `<parent>/*` where `<parent>` is a safe relative path (one level only). */
const isParentGlob = (g) => typeof g === 'string' && g.endsWith('/*') && isSafeRelPath(g.slice(0, -2));

function load(name, root) {
  const config = loadProjectConfig(root);
  const rel = config.files?.[name];
  if (!rel) throw new Error(`files.${name} is not configured in teamwain.config.json`);
  const doc = loadProjectFile(name, root);
  if (!isObj(doc)) throw new Error(`files.${name} (${rel}): the file is not an object`);
  return { doc, rel, config };
}
const fail = (name, rel, problems) => { throw new Error(`files.${name} (${rel}): ${problems.join('; ')}`); };

/** Folders of the dependency audit: `{ dirs, dirGlobs }`. At least one of them must be non-empty. */
export function loadDepsAuditData(root) {
  const { doc, rel } = load('depsAudit', root);
  const p = [];
  const dirs = doc.dirs ?? [];
  const dirGlobs = doc.dirGlobs ?? [];
  if (!Array.isArray(dirs) || !dirs.every((d) => d === '.' || isSafeRelPath(d))) p.push('dirs: a list of relative paths inside the project');
  if (!Array.isArray(dirGlobs) || !dirGlobs.every(isParentGlob)) p.push('dirGlobs: a list of "<relative parent>/*"');
  if (p.length === 0 && dirs.length + dirGlobs.length === 0) p.push('no dirs and no dirGlobs');
  if (p.length) fail('depsAudit', rel, p);
  return { dirs, dirGlobs, source: rel };
}

/** Audited folders = the configured ones (+ children of the globs) that have their own package-lock.json, in config order. */
export function auditDirs(root, { dirs, dirGlobs }) {
  const all = [...dirs];
  for (const g of dirGlobs) {
    const parent = g.slice(0, -2);
    if (existsSync(join(root, parent))) for (const m of readdirSync(join(root, parent)).sort()) all.push(`${parent}/${m}`);
  }
  return all.filter((d) => existsSync(join(root, d, 'package-lock.json')));
}

/** Semgrep gate data (see the schema description). `configDir` defaults to `.semgrep`. */
export function loadSemgrepData(root) {
  const { doc, rel, config } = load('semgrep', root);
  const p = [];
  const scanDirs = doc.scanDirs ?? [];
  const scanDirGlobs = doc.scanDirGlobs ?? [];
  const scanExclude = doc.scanExclude ?? [];
  if (!Array.isArray(scanDirs) || !scanDirs.every((d) => d === '.' || isSafeRelPath(d))) p.push('scanDirs: a list of relative paths inside the project');
  // A leading "/" = only in the project root, else a folder of that name anywhere (the pattern of `semgrep --exclude`); no wildcards.
  if (!Array.isArray(scanExclude) || !scanExclude.every((d) => typeof d === 'string' && /^\/?[A-Za-z0-9._-]/.test(d) && !/[*?[\]!]/.test(d) && isSafeRelPath(d.replace(/^\//, '')))) p.push('scanExclude: a list of folder names (a leading "/" = only in the project root)');
  if (!Array.isArray(scanDirGlobs) || !scanDirGlobs.every((g) => typeof g === 'string' && /^[^*]+\/\*\/[^*]+$/.test(g) && isSafeRelPath(g.replace('/*/', '/x/')))) p.push('scanDirGlobs: a list of "<parent>/*/<sub>"');
  if (p.length === 0 && scanDirs.length + scanDirGlobs.length === 0) p.push('no scanDirs and no scanDirGlobs');
  const configDir = doc.configDir ?? '.semgrep';
  if (!isSafeRelPath(configDir)) p.push('configDir: a relative path inside the project');
  if (!isSafeRelPath(doc.fixturesDir)) p.push('fixturesDir: required, a relative path inside the project');
  if (doc.expectedRuleCount !== undefined && !(Number.isInteger(doc.expectedRuleCount) && doc.expectedRuleCount > 0)) p.push('expectedRuleCount: a positive integer');
  if (doc.preinstallDir !== undefined && !(typeof doc.preinstallDir === 'string' && doc.preinstallDir.startsWith('/') && !doc.preinstallDir.includes('..'))) p.push('preinstallDir: an absolute path without ".."');
  if (doc.installHint !== undefined && !(typeof doc.installHint === 'string' && doc.installHint.length <= 300)) p.push('installHint: a string of at most 300 characters');
  if (doc.selfHostedMissing !== undefined && doc.selfHostedMissing !== 'warn') p.push('selfHostedMissing: "warn" or not set');
  if (p.length) fail('semgrep', rel, p);
  return { scanDirs, scanDirGlobs, scanExclude, configDir, fixturesDir: doc.fixturesDir, expectedRuleCount: doc.expectedRuleCount ?? null, preinstallDir: doc.preinstallDir ?? null, installHint: doc.installHint ?? null, selfHostedMissing: doc.selfHostedMissing ?? null, source: rel, baseBranch: config.project.defaultBranch };
}

// Existing scan targets: the fixed dirs + the expanded "<parent>/*/<sub>" globs that exist.
export function scanTargets(root, data) {
  const out = [...data.scanDirs];
  for (const g of data.scanDirGlobs) {
    const [parent, sub] = [g.slice(0, g.indexOf('/*/')), g.slice(g.indexOf('/*/') + 3)];
    if (existsSync(join(root, parent))) for (const m of readdirSync(join(root, parent)).sort()) out.push(`${parent}/${m}/${sub}`);
  }
  return out.filter((d) => existsSync(join(root, d)));
}
