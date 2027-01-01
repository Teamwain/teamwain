// core/blocks/added.mjs — T99d (#1040): building blocks that are not in the public release, added by hand into one PRIVATE project (`teamwain blocks add`). Only files of the project; whether it is private asks added-run.mjs.
// `sync` does not know these blocks: their files are in `extras` of the manifest (we wrote them, `sync` does not manage them, `takeover remove` takes them back) and their lines of the index in ADDED_FILE, from which `sync` puts them back (`withAdded`). Once a release brings such a block, `sync` takes it over and its line leaves the list.
import { readText, removeSafe, stateOf, writeSafe } from '#core/init/fs-safe.mjs';
import { MANIFEST_FILE, entryOf, manifestText, matchesRecorded } from '#core/init/manifest.mjs';
import { pickLanguage } from '#core/i18n/index.mjs';
import { diskText as diskOf, writeAsPlanned } from '#core/setup/as-planned.mjs';
import { BLOCK_FILE, BLOCK_LANGUAGES, BLOCKS_TARGET, INDEX_FILE, forLanguage, indexText, readBlocks } from './blocks.mjs';

export const ADDED_FILE = '.teamwain/added-blocks.json';
const INDEX = `${BLOCKS_TARGET}/${INDEX_FILE}`;
const ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const json = (value) => `${JSON.stringify(value, null, 2)}\n`;
const listText = (blocks) => json({ schemaVersion: 1, blocks });
/** Project paths of a line of the index: its steps and its files. */
const pathsOf = (line) => [line.file, ...(line.files ?? []).map((f) => f.path)].map((p) => `${BLOCKS_TARGET}/${line.id}/${p.slice(line.id.length + 1)}`);
const isLine = (b) => ID.test(b?.id ?? '') && b.file === `${b.id}/${BLOCK_FILE}` && Number.isInteger(b.version) && (b.files === undefined || (Array.isArray(b.files) && b.files.every((f) => typeof f?.path === 'string' && f.path.startsWith(`${b.id}/files/`) && !f.path.includes('..'))));

/** Lines of the index of the added blocks. A damaged list is an error: guessing would take a paid block out of the index. */
export function readAdded(root) {
  if (stateOf(root, ADDED_FILE) === 'missing') return [];
  let data;
  try { data = JSON.parse(readText(root, ADDED_FILE)); } catch { throw new Error(`${ADDED_FILE} is not valid JSON`); }
  if (data?.schemaVersion !== 1 || !Array.isArray(data.blocks) || !data.blocks.every(isLine) || new Set(data.blocks.map((b) => b.id)).size !== data.blocks.length) throw new Error(`${ADDED_FILE}: unexpected shape`);
  return data.blocks;
}

/** Text of the index with the added blocks; an added one stands instead of the one Teamwain has. */
function mergedIndex(text, added) {
  const index = JSON.parse(text);
  const mine = new Set(added.map((b) => b.id));
  return json({ ...index, blocks: [...index.blocks.filter((b) => !mine.has(b.id)), ...added].sort((a, b) => (a.id < b.id ? -1 : 1)) });
}

/**
 * For `sync`: the files of the plan with the added blocks in the index. An added block Teamwain now installs itself, in the same or a newer version, is taken over: `sync` manages all its files from now on
 * (also those the public version does not have: they go) and `rest` is the list without it. A newer added version stays as it is until the release catches up.
 * @returns {{ files: object[], taken: Record<string, object>, rest: object[]|null }} `rest` null = the list does not change
 */
export function withAdded(root, files, extras) {
  const added = readAdded(root);
  const index = added.length ? files.find((f) => f.path === INDEX) : null;
  if (!index) return { files, taken: {}, rest: null };
  const versions = new Map(JSON.parse(index.text).blocks.map((b) => [b.id, b.version]));
  const isTaken = (b) => versions.get(b.id) >= b.version;
  const rest = added.filter((b) => !isTaken(b));
  const ours = rest.map((b) => `${BLOCKS_TARGET}/${b.id}/`);
  return {
    files: files.filter((f) => !ours.some((folder) => f.path.startsWith(folder))).map((f) => (f === index ? { ...f, text: mergedIndex(f.text, rest) } : f)),
    taken: Object.fromEntries(added.filter(isTaken).flatMap(pathsOf).filter((p) => extras[p]).map((p) => [p, extras[p]])),
    rest: rest.length < added.length ? rest : null,
  };
}

