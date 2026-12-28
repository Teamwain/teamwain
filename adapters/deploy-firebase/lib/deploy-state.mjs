// Ported from <upstream> scripts/deploy/lib/deploy-state.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// State of one deploy step between commands (revisions before the deploy, rc of the deploy, scheduler state).
//
// The commands of a manual batch are separate processes (`smoke --snapshot` -> the deploy -> `smoke --since`), so they pass a small
// JSON through a temporary directory. The commands carry only a short step id (`s3`), never a path. A record older than MAX_AGE_MS is
// refused (a forgotten file from yesterday must not give today's smoke a "green").
// Generalised: the directory is named after the project (`defaultStateDir(projectName)`), not a fixed directory name.

import { chmodSync, lstatSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const MAX_AGE_MS = 12 * 60 * 60 * 1000;
const ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
const PROJECT_RE = /^[A-Za-z0-9._-]{1,100}$/;

/** `<tmpdir>/<projectName>-deploy-state`; the project name comes from data (the config), so it is validated. */
export function defaultStateDir(projectName) {
  if (!PROJECT_RE.test(String(projectName)) || /^\.+$/.test(String(projectName))) throw new Error(`invalid project name "${projectName}" for the state directory (allowed A-Z a-z 0-9 . _ -, max 100)`);
  return join(tmpdir(), `${projectName}-deploy-state`);
}

export function statePath(id, dir) {
  if (!ID_RE.test(String(id))) throw new Error(`invalid state id "${id}" (allowed A-Z a-z 0-9 _ -, max 40)`);
  if (!dir) throw new Error('state directory is required');
  return join(dir, `${id}.json`);
}

// POUCENI(#1256): the "green" state for smoke may be written and read only by the process owner - a 0700 directory owned by the user,
// no symlink, write through a temporary file + rename (a shared /tmp without PrivateTmp would let a foreign state be planted).
const isPosix = process.platform !== 'win32';

/** Checks (without creating or changing modes) that the directory is private and owned by the process owner; otherwise throws. */
export function assertPrivateDir(dir, { getuid = process.getuid } = {}) {
  const st = lstatSync(dir);
  if (st.isSymbolicLink() || !st.isDirectory()) throw new Error(`state directory "${dir}" is not a plain directory (symlink?) - refused`);
  if (isPosix) { // Windows: uid/mode make no sense, a symlink is refused above
    if (st.uid !== getuid()) throw new Error(`state directory "${dir}" belongs to another user - refused`);
    if ((st.mode & 0o077) !== 0) throw new Error(`state directory "${dir}" is not private (0700) - refused`);
  }
}

/** Creates / verifies the private state directory; a foreign one or a symlink = throws. */
function ensureStateDir(dir, opts) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const st = lstatSync(dir);
  if (isPosix && !st.isSymbolicLink() && st.isDirectory() && st.uid === (opts?.getuid ?? process.getuid)() && (st.mode & 0o077) !== 0) chmodSync(dir, 0o700);
  assertPrivateDir(dir, opts);
}

/** Writes (merges into) the state of a step. @returns the whole state after the write */
export function updateState(id, patch, { dir, now = Date.now(), getuid = process.getuid } = {}) {
  const target = statePath(id, dir);
  ensureStateDir(dir, { getuid });
  const prev = readStateRaw(id, dir, { getuid }) ?? {};
  const next = { ...prev, ...patch, updatedAt: now };
  const tmp = join(dir, `${id}.json.${process.pid}.${randomBytes(6).toString('hex')}.tmp`);
  try {
    writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
    renameSync(tmp, target);
  } catch (e) { try { unlinkSync(tmp); } catch { /* already gone */ } throw e; }
  return next;
}

function readStateRaw(id, dir, { getuid = process.getuid } = {}) {
  const file = statePath(id, dir);
  try {
    assertPrivateDir(dir, { getuid }); // reading fails closed like writing (POUCENI #1256)
    const fst = lstatSync(file);
    if (fst.isSymbolicLink()) throw new Error(`state file "${file}" is a symlink - refused`);
    if (isPosix && fst.uid !== getuid()) throw new Error(`state file "${file}" belongs to another user - refused`);
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
}

/** Reads the state; a missing or expired record = `{ error }` (the caller must take it as a failure, not as "nothing found"). */
export function readState(id, { dir, now = Date.now(), getuid = process.getuid } = {}) {
  const s = readStateRaw(id, dir, { getuid });
  if (!s) return { error: `no record of step "${id}" - the snapshot before the deploy did not run (order: snapshot -> deploy -> check)` };
  if (!Number.isFinite(s.updatedAt) || now - s.updatedAt > MAX_AGE_MS) return { error: `the record of step "${id}" is older than 12 h - run the step again from the snapshot` };
  return { state: s };
}
