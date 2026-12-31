// Ported from <upstream> scripts/release/engines-check.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md) - DLUH-3B5 (#1113, dluh 32).
// Does the gate run on a Node that the `engines.node` of the codebases require?
//   node core/checks/bin/engines-check.mjs [--root=<project dir>] [<package.json> ...]   (exit 1 = does not satisfy / unknown shape, 2 = tool error)
//
// POUCENI(#1113): Astro 7.4 wants Node >= 22.22 - a hosting build failed on an older Node and the gate did not see it (only `node -v` in the log).
// No `semver` dependency: the supported shapes are `>=X.Y[.Z]` and a major `X` (e.g. "22"); anything else = an "unknown shape" error.
// Generalisation: upstream had the file list in a constant (ENGINES_FILES); here it is the arguments of the check in the project's checks file (in gate mode that list
// comes from the trusted copy, a PR cannot shorten it). No argument = `package.json` of the project root. Files are read like every project file: a path inside the
// project, no symlink, no `..`; a missing / unreadable / invalid file is an ERROR row, never "nothing to check".
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { projectRoot } from '#core/config/index.mjs';
import { isSafeRelPath } from './checks-file.mjs';

/** Default list of `package.json` files when the check gives none. */
export const DEFAULT_ENGINES_FILES = Object.freeze(['package.json']);

/** `v22.23.4` / `22.23` -> [22, 23, 4]; invalid -> null. */
export function parseVersion(v) {
  const m = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?$/.exec(String(v ?? '').trim());
  return m ? [Number(m[1]), Number(m[2] ?? 0), Number(m[3] ?? 0)] : null;
}

/** Does `version` satisfy `range`? Returns { ok, reason }; an unknown shape is ok=false with "neznámý tvar". */
export function satisfies(version, range) {
  const cur = parseVersion(version);
  if (!cur) return { ok: false, reason: `neplatná verze Node: ${JSON.stringify(version)}` };
  const r = String(range ?? '').trim();
  const major = /^(\d+)$/.exec(r);
  if (major) return cur[0] === Number(major[1]) ? { ok: true, reason: `hlavní verze ${major[1]}` } : { ok: false, reason: `hlavní verze ${cur[0]} ≠ ${major[1]}` };
  const ge = /^>=\s*(\d+(?:\.\d+){0,2})$/.exec(r);
  if (!ge) return { ok: false, reason: `neznámý tvar engines.node: ${JSON.stringify(range)} (podporováno >=X.Y[.Z] a X)` };
  const min = parseVersion(ge[1]);
  for (let i = 0; i < 3; i++) {
    if (cur[i] > min[i]) return { ok: true, reason: `>= ${ge[1]}` };
    if (cur[i] < min[i]) return { ok: false, reason: `${cur.join('.')} < ${ge[1]}` };
  }
  return { ok: true, reason: `>= ${ge[1]}` };
}

/** Pure check: `pkgs` = [{ file, json }] (json null = missing file, json undefined + error = unreadable). Returns rows { file, range, ok, reason }. */
export function checkEngines(version, pkgs) {
  return pkgs.map(({ file, json, error }) => {
    if (error) return { file, range: null, ok: false, reason: error };
    if (!json) return { file, range: null, ok: false, reason: 'soubor chybí' };
    const range = json.engines?.node;
    if (range === undefined) return { file, range: null, ok: false, reason: 'chybí engines.node' };
    return { file, range, ...satisfies(version, range) };
  });
}

/** Reads the files inside `root`; a symlink, an unsafe path, a path leaving the root or invalid JSON becomes an `error` (never a thrown crash, never skipped). */
export function loadPackages(root, files = DEFAULT_ENGINES_FILES) {
  return files.map((file) => {
    if (!isSafeRelPath(file)) return { file, json: null, error: 'nebezpečná cesta (jen relativní cesta uvnitř projektu)' };
    const p = join(root, file);
    let st;
    try { st = lstatSync(p); } catch { return { file, json: null }; }
    if (st.isSymbolicLink()) return { file, json: null, error: 'symlink se nečte' };
    try {
      const rel = relative(realpathSync(resolve(root)), realpathSync(p));
      if (rel.startsWith('..') || isAbsolute(rel)) return { file, json: null, error: 'soubor leží mimo projekt' };
      const json = JSON.parse(readFileSync(p, 'utf8'));
      return json && typeof json === 'object' && !Array.isArray(json) ? { file, json } : { file, json: null, error: 'package.json není objekt' };
    } catch { return { file, json: null, error: 'soubor nejde přečíst nebo není platný JSON' }; }
  });
}

/** CLI body; returns the exit code. `deps` = { version, log, err } for tests. */
export function main(argv = process.argv.slice(2), { version = process.version, log = console.log, err = console.error, root: rootArg } = {}) {
  const flag = argv.find((a) => a.startsWith('--root='));
  const files = argv.filter((a) => !a.startsWith('--'));
  const unknown = argv.filter((a) => a.startsWith('--') && !a.startsWith('--root='));
  if (unknown.length) { err(`❌ engines (Node): neznámý přepínač ${unknown[0]}`); return 2; }
  const root = rootArg ?? (flag ? resolve(flag.slice('--root='.length)) : projectRoot());
  const rows = checkEngines(version, loadPackages(root, files.length ? files : DEFAULT_ENGINES_FILES));
  const bad = rows.filter((r) => !r.ok);
  for (const r of rows) log(`  ${r.ok ? '✅' : '❌'} ${r.file}: engines.node ${r.range ?? '—'} — ${r.reason}`);
  if (bad.length) {
    err(`❌ engines (Node): ${version} nesplňuje ${bad.length} z ${rows.length} package.json — aktualizuj Node na runneru / v session`);
    return 1;
  }
  log(`✅ engines (Node): ${version} splňuje engines.node v ${rows.length} package.json`);
  return 0;
}