/** The extras of the manifest with the list of `blocks`. */
const withList = ({ [ADDED_FILE]: _, ...extras }, blocks) => (blocks.length ? { ...extras, [ADDED_FILE]: entryOf(listText(blocks), true) } : extras);
function writeList(root, blocks) {
  if (blocks.length) writeSafe(root, ADDED_FILE, listText(blocks), { overwrite: true });
  else if (stateOf(root, ADDED_FILE) === 'file') removeSafe(root, ADDED_FILE);
}

/** For `sync`: the extras without what it took over, and the write of the shorter list (after the manifest: an interrupted run is finished by the next one). */
export function afterTaking(extras, { taken, rest }) {
  if (!rest) return { extras, write() {} };
  return { extras: withList(Object.fromEntries(Object.entries(extras).filter(([p]) => !taken[p])), rest), write: (root) => writeList(root, rest) };
}

/** The added blocks `sync` has not taken over since. */
const stillAdded = (root, manifest) => readAdded(root).filter((b) => !manifest.files[`${BLOCKS_TARGET}/${b.file}`]);

const problem = (code, items = []) => ({ code, items });
/** Our record of a file: of an added block, or of one Teamwain installed itself and later stopped to deliver (`sync` leaves its files and their record). */
const recordOf = (manifest, path) => manifest.extras[path] ?? manifest.files[path];
/** T285: every file `writeAdded` may touch, as it is now. */
const seenOf = (root, files, gone) => Object.fromEntries([...files.map((f) => f.path), ...gone, ADDED_FILE, INDEX, MANIFEST_FILE].map((p) => [p, diskOf(root, p)]));

/** The index as Teamwain wrote it, without the added blocks; or a problem. */
function indexOf(root, manifest, added) {
  const text = diskOf(root, INDEX);
  if (text === null || !manifest.files[INDEX]) return problem('noBlocks');
  if (!matchesRecorded(manifest.files[INDEX], text)) return problem('indexEdited', [INDEX]);
  const index = JSON.parse(text);
  const mine = new Set(added.map((b) => b.id));
  return { base: json({ ...index, blocks: index.blocks.filter((b) => !mine.has(b.id)) }) };
}

/**
 * What `add` would do. Writes nothing. @param {string} source folder with `blocks/<id>/` @param {{ config: object, manifest: object }} project of `loadProject`
 * @returns {{ problems: object[], add: string[], update: string[], same: string[], skipped: { id: string, why: 'known'|'profile' }[], write?: { files: { path: string, text: string }[], added: object[], index: string } }}
 */
