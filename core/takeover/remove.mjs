// core/takeover/remove.mjs — T94h1 (#921): the way back: which files of Teamwain can leave the project, and their removal. Only the project folder is touched: no git, no GitHub, no process.
// A file goes only when the manifest says Teamwain created it (`wrote`) AND nobody changed it since. Everything else stays and is named: not knowing is never a reason to delete.
// Nothing that stays may start or load a deleted file (references.mjs): what it needs or may need stays with it (`needed`, `maybe`), and the person hears because of which file.
// T94l (#967): a file of the project `sync --adopt` replaced comes back as it was (core/init/originals.mjs) unless somebody changed ours meanwhile.
// When a part of the project could not be read, the hooks and scripts stay too (`unsure`). A file of the person is never rewritten.
import { readdirSync, rmdirSync } from 'node:fs';
import { CONFIG_FILE } from '#core/config/index.mjs';
import { CHAT_DIR, CHAT_PLAYBOOKS, CHAT_TEMPLATES } from '#core/init/chat.mjs';
import { assertNoSymlink, readText, removeSafe, stateOf, targetOf, writeSafe } from '#core/init/fs-safe.mjs';
import { MANIFEST_FILE, manifestText, matchesLater, matchesRecorded, matchesSettings, wasHere, wroteIt } from '#core/init/manifest.mjs';
import { LOCK_FILE, PACKAGE_FILE } from '#core/init/node-project.mjs';
import { ORIGINALS_FILE, bytesOf, pendingOriginals, restoreOriginal } from '#core/init/originals.mjs';
import { VARS_FILE, loadManifest } from '#core/init/project.mjs';
import { decodeContent } from '#core/security/secrets.mjs';
import { GUIDE_FILE } from '#core/setup/guide.mjs';
import { SETUP_FILE } from '#core/setup/routines-run.mjs';
import { linksTo } from './remove-held.mjs';
import { isWorkflow, outsideSteps, runsOnServer, scheduledOf } from './remove-outside.mjs';

/** The project builds on them from the first day, so they stay even when Teamwain created them. Compared in lower case: on a Mac and on Windows `Package.json` is the same file. */
const NEVER = Object.freeze([PACKAGE_FILE, LOCK_FILE]);
/** Files Teamwain writes that a manifest may not know (an older installation, the guide of the wizard). */
const UNRECORDED = Object.freeze([CONFIG_FILE, VARS_FILE, GUIDE_FILE, SETUP_FILE, ...[...CHAT_TEMPLATES, ...CHAT_PLAYBOOKS].map((name) => `${CHAT_DIR}/${name}`)]);

const unchanged = (path, entry, text) => (path === CONFIG_FILE ? matchesSettings : matchesRecorded)(entry, text) || matchesLater(entry, text);

/** The store of git is never ours, whatever a list in the project says. */
const insideGit = (path) => path.split('/').some((p) => p.toLowerCase() === '.git');

/**
 * What happens to one file: `remove`, `gone` (already deleted) or the reason why it stays:
 * `blocked` (a link or a folder is in the way, or the path leads out of the project), `project`, `unknown` (not certain that Teamwain created it), `edited`.
 */
function verdictOf(root, path, entry) {
  try {
    if (insideGit(path)) return 'blocked';
    if (stateOf(root, path) === 'missing') return 'gone';
    if (NEVER.includes(path.toLowerCase()) || wasHere(entry)) return 'project';
    if (!wroteIt(entry)) return 'unknown';
    return unchanged(path, entry, readText(root, path)) ? 'remove' : 'edited';
  } catch { return 'blocked'; }
}

/** T94l: a file with a kept original: `restore` while ours is untouched; null = somebody changed or deleted it, so nothing is written over it. */
function returnOf(root, path, entry) {
  if (insideGit(path)) return null;
  try { return stateOf(root, path) === 'file' && matchesRecorded(entry, readText(root, path)) ? 'restore' : null; } catch { return null; }
}

/** Why the manifest stays, or null = it can go: it is the only record of what is left. One recorded file without a mark is enough (an older installation a newer `sync` added a file to); a file that was here before us is not. */
function manifestStays(records, kept) {
  if (kept.some((k) => ['originals', 'edited', 'blocked', 'needed', 'maybe', 'unsure'].includes(k.why))) return 'left';
  return kept.some((k) => k.why === 'unknown') || !Object.values(records).some(wroteIt) ? 'unknown' : null;
}

