// T102 (#1136): a document deleted or renamed by the change must not leave a reference behind. Used by core/checks/slop-guard.mjs.
// Only the documents of THIS diff are judged: a reference to a document deleted earlier never stops a project.
// What counts as a reference (on purpose narrow, because `slop-ok:` cannot switch the rule off):
//   - the path from the root of the repository, or the path relative to the file that refers;
//   - the bare file name, when no remaining file has it and it is not a generic one (README.md ...);
//   - the name without the extension, only for a "record name" (`T2c3a-okno`, `2026-12-11-own-product`): a plain word would match unrelated text.
// The two names without a path count only in a text document or in a comment: in code and data they are the name of a script or of another file.
// A path that leads to an existing file from the place that refers (or from a folder above it: a package with its own `docs/`) is not a reference to the deleted one.
// Changelogs and release notes are history: they may name what is gone (they still count as readers of new documents, core/checks/slop-graph.mjs).
// Not recognised: a full URL to a file on GitHub (it may be another repository) and a site route without an extension.
// Pure functions; the caller passes `read`.
import { posix } from 'node:path';
import { commentLines, isTextDocument } from './comment-text.mjs';

const GENERIC = /^(readme|_?index|changelog|license|contributing|security|support|claude|agents|gemini|skill|review|code_of_conduct|pull_request_template)\.\w+$/i;
const MIN_RECORD_NAME = 10;
const isRecordName = (stem) => stem.length >= MIN_RECORD_NAME && /\d/.test(stem) && /[-_]/.test(stem) && /\p{L}{3}/u.test(stem);
const stemOf = (f) => posix.basename(f, posix.extname(f));
const esc = (s) => s.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&');
/** The text as written and as Markdown links write it (only the spaces, or everything, percent-encoded). */
const spellings = (s) => [...new Set([s, s.replaceAll(' ', '%20'), encodeURI(s)])];
const forms = (s) => spellings(s).map(esc).join('|');
/** Start of a reference: none of `chars` before it, except the `_` of Markdown emphasis closed after the same word (`_docs/x.md_`, but not the file `_x.md`). */
const start = (chars) => `(?:(?<![${chars}])|(?<=(?<![${chars}])_{1,3})(?=\\S*[^\\s_]_{1,3}(?![\\p{L}\\p{N}])))`;
const before = start('\\p{L}\\p{N}_.\\-/');
/** End of a reference; closing emphasis (`**docs/x.md**`) may follow. */
const after = '(?![\\p{L}\\p{N}\\-/]|\\.[\\p{L}\\p{N}]|[*_]+(?:[\\p{L}\\p{N}\\-/]|\\.[\\p{L}\\p{N}]))';

/** Changelogs and release notes, also a folder of them and a document named by a version (`docs/vydani/v0.5.0.md`). */
const HISTORY = [/(^|\/)(changelogs?|release[-_ ]?notes?)([-_./ ]|$)/i, /(^|\/)v?\d+\.\d+(\.\d+)?([-+][^/]*)?\.\w+$/i];
export const isHistory = (f) => (isTextDocument(f) || !posix.extname(f)) && HISTORY.some((re) => re.test(f));

/** Does `path`, read from `dir` or from a folder above it (not the root), lead to a file of the tree? */
function resolvesNearby(path, dir, left) {
  for (let d = dir; d !== '.'; d = posix.dirname(d)) if (left.has(posix.join(d, path))) return true;
  return false;
}

/** `git diff --name-status -z -M` -> [{ from, to }] of the deleted (`to` = null) and renamed files. */
export function goneFiles(nameStatusZ) {
  const cells = String(nameStatusZ).split('\0');
  const out = [];
  for (let i = 0; i < cells.length && cells[i]; ) {
    const kind = cells[i][0];
    const two = kind === 'R' || kind === 'C';
    if (kind === 'D') out.push({ from: cells[i + 1], to: null });
    if (kind === 'R') out.push({ from: cells[i + 1], to: cells[i + 2] });
    i += two ? 3 : 2;
  }
  return out;
}

/** RegExps of the references to `doc` as written in a file of the directory `dir`: `path` holds in the whole line, `name` (or null) only in text for people. */
function referenceRe(doc, dir, left, { bareName, recordName }) {
  const rel = posix.relative(dir, doc);
  const path = [];
  // `/docs/x.md` is always from the root; without the slash a nearer file of the same path wins.
  if (doc.includes('/')) path.push(`${before}${resolvesNearby(doc, dir, left) ? '\\/' : '(?:\\.?\\/)?'}(?:${forms(doc)})`);
  // The same the other way round: a relative path that is also the path of an existing file from the root counts only as `./x` or as a link.
  if (rel.includes('/') && !left.has(rel)) path.push(`${before}(?:\\.\\/)?(?:${forms(rel)})`);
  else path.push(`${before}\\.\\/(?:${forms(rel)})`, `\\]\\((?:${forms(rel)})`);
  const name = [];
  if (bareName) name.push(`${before}(?:${forms(posix.basename(doc))})`);
  if (recordName) name.push(`${start('\\p{L}\\p{N}_.\\-')}(?:${forms(stemOf(doc))})`);
  const re = (alt) => (alt.length ? new RegExp(`(?:${alt.join('|')})${after}`, 'u') : null);
  return { path: re(path), name: re(name) };
}

/**
 * References that stay in the tree to the documents the change removed.
 * @param {{ gone: { from: string, to: string|null }[], files: string[], read: (f: string) => string|null, ignored?: (f: string) => boolean }} o
 *   `files` = files of the new tree, `ignored` = files that read nothing (`slop.ignoreReaders`, the generated repo map)
 * @returns {{ file: string, places: string[] }[]} `places` = `path:line`; only the documents with at least one
 */
export function danglingRefs({ gone, files, read, ignored = () => false }) {
  const left = new Set(files);
  for (const g of gone) left.delete(g.from);
  const names = new Set([...left].map((f) => posix.basename(f)));
  const stems = new Set([...left].map(stemOf));
  const docs = gone.map((g) => {
    const name = posix.basename(g.from);
    const stem = stemOf(g.from);
    return { ...g, name, stem, bareName: !names.has(name) && !GENERIC.test(name), recordName: !stems.has(stem) && isRecordName(stem), byDir: new Map(), places: [] };
  });
  if (!docs.length) return [];
  for (const f of left) {
    if (ignored(f) || isHistory(f)) continue;
    const text = read(f);
    if (!text) continue;
    let lines = null;
    let prose = null; // the part of each line written for people
    for (const d of docs) {
      if (f === d.to || !(spellings(d.name).some((s) => text.includes(s)) || (d.recordName && text.includes(d.stem)))) continue;
      const dir = posix.dirname(f);
      if (!d.byDir.has(dir)) d.byDir.set(dir, referenceRe(d.from, dir, left, d));
      const { path, name } = d.byDir.get(dir);
      lines ??= text.split('\n');
      if (name) prose ??= isTextDocument(f) ? lines : commentLines(f, lines);
      lines.forEach((l, i) => { if (path.test(l) || name?.test(prose[i])) d.places.push(`${f}:${i + 1}`); });
    }
  }
  return docs.filter((d) => d.places.length).map((d) => ({ file: d.from, places: d.places }));
}