export function addPlan(root, source, { config, manifest }, only = []) {
  const none = { problems: [], add: [], update: [], same: [], skipped: [] };
  const all = readBlocks(source);
  if (!all.length) return { ...none, problems: [problem('nothingThere')] };
  const unknown = only.filter((id) => !all.some((b) => b.id === id));
  if (unknown.length) return { ...none, problems: [problem('unknownId', unknown)] };
  const before = stillAdded(root, manifest);
  const index = indexOf(root, manifest, before);
  if (index.code) return { ...none, problems: [index] };
  const known = new Set(JSON.parse(index.base).blocks.map((b) => b.id));
  const wanted = all.filter((b) => !only.length || only.includes(b.id));
  const fits = (b) => !config.app?.profile || b.profiles.includes(config.app.profile);
  const skipped = wanted.filter((b) => known.has(b.id) || !fits(b)).map((b) => ({ id: b.id, why: known.has(b.id) ? 'known' : 'profile' }));
  const blocks = wanted.filter((b) => !known.has(b.id) && fits(b));
  const chosen = pickLanguage({ config }); // the same as buildPlan
  const language = BLOCK_LANGUAGES.includes(chosen) ? chosen : 'en';
  const lines = JSON.parse(indexText(blocks, language)).blocks;
  const result = { ...none, skipped };
  const files = []; const edited = []; const gone = [];
  for (const [n, b] of blocks.entries()) {
    const now = [{ path: BLOCK_FILE, text: forLanguage(b.text, language) }, ...b.files].map(({ path, text }) => ({ path: `${BLOCKS_TARGET}/${b.id}/${path}`, text }));
    const old = before.find((x) => x.id === b.id);
    const changed = now.filter((f) => diskOf(root, f.path) !== f.text);
    edited.push(...changed.filter((f) => stateOf(root, f.path) !== 'missing' && !matchesRecorded(recordOf(manifest, f.path), diskOf(root, f.path))).map((f) => f.path));
    const dropped = old ? pathsOf(old).filter((p) => !now.some((f) => f.path === p)) : [];
    edited.push(...dropped.filter((p) => stateOf(root, p) !== 'missing' && !matchesRecorded(manifest.extras[p], diskOf(root, p))));
    gone.push(...dropped);
    files.push(...now);
    result[!old ? 'add' : changed.length || dropped.length || JSON.stringify(old) !== JSON.stringify(lines[n]) ? 'update' : 'same'].push(b.id);
  }
  if (edited.length) return { ...result, problems: [problem('edited', edited)] };
  if (!blocks.length) return { ...result, problems: [problem('nothingNew')] };
  const added = [...before.filter((b) => !lines.some((l) => l.id === b.id)), ...lines].sort((x, y) => (x.id < y.id ? -1 : 1));
  return { ...result, write: { files, gone, added, index: mergedIndex(index.base, added), seen: seenOf(root, files, gone) } };
}

/** Writes the plan, all of it or nothing: a file that changed since the plan throws `ChangedSincePlan`. A run that was killed is finished by running it again (a file with the right content is no obstacle); between the index and the manifest, right at the end, `sync` has to come first, as the refusal `indexEdited` says. */
export function writeAdded(root, manifest, { files, gone, added, index, seen }) {
  const extras = { ...Object.fromEntries(Object.entries(manifest.extras).filter(([p]) => !gone.includes(p))), ...Object.fromEntries(files.map((f) => [f.path, entryOf(f.text, true)])) };
  const ours = added.map((b) => `${BLOCKS_TARGET}/${b.id}/`); // a block Teamwain once installed itself is an added one from now on
  const rest = Object.fromEntries(Object.entries(manifest.files).filter(([p]) => !ours.some((folder) => p.startsWith(folder))));
  const record = manifestText(manifest.ref, { ...rest, [INDEX]: entryOf(index, manifest.files[INDEX].wrote) }, manifest.own, withList(extras, added), manifest.takenOver, manifest.emptyFolders);
  const list = { path: ADDED_FILE, text: added.length ? listText(added) : null }, lines = { path: INDEX, text: index };
  writeAsPlanned(root, [
    ...files.map(({ path, text }) => ({ path, text })), ...gone.map((path) => ({ path, text: null })),
    ...(added.length ? [list, lines] : [lines, list]), { path: MANIFEST_FILE, text: record },
  ].map((c) => ({ ...c, was: seen[c.path] })));
}

/** What `blocks remove` would do: only an added block, whole or not at all. */
export function removePlan(root, { manifest }, ids) {
  const before = stillAdded(root, manifest);
  const unknown = ids.filter((id) => !before.some((b) => b.id === id));
  if (unknown.length) return { problems: [problem('notAdded', unknown)], remove: [] };
  const index = indexOf(root, manifest, before);
  if (index.code) return { problems: [index], remove: [] };
  const gone = before.filter((b) => ids.includes(b.id)).flatMap(pathsOf);
  const edited = gone.filter((p) => stateOf(root, p) !== 'missing' && !matchesRecorded(manifest.extras[p], diskOf(root, p)));
  if (edited.length) return { problems: [problem('edited', edited)], remove: [] };
  const added = before.filter((b) => !ids.includes(b.id));
  return { problems: [], remove: ids, write: { files: [], gone, added, index: mergedIndex(index.base, added), seen: seenOf(root, [], gone) } };
}
