// core/setup/move-answers.mjs - the advice for answers that are in the wrong place: git commands a person can copy one after the other (review of #1620; every one is tried with a real git, also in a copy of one branch).
// Nothing is lost on the way: what is not saved goes to the stash and stays there, commits stay on their branch.
import { fetchSpec, refOf } from './setup-git.mjs';

export const KEPT_PREFIX = 'teamwain/kept-';
const quoted = (files) => files.map((f) => (/\s/.test(f) ? `"${f}"` : f)).join(' ');

const told = (out, stashed) => ({ commands: out.map((c) => `\`git ${c}\``).join(', '), stashed });

/**
 * @param {object} g `setupGit`
 * @param {{ def: string, branch: string, isNew: boolean, changed: string[], saved?: { from: string, files: string[] } }} o the way to `branch` (`isNew` = made from the default branch);
 *   `changed` = files of the installation that are not in a commit, `saved` = those in commits of `from`
 * @returns {{ commands: string, stashed: boolean }}
 */
export function moveAnswers(g, { def, branch, isNew, changed, saved }) {
  const base = isNew ? def : branch, there = refOf(base), out = [], stashed = !g.isClean();
  const again = !g.hasSettings(there) && g.isAsWritten(changed.length || !saved ? null : saved.from); // the setup writes all of it once more
  const put = again ? [] : g.otherIn(null, changed, there);
  let from = saved?.from;
  if (g.current() === null && g.ahead('HEAD', refOf(def)) !== 0) { // commits on no branch would be hard to find later
    const kept = `${KEPT_PREFIX}${g.git('rev-parse', '--short', 'HEAD').stdout.trim()}`;
    out.push(`switch -c ${kept}`); if (from === 'HEAD') from = kept;
  }
  if (put.length) out.push(`add -- ${quoted(put)}`); // so that the stash holds new files and changed ones in one place
  if (stashed) out.push('stash -u');
  if (!isNew && !saved && !changed.length) { out.push(`switch ${branch}`); return told(out, stashed); } // everything is there already, it only was not sent
  out.push(`fetch origin ${fetchSpec(base)}`);
  if (isNew || !g.has(branch)) out.push(`switch -c ${branch} origin/${base} --no-track`);
  else { out.push(`switch ${branch}`); if (g.ahead(there, `refs/heads/${branch}`) !== 0) out.push(`pull --rebase origin ${branch}`); }
  if (saved?.files.length && !again) out.push(`checkout ${from} -- ${quoted(saved.files)}`);
  if (put.length) out.push(`checkout stash -- ${quoted(put)}`);
  return told(out, stashed);
}
