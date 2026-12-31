// core/setup/as-planned.mjs - T285 (#1650): writes a plan only while every file is still what it was when the plan was made. Used by `setup` (adopt.mjs) and `blocks add | remove` (core/blocks/added.mjs).
// All files are looked at before the first write and each one again right before its turn. When one differs, or a write fails, what was written so far is put back: there is no half of a plan on the disk.
import { lstatSync } from 'node:fs';
import { readText, removeSafe, stateOf, targetOf, writeSafe } from '#core/init/fs-safe.mjs';

const WORDS = {
  cs: 'Od chvíle, kdy vznikl plán, někdo změnil: {paths}. Nic jsme nezapsali. Podívejte se, jestli tu změnu chcete, a pusťte stejný příkaz znovu: připraví nový plán podle toho, co je v souborech teď.',
  en: 'Changed by somebody since the plan was made: {paths}. Nothing was written. Look whether you want that change and run the same command again: it makes a new plan from what is in the files now.',
  de: 'Seit der Plan erstellt wurde, hat jemand geändert: {paths}. Es wurde nichts geschrieben. Prüfen Sie, ob Sie diese Änderung wollen, und starten Sie denselben Befehl noch einmal: Er erstellt einen neuen Plan nach dem jetzigen Stand der Dateien.',
};
export const changedText = (paths, lang) => (WORDS[lang] ?? WORDS.en).replace('{paths}', () => paths.join(', '));
const LEFT = {
  cs: { left: 'Zápis se nepovedl ({why}). Tyto soubory jsme nevrátili do původního stavu, podívejte se na ně: {paths}', changed: 'někdo mezitím změnil {paths}' },
  en: { left: 'The write failed ({why}). These files could not be put back, look at them: {paths}', changed: 'somebody changed {paths} meanwhile' },
  de: { left: 'Das Schreiben ist fehlgeschlagen ({why}). Diese Dateien konnten nicht zurückgesetzt werden, sehen Sie sie sich an: {paths}', changed: 'jemand hat inzwischen {paths} geändert' },
};
const firstLine = (e) => String(e?.message ?? e).split('\n')[0];

/** Files that are not what the plan saw. `paths` = which ones. */
export class ChangedSincePlan extends Error { constructor(paths) { super(changedText(paths, 'en')); this.name = 'ChangedSincePlan'; this.paths = paths; } }

/** The write failed and not everything is back as it was; `cause` = why it failed. */
export class NotPutBack extends Error { constructor(paths, cause) { super('', { cause }); this.name = 'NotPutBack'; this.paths = paths; this.message = writeFault(this, 'en'); } }
/** What a person reads about a write that did not work. */
export function writeFault(e, lang) {
  if (e instanceof ChangedSincePlan) return changedText(e.paths, lang);
  if (!(e instanceof NotPutBack)) return firstLine(e);
  const words = LEFT[lang] ?? LEFT.en, why = e.cause instanceof ChangedSincePlan ? words.changed.replace('{paths}', () => e.cause.paths.join(', ')) : firstLine(e.cause);
  return words.left.replace(/\{(why|paths)\}/g, (_, k) => (k === 'why' ? why : e.paths.join(', ')));
}

/** What stands in a file now, `null` = it is not there. The plan keeps this and compares it later. */
export const diskText = (root, path) => (stateOf(root, path) === 'file' ? readText(root, path) : null);

function put(root, { path, text, mode }, there) {
  if (text === null) removeSafe(root, path); else writeSafe(root, path, text, { mode, overwrite: there });
}

/** Puts back what this run wrote, the last one first. A file somebody changed meanwhile again is theirs; one that cannot be put back is returned, it must not hide the first fault. */
function undo(root, done) {
  const left = [];
  for (const { path, was, text, oldMode } of done.reverse()) {
    try { if (diskText(root, path) === text) put(root, { path, text: was, mode: oldMode }, text !== null); else left.push(path); } catch { left.push(path); }
  }
  return left;
}

/**
 * @param {string} root
 * @param {{ path: string, was: string|null, text: string|null, mode?: number }[]} changes in the order of writing; `was` = the file when the plan was made, `text` = the new content; `null` = no such file
 * @returns {string[]} the paths written or deleted
 */
export function writeAsPlanned(root, changes) {
  const changed = changes.filter((c) => diskText(root, c.path) !== c.was).map((c) => c.path);
  if (changed.length) throw new ChangedSincePlan(changed);
  const done = [];
  try {
    for (const c of changes.filter((x) => x.text !== x.was)) {
      if (diskText(root, c.path) !== c.was) throw new ChangedSincePlan([c.path]);
      const oldMode = c.was === null ? undefined : lstatSync(targetOf(root, c.path).abs).mode & 0o777;
      try { put(root, c, c.was !== null); } catch (e) { throw e.code === 'EEXIST' && c.was === null ? new ChangedSincePlan([c.path]) : e; } // somebody made it between the look and the write
      done.push({ ...c, oldMode });
    }
  } catch (e) {
    const left = undo(root, done);
    if (left.length) throw new NotPutBack(left, e);
    throw e;
  }
  return done.map((c) => c.path);
}
