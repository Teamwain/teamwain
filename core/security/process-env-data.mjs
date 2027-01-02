// core/security/process-env-data.mjs - project data of the process.env check (ENV-1): which folders are source, which names may be read, the exceptions with a reason.
// New in the port (generalisation, not upstream behaviour): upstream had the folders, the platform variable names, ENV_EXCEPTIONS and DYNAMIC_FILES as constants
// of the script (text of the product). Here they are the object `processEnv` in the existing security data file (`files.publicEndpoints`, next to `secretAllowlist`).
// Fail closed: not configured / missing / not JSON / a symlink or a path outside the project (loadProjectFile) / a wrong shape = an ERROR (exit 2), never "clean".
//   "processEnv": {
//     "sourceDirs": ["<dir>"], "sourceDirGlobs": ["<parent>/*/<sub>"],            at least one of them
//     "skipDirs": ["__tests__", "node_modules"],                                 optional, names of folders that are not scanned (default shown)
//     "platformEnv": ["NODE_ENV", ...],                                          variables the platform / Node sets, not the repo
//     "exceptions": [{ "name": "X", "reason": "<20+ chars>" }],                  non-secret variables with a default in the code
//     "dynamicFiles": [{ "file": "<path>", "reason": "<20+ chars>" }]            files that may read `process.env[expr]`
//   }
import { lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { loadProjectConfig, loadProjectFile } from '#core/config/index.mjs';
import { isSafeRelPath } from '#core/checks/checks-file.mjs';
import { scanTargets } from './gate-data.mjs';

export const DEFAULT_SKIP_DIRS = Object.freeze(['__tests__', 'node_modules']);
const NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
/** An exception or a dynamic file without a real reason is refused (upstream: every entry had a reason of 20+ characters, test). */
export const MIN_REASON = 20;
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

/** @returns {{ sourceDirs, sourceDirGlobs, skipDirs, platformEnv: Set, exceptions: Map, dynamicFiles: Map, source: string }} */
export function loadProcessEnvData(root) {
  const config = loadProjectConfig(root);
  const rel = config.files?.publicEndpoints;
  if (!rel) throw new Error('files.publicEndpoints is not configured in teamwain.config.json (the processEnv data lives there)');
  const file = loadProjectFile('publicEndpoints', root);
  if (!isObj(file) || !isObj(file.processEnv)) throw new Error(`files.publicEndpoints (${rel}): the "processEnv" object is missing`);
  const d = file.processEnv;
  const p = [];
  const list = (k) => (d[k] === undefined ? [] : d[k]);
  const sourceDirs = list('sourceDirs');
  const sourceDirGlobs = list('sourceDirGlobs');
  const skipDirs = d.skipDirs === undefined ? [...DEFAULT_SKIP_DIRS] : d.skipDirs;
  if (!Array.isArray(sourceDirs) || !sourceDirs.every(isSafeRelPath)) p.push('sourceDirs: a list of relative paths inside the project');
  if (!Array.isArray(sourceDirGlobs) || !sourceDirGlobs.every((g) => typeof g === 'string' && /^[^*]+\/\*\/[^*]+$/.test(g) && isSafeRelPath(g.replace('/*/', '/x/')))) p.push('sourceDirGlobs: a list of "<parent>/*/<sub>"');
  if (p.length === 0 && sourceDirs.length + sourceDirGlobs.length === 0) p.push('no sourceDirs and no sourceDirGlobs');
  if (!Array.isArray(skipDirs) || !skipDirs.every((s) => typeof s === 'string' && /^[A-Za-z0-9._-]+$/.test(s))) p.push('skipDirs: a list of folder names');
  const platformEnv = list('platformEnv');
  if (!Array.isArray(platformEnv) || !platformEnv.every((n) => typeof n === 'string' && NAME_RE.test(n))) p.push('platformEnv: a list of variable names');
  const exceptions = list('exceptions');
  if (!Array.isArray(exceptions) || !exceptions.every((e) => isObj(e) && NAME_RE.test(e.name ?? '') && typeof e.reason === 'string' && e.reason.length >= MIN_REASON)) p.push(`exceptions: a list of { name, reason of ${MIN_REASON}+ characters }`);
  const dynamicFiles = list('dynamicFiles');
  if (!Array.isArray(dynamicFiles) || !dynamicFiles.every((e) => isObj(e) && isSafeRelPath(e.file) && typeof e.reason === 'string' && e.reason.length >= MIN_REASON)) p.push(`dynamicFiles: a list of { file, reason of ${MIN_REASON}+ characters }`);
  if (p.length) throw new Error(`files.publicEndpoints (${rel}) processEnv: ${p.join('; ')}`);
  return {
    sourceDirs, sourceDirGlobs, skipDirs, source: rel,
    platformEnv: new Set(platformEnv),
    exceptions: new Map(exceptions.map((e) => [e.name, e.reason])),
    dynamicFiles: new Map(dynamicFiles.map((e) => [e.file, e.reason])),
  };
}

/** Existing source folders (the fixed ones + the expanded globs), as relative paths. */
export const sourceRoots = (root, data) => scanTargets(root, { scanDirs: data.sourceDirs, scanDirGlobs: data.sourceDirGlobs });

const SOURCE_FILE = /\.(ts|tsx|js|mjs|cjs)$/;
const TEST_FILE = /\.(test|spec)\.[cm]?[jt]sx?$/;
// POUCENI(#574): `lib` and `vendor` are NOT skipped - `<src>/x/lib/y.ts` is a normal source (the build output is outside `src`).
/** Source files under `dir` (absolute), without tests, `*.d.ts` and the folders `skip`. Does not follow symlinks to folders. */
export function walkSources(dir, skip, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) { if (!skip.has(e.name)) walkSources(join(dir, e.name), skip, out); continue; }
    if (SOURCE_FILE.test(e.name) && !TEST_FILE.test(e.name) && !e.name.endsWith('.d.ts')) out.push(join(dir, e.name));
  }
  return out;
}

