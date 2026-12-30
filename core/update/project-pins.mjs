// core/update/project-pins.mjs - T268 (#1611): the numbers of the Teamwain version in the workflows of a project that no template writes: the start workflow of the template repository,
// the project's own files, files a person changed. The one rule for both ways of the update: "Teamwain update" (`planSyncOps`) and `teamwain sync` (`pinMoves`).
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { assertNoSymlink, isLink, targetOf } from '#core/init/fs-safe.mjs';
import { installedVersion } from './installed.mjs';
import { isExact, isText, okPath } from './sync-limits.mjs';
import { parseTag, pinsOf, rewritePins } from './version.mjs';

const WORKFLOWS_DIR = '.github/workflows';

/** Does the update cross a major version? Then a file a person changed is left alone as a whole: its content may not fit the new version. */
export const crossesMajor = (current, tag) => parseTag(current)?.[0] !== parseTag(tag)?.[0];

/** The text with the older numbers moved to `tag` (`rewritePins`: a newer one, a floating tag and other actions stay; a SHA moves only with `shas`). `conflict` = a person changed this installed file. */
export const movePins = (text, { tag, current, conflict = false, ...shas }) => (conflict && crossesMajor(current, tag) ? text : rewritePins(text, tag, shas));

/** The workflows on the disk (regular files only, a link is never read or written through). `exact` = the text gives back the same bytes; a file in another encoding would be damaged by writing it. */
function workflowsOf(root) {
  let names;
  try { assertNoSymlink(root, WORKFLOWS_DIR); names = readdirSync(targetOf(root, WORKFLOWS_DIR).abs); } catch { return []; } // no workflows
  // a name with a backslash is refused as a path; one such file must not stop the whole update
  return names.filter((n) => /\.ya?ml$/.test(n) && !n.includes('\\')).sort().map((n) => `${WORKFLOWS_DIR}/${n}`)
    .filter((path) => !isLink(root, path) && lstatSync(targetOf(root, path).abs).isFile())
    .map((path) => {
      const { abs } = targetOf(root, path);
      const bytes = readFileSync(abs), text = bytes.toString('utf8');
      return { path, text, exact: isExact(bytes), mode: lstatSync(abs).mode & 0o777 };
    });
}

/**
 * What `sync` moves besides the templates. Read only; call it before anything is written.
 * A major version is judged by the numbers of the file itself: judged by the whole project, one older file would hold the others back until the next run.
 * @param {string} root
 * @param {{ tag: string, skip: Set<string>, keep: Set<string>, conflicts: Set<string> }} o `skip` = files this run writes or removes, `keep` = files of a switched-off part of a takeover (nothing of them is touched), `conflicts` = files a person changed
 * @returns {{ moves: { path: string, before: string, text: string, mode: number }[], stay: string[] }} `stay` = files whose older number is left as it is (a changed file across a major version, one of `keep`, not UTF-8, or one a pull request of "Teamwain update" cannot carry: its name or size)
 */
export function pinMoves(root, { tag, skip, keep, conflicts }) {
  const moves = []; const stay = [];
  for (const { path, text: before, exact, mode } of workflowsOf(root).filter((f) => !skip.has(f.path))) {
    const text = keep.has(path) ? before : movePins(before, { tag, current: installedVersion(pinsOf(before), null), conflict: conflicts.has(path) });
    if (text !== before && exact && okPath(path) && isText(text)) moves.push({ path, before, text, mode });
    else if (rewritePins(before, tag) !== before) stay.push(path);
  }
  return { moves, stay };
}
