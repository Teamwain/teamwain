// scripts/release/public-blocks.mjs — T99a (#1030): only the building blocks of the list go out with a public release. A new block is private until the owner adds it. FAIL CLOSED: no list = no release.
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { BLOCKS_SOURCE, BLOCK_FILE, INDEX_FILE, indexText, readBlocks } from '#core/blocks/blocks.mjs';

export const PUBLIC_BLOCKS_FILE = 'scripts/release/public-blocks.txt';
const TEMPLATES = 'templates';
const BLOCKS = `${TEMPLATES}/${BLOCKS_SOURCE}`;
const TESTS = 'core/blocks/__tests__';

/** The ids of the list; throws when there is none or a line is no id. */
export function publicBlocks(dir) {
  const ids = readFileSync(join(dir, PUBLIC_BLOCKS_FILE), 'utf8').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  if (!ids.length || ids.some((id) => !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id))) throw new Error(`${PUBLIC_BLOCKS_FILE}: one id of a block per line`);
  return ids;
}

const list = (dir, path) => (existsSync(join(dir, path)) ? readdirSync(join(dir, path), { withFileTypes: true }) : []);
const foldersOf = (dir) => list(dir, BLOCKS).filter((e) => e.isDirectory()).map((e) => e.name);

/** Takes the blocks outside the list and their tests out of the snapshot and writes the index of the rest. @returns {string[]} their ids */
export function keepPublicBlocks(dir) {
  const open = publicBlocks(dir);
  const closed = foldersOf(dir).filter((id) => !open.includes(id));
  for (const id of closed) {
    rmSync(join(dir, BLOCKS, id), { recursive: true });
    for (const { name } of list(dir, TESTS)) if (name === `block-${id}.test.mjs` || name.startsWith(`block-${id}-`)) rmSync(join(dir, TESTS, name), { recursive: true });
  }
  if (existsSync(join(dir, BLOCKS))) writeFileSync(join(dir, BLOCKS, INDEX_FILE), indexText(readBlocks(join(dir, TEMPLATES))));
  return closed;
}

/** Everything under the folder of the blocks, a link as itself (never followed). */
const everything = (dir, path = BLOCKS) => list(dir, path).flatMap((e) => (e.isDirectory() ? everything(dir, `${path}/${e.name}`) : [{ path: `${path}/${e.name}`, isFile: e.isFile() }]));

/** What is in the folder of the blocks and is neither the index nor a file a public block names in its header. */
function strayFiles(dir, blocks) {
  const known = [`${BLOCKS}/${INDEX_FILE}`, ...blocks.flatMap((b) => [BLOCK_FILE, ...b.files.map((f) => f.path)].map((f) => `${BLOCKS}/${b.id}/${f}`))];
  return everything(dir).filter((f) => !f.isFile || !known.includes(f.path)).map((f) => f.path);
}

const AMONG_BLOCKS = /(?:^|\/)blocks\//;
/** The name of a block as a name. One with a hyphen counts anywhere. A single word is also a word of a sentence and a key of a text, so it counts in a path, in `block-<id>`, and in quotes only among the blocks and their tests. */
function namesIt(id, { path, text }) {
  if (id.includes('-')) return new RegExp(`(?<![a-z0-9-])(?:block-)?${id.replaceAll('-', '[-_]?')}(?![a-z0-9])`, 'i').test(`${path}\n${text}`); // also `know_how`, `Know-How`, `knowHow`
  const among = AMONG_BLOCKS.test(path);
  return new RegExp(`(?:blocks/|block-)${id}(?![a-z0-9])`).test(`${path}\n${text}`) || (among && (new RegExp(`['"\`]${id}['"\`]`).test(text) || new RegExp(`[^a-z0-9]${id}[^a-z0-9]`).test(path)));
}
/** Files that name a left-out block, by their text or their own name. @param {{ path: string, text: string }[]} files */
export const namesOfClosed = (files, closed) => files.flatMap((f) => closed.filter((id) => namesIt(id, f)).map((id) => `${f.path}: ${id}`));

const RECIPE = new RegExp(`(?:^|/)${BLOCK_FILE.replace('.', '\\.')}$`, 'i');
/** The made-up block of the tests; every other recipe has to lie in the folder of a public block. */
const TEST_RECIPE = `${TESTS}/fixtures/templates/blocks/plate-weight/${BLOCK_FILE}`;
/** Problems of a finished snapshot (empty = fine): a recipe anywhere else, and anything in the folder of the blocks, or a line of the index, that does not belong to a block of the list. */
export function publicBlockProblems(dir) {
  const moved = everything(dir, '').map((f) => f.path.slice(1)).filter((f) => RECIPE.test(f) && f !== TEST_RECIPE && !f.startsWith(`${BLOCKS}/`));
  if (moved.length) return [`recipes of building blocks outside ${BLOCKS}: ${moved.join(', ')}`];
  if (!existsSync(join(dir, BLOCKS))) return [];
  let open;
  try { open = publicBlocks(dir); } catch (e) { return [`the list of public building blocks cannot be read (${String(e.message).split('\n')[0]})`]; }
  try {
    const inIndex = JSON.parse(readFileSync(join(dir, BLOCKS, INDEX_FILE), 'utf8')).blocks.map((b) => b.id);
    const closed = [...new Set([...foldersOf(dir), ...inIndex])].filter((id) => !open.includes(id));
    if (closed.length) return [`building blocks that are not public: ${closed.join(', ')} (${PUBLIC_BLOCKS_FILE})`];
    const stray = strayFiles(dir, readBlocks(join(dir, TEMPLATES)));
    return stray.length ? [`files that belong to no public building block: ${stray.join(', ')}`] : [];
  } catch (e) { return [`${BLOCKS} cannot be read (${String(e.message).split('\n')[0]})`]; }
}
