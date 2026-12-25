// core/init/originals.mjs — T94l (#967): in a taken-over project `sync --adopt` replaces a file of the project with ours. Its bytes and rights are kept here first, so that `takeover remove` returns exactly
// what was there. Base64: git may change line ends of a copy, and a copy with its own name could be run by the tests or the workflows of the project.
import { chmodSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { sha256 } from './manifest.mjs';
import { assertNoSymlink, readText, stateOf, targetOf } from './fs-safe.mjs';

export const ORIGINALS_FILE = '.teamwain/originals.json';
const VERSION = 1;
const isMap = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isGood = (o) => isMap(o) && Number.isInteger(o.mode) && o.mode >= 0 && o.mode <= 0o777 && typeof o.base64 === 'string' && o.sha256 === sha256(Buffer.from(o.base64, 'base64'));

/** Path -> `{ mode, sha256, base64 }`. Throws when the file is damaged: a wrong original must never be returned, and nobody may lose the list by writing over it. */
export function readOriginals(root) {
  if (stateOf(root, ORIGINALS_FILE) === 'missing') return {};
  let data;
  try { data = JSON.parse(readText(root, ORIGINALS_FILE)); } catch { throw new Error(`${ORIGINALS_FILE} is not valid JSON`); }
  if (data?.schemaVersion !== VERSION || !isMap(data.files)) throw new Error(`${ORIGINALS_FILE}: unexpected shape`);
  const bad = Object.entries(data.files).find(([, o]) => !isGood(o));
  if (bad) throw new Error(`${ORIGINALS_FILE}: the original of ${bad[0]} is damaged`);
  return data.files;
}
export const originalsText = (files) => `${JSON.stringify({ schemaVersion: VERSION, files: Object.fromEntries(Object.keys(files).sort().map((p) => [p, files[p]])) }, null, 2)}\n`;

/** The file as it is now. */
export function originalOf(root, path) {
  assertNoSymlink(root, path);
  const { abs } = targetOf(root, path);
  const bytes = readFileSync(abs);
  return { mode: statSync(abs).mode & 0o777, sha256: sha256(bytes), base64: bytes.toString('base64') };
}
export const bytesOf = (original) => Buffer.from(original.base64, 'base64');

/** The originals that are not back yet; one a person has put back already (from the history of git) needs nothing. */
export const pendingOriginals = (root) => Object.fromEntries(Object.entries(readOriginals(root)).filter(([path, o]) => { try { return originalOf(root, path).sha256 !== o.sha256; } catch { return true; } }));

/** Puts the original back at once (written next to it, then renamed): an interrupted run leaves the one or the other, never a half. */
export function restoreOriginal(root, path, original) {
  if (stateOf(root, path) !== 'file') throw new Error(`not here any more: ${path}`);
  const { abs } = targetOf(root, path);
  const temporary = `${abs}.teamwain-restore`;
  const bytes = bytesOf(original);
  if (stateOf(root, `${path}.teamwain-restore`) === 'file') { // left by an interrupted run: only a beginning of this very original is ours to delete
    const left = readFileSync(temporary);
    if (bytes.subarray(0, left.length).equals(left)) rmSync(temporary);
  }
  try {
    writeFileSync(temporary, bytes, { flag: 'wx' });
    chmodSync(temporary, original.mode);
    renameSync(temporary, abs);
  } catch (e) { if (e.code !== 'EEXIST') rmSync(temporary, { force: true }); throw e; }
}
