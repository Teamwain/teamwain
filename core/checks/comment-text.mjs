// T102 (#1136): the comment part of every line of a code file. Used by core/checks/doc-refs.mjs: a bare document name is a reference only where a person writes to a person.
// A line scanner, not a parser: strings closed on the same line are skipped, a marker must start the line or follow a space or punctuation (so `https://` and a glob in a string are not comments).
import { posix } from 'node:path';

/** Files that are text for people: the whole content may refer to a document by its name. */
const TEXT_EXT = new Set(['.md', '.mdx', '.mdc', '.markdown', '.txt', '.rst', '.adoc']);
export const isTextDocument = (f) => TEXT_EXT.has(posix.extname(f).toLowerCase());

/** Data without comments. */
const NO_COMMENT = new Set(['.json', '.csv', '.tsv', '.lock']);
const SLASH_ONLY = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.css', '.scss', '.go', '.rs', '.java', '.kt', '.swift', '.dart', '.rules', '.html', '.astro', '.vue', '.svelte']);
const HASH_ONLY = new Set(['.yml', '.yaml', '.sh', '.ps1', '.toml', '.py', '.rb']);

const quoted = '"(?:\\\\.|[^"\\\\])*"|\'(?:\\\\.|[^\'\\\\])*\'|`(?:\\\\.|[^`\\\\])*`';
const at = (marks) => `(?<![^\\s;,{}()])(?:${marks})`;
const slash = '\\/\\/|\\/\\*|<!--';
const hash = '#|<#';
const scanner = (marks) => new RegExp(`${quoted}|(${at(marks)})`, 'g');
const CLOSE = { '/*': '*/', '<!--': '-->', '<#': '#>' };

function marksOf(f) {
  const ext = posix.extname(f).toLowerCase();
  if (NO_COMMENT.has(ext)) return null;
  if (SLASH_ONLY.has(ext)) return slash;
  return HASH_ONLY.has(ext) ? hash : `${slash}|${hash}`;
}

/** Text of the comments of `lines` of the file `f`, line by line ('' = the line has none). */
export function commentLines(f, lines) {
  const marks = marksOf(f);
  if (!marks) return lines.map(() => '');
  const re = scanner(marks);
  let close = null; // the end marker of the block comment that is open
  return lines.map((line) => {
    const out = [];
    let pos = 0;
    while (pos < line.length) {
      if (close) {
        const end = line.indexOf(close, pos);
        out.push(line.slice(pos, end < 0 ? undefined : end));
        if (end < 0) break;
        pos = end + close.length;
        close = null;
        continue;
      }
      re.lastIndex = pos;
      const m = re.exec(line);
      if (!m) break;
      pos = re.lastIndex;
      if (!m[1]) continue; // a string
      close = CLOSE[m[1]] ?? null;
      if (!close) { out.push(line.slice(pos)); break; }
    }
    return out.join(' ');
  });
}