const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/[^\n]*/g, '$1');

/**
 * Secret names declared in a source folder: `defineSecret('X')` in `<src>/secrets.ts` and the strings in `secrets: ['X']` anywhere in the source.
 * (Generic port of secretNames() of the deploy adapter; core may not import the adapter.) A symlinked / outside `secrets.ts` is refused (POUCENI #1259).
 */
export function declaredSecrets(srcDir, skip) {
  const names = new Set();
  const secretsFile = join(srcDir, 'secrets.ts');
  let st = null;
  try { st = lstatSync(secretsFile); } catch { /* missing */ }
  if (st && (st.isSymbolicLink() || !realpathSync(secretsFile).startsWith(`${realpathSync(srcDir)}/`))) throw new Error(`${secretsFile} is a symlink / outside the source - refused`);
  for (const m of (st ? readFileSync(secretsFile, 'utf8') : '').matchAll(/defineSecret\(\s*['"]([A-Z0-9_]+)['"]\s*\)/g)) names.add(m[1]);
  for (const file of walkSources(srcDir, skip)) {
    for (const m of stripComments(readFileSync(file, 'utf8')).matchAll(/secrets\s*:\s*\[([^\]]*)\]/g)) for (const s of m[1].matchAll(/['"]([A-Z0-9_]+)['"]/g)) names.add(s[1]);
  }
  return names;
}

/** Secret names of the functions registry (`files.functionsRegistry`, optional): `functions[].secrets` + `secretsReachable`. Configured but invalid = error. */
export function registrySecrets(root) {
  const names = new Set();
  const config = loadProjectConfig(root);
  if (!config.files?.functionsRegistry) return names;
  const reg = loadProjectFile('functionsRegistry', root);
  if (!isObj(reg)) throw new Error(`files.functionsRegistry (${config.files.functionsRegistry}): the file is not an object`);
  for (const f of reg.functions ?? []) for (const k of [...(f.secrets ?? []), ...(f.secretsReachable ?? [])]) names.add(k);
  return names;
}