/**
 * Reads the project, writes nothing. Throws when the manifest is damaged or is not a regular file.
 * @param {string} root real path of the project
 * `mentions` = files of the project that still name a deleted one; `unread`, `complete` = what of the project could not be read (remove-held.mjs);
 * `outside` = what to cancel on GitHub and elsewhere, null when nothing is deleted (the installation lives on and needs it); `running` see `runningAfter`.
 * @returns {{ state: 'none' } | { state: 'ready', remove: string[], restore: string[], keep: { path: string, why: string, by?: string[], maybeBy?: string[] }[], mentions: string[], unread: string[], complete: boolean, manifest: 'left'|'unknown'|null, outside: object|null, running: object }}
 */
export function removalPlan(root) {
  if (stateOf(root, MANIFEST_FILE) === 'missing') return { state: 'none' };
  const manifest = loadManifest(root);
  const records = { ...manifest.files, ...manifest.extras };
  const originals = pendingOriginals(root);
  const all = { ...Object.fromEntries([...UNRECORDED, ...manifest.own].map((path) => [path, undefined])), ...records };
  const judged = Object.keys(all).sort().map((path) => ({ path, why: (Object.hasOwn(originals, path) && returnOf(root, path, all[path])) || verdictOf(root, path, all[path]) }));
  const restore = judged.filter((f) => f.why === 'restore').map((f) => f.path);
  const mine = judged.filter((f) => f.why === 'remove').map((f) => f.path);
  const links = linksTo(root, mine, new Map(restore.map((path) => [path, decodeContent(bytesOf(originals[path]))])));
  const held = links.held();
  const keep = [...held, ...judged.filter((f) => !['remove', 'gone', 'restore'].includes(f.why))].sort((a, b) => (a.path < b.path ? -1 : 1)).map((f) => (f.why === 'unknown' && manifest.own.includes(f.path) ? { ...f, why: 'project' } : f));
  if (Object.keys(originals).some((path) => !restore.includes(path))) keep.push({ path: ORIGINALS_FILE, why: 'originals' });
  const present = judged.filter((f) => f.path in records && !['gone', 'blocked'].includes(f.why)).map((f) => f.path);
  const remove = mine.filter((path) => !held.some((f) => f.path === path));
  const stays = manifestStays(records, keep.filter((f) => f.path in records || f.path === ORIGINALS_FILE));
  const scheduled = scheduledOf(root, judged.filter((f) => !['gone', 'blocked'].includes(f.why)).map((f) => f.path));
  return {
    state: 'ready',
    remove,
    restore,
    keep,
    mentions: links.leftMentions(remove),
    unread: links.unread,
    complete: links.complete,
    manifest: stays,
    outside: remove.length || restore.length || !stays ? { ...outsideSteps(root, present), usedBy: workflowsOf(keep) } : null,
    running: { ...runningAfter(scheduled, [...remove, ...restore]), server: runsOnServer(root) },
  };
}

/** Workflows that stay and may still use the labels, secrets and environments. */
const workflowsOf = (keep) => keep.map((k) => k.path).filter(isWorkflow).sort();
/** Workflows that start by themselves: `scheduled` = deleted ones (they run until the deletion reaches the main branch), `staying` = the others (they run until a person deletes them). */
const runningAfter = (all, removed) => ({ scheduled: all.filter((path) => removed.includes(path)), staying: all.filter((path) => !removed.includes(path)) });

/** Deletes one file; true = it is not on the disk any more. Its folder is judged at the end (`removeEmptyFolders`). */
function deleteFile(root, path) {
  try { removeSafe(root, path, { keepFolder: true }); return true; } catch { /* the disk decides below */ }
  try { return stateOf(root, path) === 'missing'; } catch { return false; }
}

/** Folders above the paths, the deepest first. */
const foldersOf = (paths) => [...new Set(paths.flatMap((path) => path.split('/').slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join('/'))))].sort((a, b) => b.split('/').length - a.split('/').length);

