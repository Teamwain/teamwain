// core/init/fs-safe.mjs — writes only below a project root: relative POSIX paths, no `..`, no symlink anywhere on the path (pattern of the adapters' safe-path).
import { closeSync, existsSync, linkSync, lstatSync, mkdirSync, openSync, realpathSync, renameSync, rmSync, writeFileSync, readFileSync, readdirSync, rmdirSync, unlinkSync, chmodSync } from 'node:fs';
import { isAbsolute, join, resolve, sep } from 'node:path';

/** Real path of the project root (it must exist and be a directory). */
export function realRoot(dir) {
  const abs = resolve(dir);
  if (!existsSync(abs)) throw new Error(`directory does not exist: ${abs}`);
  const real = realpathSync(abs);
  if (!lstatSync(real).isDirectory()) throw new Error(`not a directory: ${abs}`);
  return real;
}

/** Validates a relative path and returns `{ abs, parts }`; throws on an absolute path, `..`, empty or odd segments. */
export function targetOf(root, rel) {
  if (typeof rel !== 'string' || rel === '' || isAbsolute(rel) || rel.includes('\\') || rel.includes('\0')) throw new Error(`unsafe path: ${JSON.stringify(rel)}`);
  const parts = rel.split('/');
  if (parts.some((p) => p === '' || p === '.' || p === '..')) throw new Error(`unsafe path: ${rel}`);
  return { abs: join(root, ...parts), parts };
}

/** Throws when any EXISTING segment of the path is a symlink (a link out of the root, or a protected name pointing elsewhere). */
export function assertNoSymlink(root, rel) {
  const { parts } = targetOf(root, rel);
  let cur = root;
  for (const p of parts) {
    cur = join(cur, p);
    let st;
    try { st = lstatSync(cur); } catch { return; } // the rest does not exist yet
    if (st.isSymbolicLink()) throw new Error(`symlink on the path: ${rel}`);
  }
  if (existsSync(join(root, ...parts)) && !realpathSync(join(root, ...parts)).startsWith(root + sep)) throw new Error(`path resolves outside the project: ${rel}`);
}

/** State of a target: `missing` | `file`; anything else (directory, link) throws. */
export function stateOf(root, rel) {
  assertNoSymlink(root, rel);
  const { abs } = targetOf(root, rel);
  if (!existsSync(abs)) return 'missing';
  if (!lstatSync(abs).isFile()) throw new Error(`not a regular file: ${rel}`);
  return 'file';
}

/** T91: is the target itself a symlink (also a dangling one)? For a file the project may own as a link (`handover`); a link higher on the path still throws. Never read or write through it. */
export function isLink(root, rel) {
  const { abs, parts } = targetOf(root, rel);
  if (parts.length > 1) assertNoSymlink(root, parts.slice(0, -1).join('/'));
  try { return lstatSync(abs).isSymbolicLink(); } catch { return false; }
}

export const readText = (root, rel) => readFileSync(targetOf(root, rel).abs, 'utf8');

const PART = '.teamwain-part';
/** Written next to the target and put in its place whole: a full disk or a killed run leaves the old file (or none), never a half that the next run would take for a change by hand. */
function putWhole(root, rel, text, { mode, overwrite }) {
  const { abs } = targetOf(root, rel), part = `${abs}${PART}`, bytes = Buffer.from(text);
  if (stateOf(root, `${rel}${PART}`) === 'file') rmSync(part); // left by a run that was killed; nobody else writes a file of this name, and it must not stop the next run
  try {
    writeFileSync(part, bytes, { flag: 'wx', mode });
    chmodSync(part, mode);
    if (overwrite) renameSync(part, abs); else linkSync(part, abs); // a link never replaces what somebody has put there meanwhile
  } catch (e) {
    if (!['EPERM', 'EACCES', 'EBUSY', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EMLINK', 'EXDEV'].includes(e.code)) throw e;
    writeFileSync(abs, text, { flag: overwrite ? 'w' : 'wx', mode }); // a disk without links, a folder we may not write into, an editor that holds the file: as well as it goes there
    chmodSync(abs, mode);
  } finally { rmSync(part, { force: true }); }
}

/**
 * Writes `text`; `overwrite: false` fails when the file exists (flag `wx`). Creates parent directories (after the symlink check).
 * `onCreate` (T94k, only for a new file) is called the moment the file exists because of us, before its content: what follows may still fail.
 */
export function writeSafe(root, rel, text, { mode = 0o644, overwrite = false, onCreate } = {}) {
  assertNoSymlink(root, rel);
  const { abs, parts } = targetOf(root, rel);
  mkdirSync(join(root, ...parts.slice(0, -1)), { recursive: true });
  assertNoSymlink(root, rel); // again: the directories now exist
  if (onCreate) {
    const fd = openSync(abs, 'wx', mode);
    try { onCreate(); writeFileSync(fd, text); } finally { closeSync(fd); }
    chmodSync(abs, mode);
  } else putWhole(root, rel, text, { mode, overwrite });
}

/** Deletes a regular file (after the symlink check) and its folder when nothing else is in it (`keepFolder`: the folder stays, the caller decides). */
export function removeSafe(root, rel, { keepFolder = false } = {}) {
  if (stateOf(root, rel) !== 'file') return;
  const { abs, parts } = targetOf(root, rel);
  unlinkSync(abs);
  const folder = join(root, ...parts.slice(0, -1));
  if (!keepFolder && parts.length > 1 && !readdirSync(folder).length) rmdirSync(folder);
}
