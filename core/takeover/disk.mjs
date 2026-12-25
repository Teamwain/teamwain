// core/takeover/disk.mjs — T94b (#903): the disk side of the inspection: lists and reads a project folder, never writes, never starts a process (not even git, whose config belongs to the project).
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, readdirSync } from 'node:fs';
import { realRoot, stateOf, targetOf } from '#core/init/fs-safe.mjs';
import { MAX_FILE_BYTES, decodeContent } from '#core/security/secrets.mjs';
import { listTree } from '#core/template/adopt.mjs';
import { inspectProject } from './inspect.mjs';

/** Limits of the inspection. The installation from the template keeps its own (`LIST_LIMITS`): its result must not change. */
export const TAKEOVER_LIMITS = Object.freeze({ maxFiles: 30000, maxDepth: 16 });
/** Folders tools make on the computer of a developer. They are not the source of the app and would use up the limit; the report names the ones it skipped. */
export const TOOL_FOLDERS = Object.freeze(['.venv', 'venv', '__pycache__', '.next', '.nuxt', '.dart_tool', '.gradle', '.build', 'Pods']);

/** Text of a regular file inside the project; undefined for a link (also one on the way to the file), a file over the limit, or anything unreadable. */
export function readInside(root, rel) {
  let fd;
  try {
    if (stateOf(root, rel) !== 'file') return undefined;
    fd = openSync(targetOf(root, rel).abs, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    const st = fstatSync(fd);
    return st.isFile() && st.size <= MAX_FILE_BYTES ? decodeContent(readFileSync(fd)) : undefined;
  } catch { return undefined; } finally { if (fd !== undefined) closeSync(fd); }
}

const sizeOf = (root, rel) => { try { return lstatSync(targetOf(root, rel).abs).size; } catch { return undefined; } };

/** The files of the project (and its `links`, never followed) and a function that reads them, for the parts that work with texts. */
export const openProject = (root) => ({ ...listTree(root, TAKEOVER_LIMITS, TOOL_FOLDERS), read: (rel) => readInside(root, rel) });

/** What the list did not get to (or not to the end of): folders and files right in the project behind the limit of files (`listTree` goes by the same order of names), and the folders it could not enter. */
function unseenIn(root, { files, unentered, complete }, { maxFiles }) {
  if (complete) return [];
  const last = files.at(-1);
  const top = last?.split('/')[0];
  const behind = !files.length || files.length < maxFiles ? [] : readdirSync(root).sort((a, b) => (a < b ? -1 : 1)).filter((name) => !['.git', 'node_modules', ...TOOL_FOLDERS].includes(name) && (name > top || (name === top && name !== last)));
  return [...behind, ...unentered.filter((path) => !behind.includes(path.split('/')[0]))];
}

/** Inspect the folder `dir`; `now` = the day the deadlines of the stores are compared with. `unseen` is in the result only when a part of the project was not looked at. Throws only when it is not a folder. */
export function inspectFolder(dir, { limits = TAKEOVER_LIMITS, now = new Date() } = {}) {
  const root = realRoot(dir);
  const tree = listTree(root, limits, TOOL_FOLDERS);
  const unseen = unseenIn(root, tree, limits);
  return { ...inspectProject({ ...tree, read: (rel) => readInside(root, rel), size: (rel) => sizeOf(root, rel), now }), ...(unseen.length ? { unseen } : {}) };
}
