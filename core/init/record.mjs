// core/init/record.mjs — T94h1 (#921): files Teamwain writes AFTER the installation (the rights of a team, the guide, the Routines package) get into the manifest, so `takeover remove` knows them.
// Both functions may throw (a manifest that cannot be read or written); the caller reports it and goes on: the file is then only kept by the removal.
import { isDeepStrictEqual } from 'node:util';
import { stateOf, writeSafe } from './fs-safe.mjs';
import { MANIFEST_FILE, entryOf, laterEntry, manifestText, matchesRecorded, wroteIt } from './manifest.mjs';
import { loadManifest } from './project.mjs';

const save = (root, m) => { writeSafe(root, MANIFEST_FILE, manifestText(m.ref, m.files, m.own, m.extras, m.takenOver, m.emptyFolders), { overwrite: true }); return true; };

/** Our own change of a tracked file (`laterEntry`). @returns {boolean} was the manifest written? */
export function recordLater(root, rel, before, after) {
  const m = loadManifest(root);
  const entry = laterEntry(m.files[rel], before, after);
  if (!entry) return false;
  m.files[rel] = entry;
  return save(root, m);
}

/**
 * A whole file of ours that `sync` does not manage (`extras`). `before` = its text before we wrote it, null = it was missing. A file that was here without our mark, or that a person edited,
 * gets no new record. Without a manifest nothing is recorded. @returns {boolean} was the manifest written?
 */
export function recordExtra(root, rel, before, after) {
  if (stateOf(root, MANIFEST_FILE) === 'missing') return false;
  const m = loadManifest(root);
  const old = m.extras[rel];
  if (before !== null && !(wroteIt(old) && matchesRecorded(old, before))) return false;
  const entry = entryOf(after, true);
  if (isDeepStrictEqual(old, entry)) return false;
  m.extras[rel] = entry;
  return save(root, m);
}
