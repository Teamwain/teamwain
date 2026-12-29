// core/blocks/files.mjs — T96i (#992): finished, tested code a block may carry in `templates/blocks/<id>/files/`, next to its BLOCK.md. How to add it and test it: templates/README.md.
// Nothing here is ever run by Teamwain: the files are installed without the right to run and the agent copies them into the app, where they belong to the project.
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { sha256 } from '#core/init/manifest.mjs';

export const FILES_DIR = 'files';
export const BLOCK_FILE_MAX_LINES = 350;
/** Limits of one block: how many files and how much text together. */
export const BLOCK_FILES_MAX = 10;
export const BLOCK_FILES_MAX_BYTES = 120_000;
/** One flat folder; lower case only, so two names are never the same file on a Mac or on Windows. */
const NAME = '[a-z0-9_][a-z0-9_-]*(?:\\.[a-z0-9]+)+';
const PATH_RE = new RegExp(`^${FILES_DIR}/${NAME}$`);
const INSTALLED_RE = new RegExp(`^\\.teamwain/blocks/[a-z0-9-]+/${FILES_DIR}/${NAME}$`);
/** Names a test tool of the project would collect and run by itself. The tests of these files live in this repo. */
const COLLECTED_RE = /\/(?:test[_-]|conftest\.)|[._-](?:test|spec)\./;
const CONTROL_RE = /[\u0000-\u0008\u000b-\u001f\u007f]/;

/** The header field `files` as a list of paths inside the block; `fail` throws. */
export function parseFileList(value, fail) {
  const list = value.split(',').map((p) => p.trim());
  for (const p of list) {
    if (!PATH_RE.test(p)) fail(`bad path in "files": "${p}" (expected ${FILES_DIR}/<lower-case name with an extension>)`);
    if (COLLECTED_RE.test(p)) fail(`"${p}" looks like a test: test tools of the project would run it`);
  }
  if (new Set(list).size !== list.length) fail('a path is twice in "files"');
  if (list.length > BLOCK_FILES_MAX) fail(`${list.length} files, at most ${BLOCK_FILES_MAX}`);
  return list;
}

const lstat = (path) => { try { return lstatSync(path); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } };

function readOne(dir, path, fail) {
  const stat = lstat(join(dir, path)) ?? fail(`"${path}" is in the header but not in the folder`);
  if (!stat.isFile()) fail(`"${path}" is not a regular file`);
  if (stat.mode & 0o111) fail(`"${path}" has the right to run (chmod -x)`);
  const raw = readFileSync(join(dir, path));
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(raw); } catch { fail(`"${path}" is not a text file (UTF-8)`); }
  if (CONTROL_RE.test(text) || text.startsWith('\ufeff')) fail(`"${path}" is not a plain text file (control characters, CRLF or a byte order mark)`);
  const lines = text.replace(/\n$/, '').split('\n').length;
  if (lines > BLOCK_FILE_MAX_LINES) fail(`"${path}" has ${lines} lines, at most ${BLOCK_FILE_MAX_LINES}`);
  return { path, text, bytes: raw.length };
}

/**
 * The files of the block in `dir`: exactly those of the header (`listed`), one more or one less is an error.
 * @returns {{ path: string, text: string, sha256: string }[]} sorted by path
 */
export function readBlockFiles(dir, listed, fail) {
  const folder = lstat(join(dir, FILES_DIR));
  if (folder && !folder.isDirectory()) fail(`"${FILES_DIR}" is not a folder`);
  for (const name of folder ? readdirSync(join(dir, FILES_DIR)).sort() : []) {
    if (!listed.includes(`${FILES_DIR}/${name}`)) fail(`"${FILES_DIR}/${name}" is in the folder but not in the header`);
  }
  const files = [...listed].sort().map((path) => readOne(dir, path, fail));
  const bytes = files.reduce((sum, f) => sum + f.bytes, 0);
  if (bytes > BLOCK_FILES_MAX_BYTES) fail(`the files have ${bytes} bytes together, at most ${BLOCK_FILES_MAX_BYTES}`);
  return files.map(({ path, text }) => ({ path, text, sha256: sha256(text) }));
}

/** Is it an installed file of a block (a project path)? */
export const isInstalledBlockFile = (path) => INSTALLED_RE.test(path);

/** The folder of the block an installed path belongs to: `.teamwain/blocks/<id>/`. */
const blockFolder = (path) => path.split('/').slice(0, 3).join('/') + '/';

/**
 * What `sync` takes out of a project: files a block no longer has and, when the whole block is gone, its BLOCK.md with them (after `files/`, so the emptied folder goes too).
 * A block that never had files keeps its BLOCK.md: those steps point to nothing that is missing.
 * @param {string[]} recorded paths in the manifest @param {string[]} planned paths Teamwain installs now
 */
export function droppedBlockPaths(recorded, planned) {
  const now = new Set(planned);
  const files = recorded.filter((p) => isInstalledBlockFile(p) && !now.has(p));
  const steps = [...new Set(files.map((p) => `${blockFolder(p)}BLOCK.md`))].filter((p) => recorded.includes(p) && !now.has(p));
  return [...files, ...steps];
}

/** `paths` without the blocks that carry code and have a part the person edited: steps and code go together or stay together. */
export function wholeBlocksOnly(paths, recorded, isEdited) {
  const kept = new Set(recorded.filter(isInstalledBlockFile).map(blockFolder).filter((folder) => recorded.some((p) => p.startsWith(folder) && isEdited(p))));
  return paths.filter((p) => !kept.has(blockFolder(p)));
}
