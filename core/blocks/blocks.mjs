// core/blocks/blocks.mjs — building blocks (T89a): short verified recipes an agent opens when an idea needs them. Delivery: `blockFiles` in the install plan.
// To add one: `templates/blocks/<id>/BLOCK.md` with the header fields below (`id` = folder name, `asks.*` = one question for a person),
// then in English the sections in BLOCK_SECTIONS, at most BLOCK_MAX_LINES lines; after a header change run `node core/blocks/build-index.mjs`.
// A block may also carry finished code in `files/`, named in the optional field `files` (T96i, files.mjs); then run the script after a change of the code too.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CONFIG_PROFILE_IDS } from '#core/profiles/catalog.mjs';
import { parseFileList, readBlockFiles } from './files.mjs';

/** Source folder below `templates/` and the folder in a project (inside `.teamwain/`, so it never collides with a folder of the user's app). */
export const BLOCKS_SOURCE = 'blocks';
export const BLOCKS_TARGET = '.teamwain/blocks';
export const BLOCK_FILE = 'BLOCK.md';
export const INDEX_FILE = 'index.json';
export const BLOCK_MAX_LINES = 120;
export const BLOCK_LANGUAGES = Object.freeze(['cs', 'en', 'de']);
export const BLOCK_SECTIONS = Object.freeze(['## Steps', '## Common mistakes', '## Test', '## Never']);
const FIELDS = ['id', 'version', 'profiles', 'when', ...BLOCK_LANGUAGES.map((l) => `asks.${l}`)];
const OPTIONAL_FIELDS = ['files'];
const HEADER_RE = /^---\n([\s\S]*?)\n---\n/;

/** @returns {{ id: string, version: number, profiles: string[], when: string, asks: Record<string,string>, files?: string[] }} throws on anything outside the format */
export function parseBlock(text, name = BLOCK_FILE) {
  const fail = (why) => { throw new Error(`${name}: ${why}`); };
  const head = HEADER_RE.exec(text)?.[1] ?? fail('missing header');
  const fields = new Map();
  for (const line of head.split('\n')) {
    const m = /^([a-z.]+): (\S.*)$/.exec(line) ?? fail(`bad header line "${line}"`);
    if (![...FIELDS, ...OPTIONAL_FIELDS].includes(m[1]) || fields.has(m[1])) fail(`unknown or repeated field "${m[1]}"`);
    fields.set(m[1], m[2].trim());
  }
  for (const f of FIELDS) if (!fields.has(f)) fail(`missing field "${f}"`);
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(fields.get('id'))) fail('bad id');
  if (!/^[1-9]\d*$/.test(fields.get('version'))) fail('bad version');
  const profiles = fields.get('profiles').split(',').map((p) => p.trim());
  for (const p of profiles) if (!CONFIG_PROFILE_IDS.includes(p)) fail(`unknown profile "${p}" (known: ${CONFIG_PROFILE_IDS.join(', ')})`);
  const lines = text.replace(/\n$/, '').split('\n').length;
  if (lines > BLOCK_MAX_LINES) fail(`${lines} lines, at most ${BLOCK_MAX_LINES}`);
  for (const s of BLOCK_SECTIONS) if (!text.includes(`\n${s}\n`)) fail(`missing section "${s}"`);
  const files = fields.has('files') ? parseFileList(fields.get('files'), fail) : [];
  const steps = text.replace(HEADER_RE, '');
  for (const f of files) if (!steps.includes(f)) fail(`the steps never name "${f}", so nobody would copy it`);
  return {
    id: fields.get('id'),
    version: Number(fields.get('version')),
    profiles,
    when: fields.get('when'),
    asks: Object.fromEntries(BLOCK_LANGUAGES.map((l) => [l, fields.get(`asks.${l}`)])),
    ...(files.length ? { files } : {}),
  };
}

/** All blocks below `<templatesDir>/blocks/`, sorted by id. No folder = no blocks. */
export function readBlocks(templatesDir) {
  const root = join(templatesDir, BLOCKS_SOURCE);
  let entries;
  try { entries = readdirSync(root, { withFileTypes: true }); } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
  return entries.filter((e) => e.isDirectory()).map((e) => e.name).sort().map((dir) => {
    const name = `${BLOCKS_SOURCE}/${dir}/${BLOCK_FILE}`;
    const text = readFileSync(join(root, dir, BLOCK_FILE), 'utf8');
    const meta = parseBlock(text, name);
    if (meta.id !== dir) throw new Error(`${name}: id "${meta.id}" differs from the folder`);
    const files = readBlockFiles(join(root, dir), meta.files ?? [], (why) => { throw new Error(`${name}: ${why}`); });
    return { ...meta, files, text, template: name };
  });
}

/** Text of the index. A block with files also lists them with their sha256 (paths from the folder of the blocks, as `file`); without `language` the question has all languages (the repo file), with it only that one (a project). */
export function indexText(blocks, language) {
  const list = blocks.map(({ id, version, profiles, when, asks, files }) => ({
    id, version, profiles, when, asks: language ? asks[language] : asks, file: `${id}/${BLOCK_FILE}`,
    ...(files.length ? { files: files.map((f) => ({ path: `${id}/${f.path}`, sha256: f.sha256 })) } : {}),
  }));
  return `${JSON.stringify({ schemaVersion: 1, blocks: list }, null, 2)}\n`;
}

/** The block as installed: the header keeps only the question of the project language, as `asks`. */
export const forLanguage = (text, language) => text.replace(HEADER_RE, (head) => head
  .replace(new RegExp(`^asks\\.(?!${language}:).*\\n`, 'gm'), '')
  .replace(`asks.${language}:`, 'asks:'));

const targetPath = (b, path = BLOCK_FILE) => `${BLOCKS_TARGET}/${b.id}/${path}`;
/** Is the block made for this `app.profile`? A project without a profile (adopted or older) gets every block. */
const fits = (b, profile) => !profile || b.profiles.includes(profile);

/** Files of the install plan: BLOCK.md and the `files/` of every block made for `profile` plus the index of exactly those (empty when there is none). */
export function blockFiles(templatesDir, language, profile) {
  const all = readBlocks(templatesDir);
  if (!all.length) return [];
  const blocks = all.filter((b) => fits(b, profile));
  const lang = BLOCK_LANGUAGES.includes(language) ? language : 'en';
  return [
    ...blocks.flatMap((b) => [
      { path: targetPath(b), text: forLanguage(b.text, lang), mode: 0o644, template: b.template },
      ...b.files.map((f) => ({ path: targetPath(b, f.path), text: f.text, mode: 0o644, template: `${BLOCKS_SOURCE}/${b.id}/${f.path}` })),
    ]),
    { path: `${BLOCKS_TARGET}/${INDEX_FILE}`, text: indexText(blocks, lang), mode: 0o644, template: `${BLOCKS_SOURCE}/${INDEX_FILE}` },
  ];
}

/** Paths of the blocks made only for other profiles: `sync` takes them out of a project that still has them unchanged (`files/` first, so the emptied folders go too). */
export const foreignBlockPaths = (templatesDir, profile) => readBlocks(templatesDir).filter((b) => !fits(b, profile)).flatMap((b) => [...b.files.map((f) => targetPath(b, f.path)), targetPath(b)]);