/** Deletes the folders that are empty now; one with anything in it stays, and so does one of `before`: it was here and empty before us. */
function removeEmptyFolders(root, paths, before) {
  for (const folder of foldersOf(paths).filter((f) => !before.includes(f))) {
    try {
      assertNoSymlink(root, folder);
      const { abs } = targetOf(root, folder);
      if (!readdirSync(abs).length) rmdirSync(abs);
    } catch { /* gone already, or not readable: an empty folder is not worth a failed removal */ }
  }
}

/** T94k: the manifest stays as the list of what is left, but without the settings the project is not a taken-over one any more; the mark would refuse a new installation for ever. */
function forgetTakeover(root) {
  try {
    const m = loadManifest(root);
    if (m.takenOver && stateOf(root, CONFIG_FILE) === 'missing') writeSafe(root, MANIFEST_FILE, manifestText(m.ref, m.files, m.own, m.extras, false, m.emptyFolders), { overwrite: true });
  } catch { /* the list itself is what matters */ }
}

/**
 * Removes what `removalPlan` finds at this moment: every file is judged again right before it is deleted, the manifest goes last.
 * @returns the plan as it turned out; `failed` = files that could not be deleted (the manifest then stays)
 */
export function applyRemoval(root) {
  const plan = removalPlan(root);
  if (plan.state !== 'ready') return plan;
  const manifest = loadManifest(root);
  const removed = []; const failed = []; const keep = [...plan.keep];
  const originals = pendingOriginals(root);
  const restored = []; // first: what came back needs nothing of ours, what did not come back still may
  for (const path of plan.restore) {
    if (returnOf(root, path, manifest.files[path]) !== 'restore') { keep.push({ path, why: 'edited' }); continue; }
    try { restoreOriginal(root, path, originals[path]); restored.push(path); } catch { failed.push(path); }
  }
  const links = linksTo(root, plan.remove);
  const waiting = new Set(plan.remove);
  const stay = (path, entry) => { waiting.delete(path); entry(); links.reread(path); };
  // A file goes only when nothing left needs it, so the one that starts it goes first: when that one stays after all (edited meanwhile, not deletable), so does what it needs.
  while (waiting.size) {
    const needed = [...waiting].map((path) => ({ path, hold: links.holdOf(path, (from) => waiting.has(from) || removed.includes(from)) })).find((f) => f.hold);
    if (needed) { stay(needed.path, () => keep.push({ path: needed.path, ...needed.hold })); continue; }
    const path = links.next([...waiting], (from) => removed.includes(from));
    const why = verdictOf(root, path, manifest.files[path] ?? manifest.extras[path]);
    if (why === 'gone') { waiting.delete(path); continue; }
    if (why !== 'remove') { stay(path, () => keep.push({ path, why })); continue; }
    if (deleteFile(root, path)) { waiting.delete(path); removed.push(path); } else stay(path, () => failed.push(path));
  }
  removed.sort();
  const kept = Object.keys(originals).filter((path) => !restored.includes(path));
  if (kept.length) { if (!keep.some((k) => k.path === ORIGINALS_FILE)) keep.push({ path: ORIGINALS_FILE, why: 'originals' }); } else if (stateOf(root, ORIGINALS_FILE) === 'file') { if (!deleteFile(root, ORIGINALS_FILE)) failed.push(ORIGINALS_FILE); }
  let stays = plan.manifest ?? (failed.length || keep.length > plan.keep.length ? 'left' : null);
  if (!stays) { if (deleteFile(root, MANIFEST_FILE)) removed.push(MANIFEST_FILE); else { failed.push(MANIFEST_FILE); stays = 'left'; } }
  else forgetTakeover(root);
  removeEmptyFolders(root, removed, manifest.emptyFolders);
  const left = [...keep, ...failed.map((path) => ({ path }))];
  return {
    ...plan, remove: removed, restore: restored, keep, mentions: links.leftMentions(removed), manifest: stays, failed,
    outside: (removed.length || restored.length) && plan.outside ? { ...plan.outside, usedBy: workflowsOf(left) } : null,
    running: { ...plan.running, ...runningAfter([...plan.running.scheduled, ...plan.running.staying].sort(), [...removed, ...restored]) },
  };
}
