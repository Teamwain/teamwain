// core/office/command.mjs - T103l (#1203): the deploy command of a connected app read the way the shell reads it. An administrator writes `--d1` and `--r2` into it by hand, so spaces and quotation marks are theirs.
// What cannot be read stops the whole run before anything is written: a lost `--d1` would put the app out over an empty database.
import { cardWords, readCard } from '../security/internal-guard.mjs';

/** Only such a branch gets into a line that a shell runs. */
export const BRANCH = /^[\w./-]{1,100}$/;
const OURS = /^V=\S+ && APP=\$PWD && /, GUARD = /(?:^|\/)internal-guard\.mjs$/, OUR_OWN = /--(?:d1|r2|branch)\b/;

/** The words of a line and the signs between commands (`{ end: true }`). Quotation marks, backslashes and notes as in `sh`. Throws when a quotation mark is not closed. */
export function wordsOf(line) {
  const out = []; let word = null, i = 0;
  const done = () => { if (word !== null) out.push(word); word = null; };
  while (i < line.length) {
    const c = line[i];
    if (c === "'" || c === '"') {
      const from = i; word ??= '';
      for (i += 1; line[i] !== c; i += 1) {
        if (i >= line.length) throw new Error(`the quotation mark at ${from + 1} is not closed`);
        if (c === '"' && line[i] === '\\' && '"\\$`'.includes(line[i + 1] ?? ' ')) i += 1;
        word += line[i];
      }
    } else if (c === '\\') { i += 1; if (line[i] !== '\n') word = (word ?? '') + (line[i] ?? ''); } else if (/[ \t]/.test(c)) done();
    else if (/[;&|<>()\n]/.test(c)) { done(); out.push({ end: true }); } else if (c === '#' && word === null) { while (i + 1 < line.length && line[i + 1] !== '\n') i += 1; } else word = (word ?? '') + c;
    i += 1;
  }
  done();
  return out;
}

/** What the command and the card beside it (T112) say about the data and the branch of the app; `null` = it is not the command of Teamwain. Throws with the reason when it is ours and the guard would not take it. An app from the older guide has these only there; when somebody emptied the command, the card still knows them. @returns {null | { name: string, d1: string[], r2: string[], branch: string, watch: string }} */
export function saidBy(line, card = '') {
  if (!line && !card) return { name: '', d1: [], r2: [], branch: '', watch: '' };
  if (line && !OURS.test(line)) return null;
  const words = line ? wordsOf(line) : ['internal-guard.mjs', '--app', '.', '--out', 'ready'], at = words.findIndex((w) => typeof w === 'string' && GUARD.test(w));
  if (at < 0) return null;
  const end = words.findIndex((w, i) => i > at && w.end), rest = end < 0 ? [] : words.slice(end);
  if (rest.some((w) => typeof w === 'string' && OUR_OWN.test(w))) throw new Error('--d1, --r2 or --branch stands behind the end of the check'); // e.g. written at the very end of the line, where the app never gets it
  const { name, d1, r2, branch, watch = '' } = readCard([...words.slice(at + 1, end < 0 ? undefined : end), ...cardWords(card)]);
  if (!BRANCH.test(branch)) throw new Error(`--branch ${JSON.stringify(branch)} is not valid`);
  return { name, d1, r2, branch: branch === 'main' ? '' : branch, watch };
}
