// Ported from <upstream> scripts/deploy/lib/frozen.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// Locked snapshot of the code of frozen functions (WEB-103 upstream, D40). T4g (#171) generalisation: every path and name is a SETTING of the
// project (`adapterOptions.deploy-firebase.frozen`), nothing is hard-coded; a project without the setting has no snapshot and the checks are off.
//
// WHY (upstream): frozen functions exported straight from legacy code whose import closure reached shared files (router, secrets, publishers, the
// generated constants of a shared core). A change of ANY of them changed the fingerprint of ALL frozen functions and the deploy plan stopped the wave.
// The fix: frozen functions are exported from a LOCKED COPY of their whole closure; live code never touches the copy, the copy never touches live code.
// The copy is generated from the commit that runs in production (`bin/frozen-snapshot.mjs --ref`).
//
// This library: the paths of the copy, the text changes made while copying (core import -> local barrel, `__dirname` one level deeper) and the PURE
// checks of isolation and integrity that `registry-check` runs. Disk helpers (`presentFiles`, `readManifest`) take the setting too.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, sep, posix as P } from 'node:path';

const PATH_RE = /^(?!\/)(?!\.\/)(?!.*\/\/)(?!.*(^|\/)\.\.?(\/|$))[A-Za-z0-9._/-]+(?<!\/)$/;
const PKG_RE = /^(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;
const sha = (s) => createHash('sha256').update(s).digest('hex');

/**
 * Validate `adapterOptions.deploy-firebase.frozen` (fail closed) and fill the derived names.
 * `null` / `undefined` = no frozen snapshot in this project.
 *   dir        where the locked copy lives (relative to the project root), e.g. `backend/src/frozen`
 *   manifest   the manifest file (ref, entries, files + sha256), e.g. `deploy/frozen-snapshot.json`
 *   entries    the files that export the frozen functions (before the copy), relative to the root
 *   srcDir     the source root the copy mirrors under `dir` (required, e.g. `backend/src`; `dir` must lie inside it)
 *   core       optional shared package `{ name, srcDir }` whose imported symbols are copied under `<dir>/_core/`
 *   extraFiles files in `dir` that the generator does not create (default `README.md`)
 */
export function resolveFrozen(raw, at = 'adapterOptions.deploy-firebase.frozen') {
  if (raw === null || raw === undefined) return null;
  const bad = (m) => { throw new Error(`${at}: ${m}`); };
  if (typeof raw !== 'object' || Array.isArray(raw)) bad('an object or null');
  for (const k of Object.keys(raw)) if (!['dir', 'manifest', 'entries', 'srcDir', 'core', 'extraFiles'].includes(k)) bad(`unknown key ${k}`);
  const path = (v, key) => { if (typeof v !== 'string' || !PATH_RE.test(v)) bad(`${key} must be a relative path inside the project (no .., no leading slash)`); return v; };
  const dir = path(raw.dir, 'dir');
  const manifest = path(raw.manifest, 'manifest');
  const srcDir = path(raw.srcDir, 'srcDir');
  if (!Array.isArray(raw.entries) || raw.entries.length === 0) bad('entries: a non-empty list of files');
  const entries = raw.entries.map((e) => path(e, 'entries[]'));
  const extraFiles = (raw.extraFiles ?? ['README.md']).map((e) => { if (typeof e !== 'string' || !/^[A-Za-z0-9._-]+$/.test(e)) bad('extraFiles: plain file names'); return e; });
  if (dir === srcDir || !dir.startsWith(`${srcDir}/`)) bad(`dir must be inside srcDir (${srcDir}/...)`);
  if (entries.some((e) => e.startsWith(`${dir}/`))) bad('entries must be the ORIGINAL files, not files of the copy');
  let core = null;
  if (raw.core !== undefined && raw.core !== null) {
    if (typeof raw.core !== 'object' || typeof raw.core.name !== 'string' || !PKG_RE.test(raw.core.name)) bad('core.name: a package name');
    core = { name: raw.core.name, srcDir: path(raw.core.srcDir, 'core.srcDir') };
  }
  return { dir, manifest, entries, srcDir, core, extraFiles, coreDirName: '_core', coreBarel: core ? `${dir}/_core/index.ts` : null };
}

/** Text for hash and write: no BOM, LF (same as the fingerprint's `normalizedContent`). */
export function normalizeText(s) {
  const t = s.charCodeAt(0) === 0xfeff ? s.slice(1) : s;
  return t.replace(/\r\n/g, '\n');
}
export const textHash = (s) => sha(normalizeText(s));

/**
 * Path of a file inside the copy (posix, relative to the root): `<srcDir>/X` -> `<dir>/X`, `<core.srcDir>/Y` -> `<dir>/_core/Y`.
 */
export function snapshotPath(orig, cfg) {
  if (orig.startsWith(`${cfg.dir}/`)) throw new Error(`${orig}: already inside the locked copy`);
  if (orig.startsWith(`${cfg.srcDir}/`)) return `${cfg.dir}/${orig.slice(cfg.srcDir.length + 1)}`;
  if (cfg.core && orig.startsWith(`${cfg.core.srcDir}/`)) return `${cfg.dir}/${cfg.coreDirName}/${orig.slice(cfg.core.srcDir.length + 1)}`;
  throw new Error(`${orig}: outside ${cfg.srcDir} and the core - the copy cannot take it (extend the mapping)`);
}

/** Relative import specifier from `fromFile` to `toFile` (without `.ts`). */
export function relSpecifier(fromFile, toFile) {
  let r = P.relative(P.dirname(fromFile), toFile.replace(/\.ts$/, ''));
  if (!r.startsWith('.')) r = `./${r}`;
  return r;
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&');

/** Import from the core -> relative import of the copy's barrel. Only the bare `'<core>'` form; a sub-path would not be covered by the barrel, so it is an ERROR. */
export function rewriteCoreImports(text, destPath, cfg) {
  if (!cfg.core) return text;
  const name = escapeRe(cfg.core.name);
  const spec = relSpecifier(destPath, cfg.coreBarel);
  if (new RegExp(`['"]${name}/`).test(text)) throw new Error(`${destPath}: import of a sub-path ${cfg.core.name}/... - the barrel of the copy does not cover it`);
  return text.replace(new RegExp(`(['"])${name}\\1`, 'g'), `$1${spec}$1`);
}

/**
 * `__dirname` lives `extra` levels deeper in the copy. Only `path.join(__dirname, '..', ...)` is supported: an extra `'..'` is added so the path
 * points at the same file. Any other form is an error (never guess).
 */
export function fixDirname(text, extra, file = '?') {
  if (!extra || !text.includes('__dirname')) return text;
  const all = text.match(/__dirname/g).length;
  const ok = [...text.matchAll(/__dirname(\s*,\s*)(['"])\.\.\2/g)].length;
  if (all !== ok) throw new Error(`${file}: __dirname in an unsupported form (only path.join(__dirname, '..', ...))`);
  const ups = Array.from({ length: extra }, () => "'..', ").join('');
  return text.replace(/__dirname(\s*,\s*)(['"])\.\.\2/g, (m, sp, q) => `__dirname${sp}${ups.replace(/'/g, q)}${q}..${q}`);
}

const depth = (p) => dirname(p).split('/').length;
export const extraDepth = (orig, dest) => depth(dest) - depth(orig);

/** Header of every copied TypeScript file. */
export function header(orig, ref, cfg) {
  return `// 🔒 FROZEN SNAPSHOT — copy of ${orig} @ ${ref.slice(0, 12)}. Do not edit by hand: regenerate with bin/frozen-snapshot.mjs (${cfg.manifest})\n`;
}

/** Text of the core barrel in the copy. `exportsByFile` = `{ path in the copy: { values: [...], types: [...] } }`. */
export function barelSource(exportsByFile, ref, cfg) {
  const lines = [
    `// 🔒 FROZEN SNAPSHOT — barrel of the core ${cfg.core.name} @ ${ref.slice(0, 12)}, only the names the copy imports.`,
    `// Generated by bin/frozen-snapshot.mjs. Do not edit by hand (${cfg.manifest}).`,
  ];
  for (const file of Object.keys(exportsByFile).sort()) {
    const { values = [], types = [] } = exportsByFile[file];
    const spec = relSpecifier(cfg.coreBarel, file);
    if (values.length) lines.push(`export { ${[...values].sort().join(', ')} } from '${spec}';`);
    if (types.length) lines.push(`export type { ${[...types].sort().join(', ')} } from '${spec}';`);
  }
  return `${lines.join('\n')}\n`;
}

/** Is `name` declared as a type (type / interface) in the file text, not as a value? */
export function isTypeOnly(text, name) {
  const re = (kw) => new RegExp(`\\bexport\\s+(?:declare\\s+)?${kw}\\s+${name}\\b`);
  const typeList = [...text.matchAll(/\bexport\s+type\s*\{([^}]*)\}/g)]
    .some((m) => m[1].split(',').map((p) => p.trim().split(/\s+as\s+/).pop().trim()).includes(name));
  return (re('type').test(text) || re('interface').test(text) || typeList)
    && !re('(?:const|let|var|function\\*?|async\\s+function|class|enum)').test(text);
}

// ─── Pure checks for registry-check ─────────────────────────────────────────

/**
 * Isolation of frozen functions (WEB-103). `closures` = `Map name -> [paths relative to the root]` (the import closure of the exporting file + the `index.ts` core).
 * R1: a frozen function may touch ONLY the copy - otherwise a change of a shared file redeploys it. R2: a live function must not touch the copy.
 * @returns `[{ fn, msg }]`
 */
export function checkFrozenIsolation({ frozen, closures, frozenDir }) {
  const errors = [];
  const inside = (p) => p.startsWith(`${frozenDir}/`);
  for (const [name, files] of [...closures].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    if (frozen.has(name)) {
      const out = files.filter((p) => !inside(p)).sort();
      if (out.length) errors.push({ fn: name, msg: `a frozen function reaches outside the locked copy ${frozenDir}/ (${out.length}): ${out.slice(0, 4).join(', ')}${out.length > 4 ? ', ...' : ''} - a change of these files would redeploy it` });
    } else {
      const into = files.filter(inside).sort();
      if (into.length) errors.push({ fn: name, msg: `a live function imports the locked frozen copy (${into.slice(0, 3).join(', ')}${into.length > 3 ? ', ...' : ''}) - import the original, the copy is for frozen functions only` });
    }
  }
  return errors;
}

/**
 * Integrity of the copy against the manifest: no file edited by hand, added or missing.
 * @param manifest `{ files: [{ path, sha256 }] }` or null (no copy yet); @param present `{ path: sha256 }`
 */
export function checkSnapshotIntegrity({ manifest, present, cfg }) {
  const errors = [];
  const err = (msg) => errors.push({ fn: '(frozen copy)', msg });
  const presentNames = Object.keys(present);
  if (!manifest) {
    if (presentNames.length) err(`${cfg.dir}/ exists but the manifest ${cfg.manifest} is missing`);
    return errors;
  }
  const want = new Map((manifest.files ?? []).map((f) => [f.path, f.sha256]));
  const extra = new Set(cfg.extraFiles.map((f) => `${cfg.dir}/${f}`));
  for (const [p, h] of want) {
    if (!(p in present)) err(`${p} is missing (it is in the manifest) - regenerate the copy`);
    else if (present[p] !== h) err(`${p} differs from the manifest - the copy is not edited by hand; a change of frozen code = regenerate from the deployed commit and deploy with the frozen override`);
  }
  for (const p of presentNames) if (!want.has(p) && !extra.has(p)) err(`${p} is not in the manifest - nothing is added to the copy by hand`);
  return errors;
}

// ─── Disk (the copy and the manifest) ───────────────────────────────────────

/** `{ path: sha256 }` of the files that are really in the copy. */
export function presentFiles(root, cfg) {
  const base = join(root, cfg.dir);
  const out = {};
  if (!existsSync(base)) return out;
  (function walk(d) {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out[relative(root, p).split(sep).join('/')] = textHash(readFileSync(p, 'utf8'));
    }
  })(base);
  return out;
}

export function readManifest(root, cfg) {
  const p = join(root, cfg.manifest);
  return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : null;
}
