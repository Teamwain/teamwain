// core/takeover/remove-held.mjs — the disk side of references.mjs for the removal: who in the project needs which of the files that are to be deleted. Only reads.
// What could not be read may start a hook or a script, so those then stay (`unsure`) and the person hears what was not read.
import { realpathSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { CONFIG_FILE } from '#core/config/index.mjs';
import { MANIFEST_FILE } from '#core/init/manifest.mjs';
import { listTree } from '#core/template/adopt.mjs';
import { TAKEOVER_LIMITS, TOOL_FOLDERS, readInside } from './disk.mjs';
import { callsTeamwain, candidates, isStarted, loadsByName, mayLoad, namedIn, neededBy } from './references.mjs';

/** UTF-16 begins with a mark; `decodeContent` reads such a file byte by byte (or, without a NUL, as damaged UTF-8). */
const UTF16 = /^(?:\xFF\xFE|\xFE\xFF|\uFFFD\uFFFD)/;
/** `text` = undefined: nobody could read it. A binary file with a name of its own (a picture, a program) starts nothing. */
const notRead = (path, text) => (text === undefined ? mayLoad(path) : (text.includes('\0') && loadsByName(path)) || (UTF16.test(text) && mayLoad(path)));

/** Where a symbolic link leads, as a path in the project; null = out of the project or nowhere. */
function leadsTo(root, link) {
  try { const to = relative(root, realpathSync(join(root, link))).split(sep).join('/'); return to === '..' || to.startsWith('../') || to.includes(':') ? null : to; } catch { return null; }
}

/**
 * @param {string} root @param {string[]} targets the files the removal would delete
 * `instead` (T94l) = path -> the text the file will have by then (the original of the project that comes back)
 * `holdOf(path, isGone)` = why the file must stay and because of which files, those that are gone left out; null = nothing needs it. `reread(from)` = that file changed;
 * `leftMentions(removed)` = files of the project whose text still names a deleted one; `unread` = files that could not be read; `complete` = the whole project was gone through.
 */
export function linksTo(root, targets, instead = new Map()) {
  const tree = listTree(root, TAKEOVER_LIMITS, TOOL_FOLDERS);
  const [needs, needsRunning, named, calls, unread] = [new Map(), new Map(), new Map(), new Set(), []];
  const nearIn = candidates(targets);
  const record = (map, from, found) => { if (found.size) map.set(from, found); else map.delete(from); };
  const reread = (from) => {
    const read = instead.get(from) ?? readInside(root, from);
    const text = read ?? '';
    const near = nearIn(text);
    if (notRead(from, read) && !unread.includes(from)) unread.push(from);
    const held = neededBy(from, text, targets, { runs: true, near }); // while a workflow of Teamwain stays
    record(needsRunning, from, held);
    record(needs, from, from === CONFIG_FILE ? new Map() : held); // without one nothing reads what the settings name
    record(named, from, new Set(text.includes('\0') ? [] : namedIn(from, text, targets, near)));
    if (callsTeamwain(from, text)) calls.add(from); else calls.delete(from);
  };
  for (const from of new Set([...tree.files, ...targets])) if (from !== MANIFEST_FILE) reread(from);
  const known = new Set(tree.files);
  for (const link of tree.links) {
    const to = leadsTo(root, link);
    // a link to a file or a folder that was gone through is no secret: what is in it was read under its own name
    if (to === null || !(known.has(to) || tree.files.some((f) => f.startsWith(`${to}/`)))) { if (mayLoad(link) && !TOOL_FOLDERS.includes(link.split('/').at(-1))) unread.push(link); continue; }
    const held = new Map(targets.flatMap((p) => (p === to ? [[p, 'sure']] : isStarted(p) && p.startsWith(`${to}/`) ? [[p, 'maybe']] : [])));
    record(needs, link, held); record(needsRunning, link, held);
  }
  const blind = unread.length > 0 || !tree.complete;

  function holdOf(path, isGone) {
    const now = [...calls].some((from) => !isGone(from)) ? needsRunning : needs;
    const by = (kind) => [...now].filter(([from, held]) => from !== path && held.get(path) === kind && !isGone(from)).map(([from]) => from).sort();
    const [sure, maybe] = [by('sure'), by('maybe')];
    if (sure.length) return { why: 'needed', by: sure, ...(maybe.length ? { maybeBy: maybe } : {}) };
    return maybe.length ? { why: 'maybe', by: maybe } : null;
  }
  return {
    holdOf, reread,
    unread: unread.sort(),
    complete: tree.complete,
    /** Which of the waiting files goes next: one nothing needs, so whatever starts a file goes before it; in a circle one that at least nothing surely needs. */
    next(waiting, isGone) {
      const holds = waiting.map((path) => ({ path, why: holdOf(path, isGone)?.why }));
      return (holds.find((h) => !h.why) ?? holds.find((h) => h.why === 'maybe') ?? holds[0]).path;
    },
    /** Which of the targets must stay: a file that stays needs them, and so on through the files that stay because of it. @returns {{ path: string, why: 'needed'|'maybe'|'unsure', by?: string[], maybeBy?: string[] }[]} */
    held() {
      const going = new Set(blind ? targets.filter((path) => !isStarted(path)) : targets);
      const isGone = (from) => going.has(from);
      for (let changed = true; changed;) {
        changed = false;
        for (const path of [...going]) if (holdOf(path, isGone)) { going.delete(path); changed = true; }
      }
      return targets.filter((path) => !going.has(path)).map((path) => ({ path, ...(holdOf(path, isGone) ?? { why: 'unsure' }) }));
    },
    leftMentions: (removed) => [...named].filter(([from, paths]) => !removed.includes(from) && [...paths].some((path) => removed.includes(path))).map(([from]) => from).sort(),
  };
}
