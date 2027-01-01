// Ported from <upstream> scripts/docs-checks/slop-guard.js @ 97257f91e778c43557bf2cde9b6f7fa80e1039a5 (UPSTREAM.md) - T21a (#409).
// A document may exist only with a reader; progress belongs in the PR description, not in the repository. The gate over the diff against the default branch:
//   (c) a new / renamed documentation file under `slop.forbiddenPaths` = error (not switched off by `slop-ok:`);
//   (e) ratchet: lines of documentation in the whole tree (`slop.docGlobs`, minus `budgets.docLinesTotal.exclude`) <= `budgets.docLinesTotal.max` (not switched off by `slop-ok:`);
//   (b) ratio: added documentation lines + added comment lines in code > `slop.maxDocRatio` x changed code lines (from `slop.minDocLines`) = error;
//       only a line `slop-ok: <reason>` in the PR description (SLOP_PR_BODY) or in a commit message of the branch allows the ratio.
// Generalisation: upstream had the config in deploy/slop.json, here it is `slop` of teamwain.config.json (schema + defaults) or a standalone file (`--config`).
// T21a2 (#421) adds the rest of the upstream rules:
//   (a) a new documentation file without a reader in the graph (core/checks/slop-graph.mjs, roots = `slop.readerKinds`) = error; not switched off by `slop-ok:`, only by `slop.allowNoReader`;
//   (d) every `slop.allowNoReader` exception has an expiry date in `slop.allowNoReaderExpiry` (today .. today + 90 days, UTC) and there are at most `slop.allowNoReaderMax` of them.
// T102 (#1136): (f) a document the change deletes or renames must leave no reference behind (core/checks/doc-refs.mjs; not switched off by `slop-ok:`);
//   (g) `slop.archiveDir` (no default = no archive): documents in it are outside the ratio and the ratchet and need no reader; one that arrives must say at the top that it is not the current state; an existing document may move there also under a forbidden name.
// The text of the PR is untrusted: it is only compared with a regexp and it allows the ratio, nothing else. Pure functions + `runSlopGuard` (reads git and files, writes nothing).
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { MAP_PATH } from '#core/repomap/build.mjs';
import { LANGUAGES, t } from '#core/i18n/index.mjs';
import { danglingRefs, goneFiles } from './doc-refs.mjs';
import { buildGraph, matcher, readTreeFile } from './slop-graph.mjs';
export { matcher };

/** Extensions that count as code for the ratio (one source). */
export const CODE_EXT = Object.freeze(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.astro', '.json', '.yml', '.yaml', '.sh', '.ps1', '.rules', '.html', '.css', '.toml', '.py', '.go', '.rs', '.java', '.kt', '.swift', '.dart']);
/** Defaults of `slop` (the schema default of teamwain.config.json repeats them; one test keeps both in step). */
export const SLOP_DEFAULTS = Object.freeze({
  forbiddenPaths: Object.freeze(['docs/_runlog/**', 'docs/audit*/**', '**/*-report.md', '**/zapisnik*']),
  docGlobs: Object.freeze(['**/*.md']),
  // #454: the generated repo map (`.teamwain/map.md`, #450) is not documentation: it is not counted in the ratio nor in the ratchet, and it is not a new document (no reader needed). A project may name its own list.
  docExclude: Object.freeze(['.teamwain/**']),
  maxDocRatio: 1,
  minDocLines: 150,
  // Roots of the reader graph (T21a2); a project keeps a kind it does not name. Only a file that matches a kind (and `ext` when given) reads.
  readerKinds: Object.freeze({
    code: Object.freeze({ globs: Object.freeze(['**']), ext: Object.freeze(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.astro', '.json', '.yml', '.yaml', '.sh', '.ps1', '.html', '.css', '.toml']) }),
    workflow: Object.freeze({ globs: Object.freeze(['.github/**']) }),
    agents: Object.freeze({ globs: Object.freeze(['CLAUDE.md', '**/CLAUDE.md', 'AGENTS.md', '.claude/**']) }),
    templates: Object.freeze({ globs: Object.freeze(['templates/**']) }),
    human: Object.freeze({ globs: Object.freeze(['README.md']) }),
  }),
  ignoreReaders: Object.freeze([]),
  allowNoReader: Object.freeze([]),
  allowNoReaderExpiry: Object.freeze({}),
});
/** Documentation files of a config: inside `docGlobs` and not inside `docExclude` (#454). One predicate for the ratio, the ratchet and the new documents. */
export function docMatcher(cfg) {
  const inDocs = matcher(cfg.docGlobs);
  const excluded = matcher(cfg.docExclude);
  return (f) => inDocs(f) && !excluded(f);
}

/** T102: is the file in the archive of the config? Without `slop.archiveDir` nothing is. */
export const archiveMatcher = (cfg) => (f) => Boolean(cfg.archiveDir) && f.startsWith(`${cfg.archiveDir}/`);
/** The note of an archived document must be within its first non-empty lines (a title and front matter may come before it). */
const ARCHIVE_NOTE_LINES = 8;
/** The sentence (in any language of the gate) that says an archived document is not the current state. */
export function hasArchiveNote(text) {
  const top = String(text ?? '').split('\n').filter((l) => l.trim()).slice(0, ARCHIVE_NOTE_LINES).join('\n');
  return LANGUAGES.some((l) => top.includes(t('gate.slop.archiveSentence', {}, l)));
}
/** New paths of documents that only moved: a rename git sees, or a deleted document of the same file name (a short one with the note added is under the similarity of git). */
export function movedDocs(gone, newFiles) {
  const to = new Set(gone.map((g) => g.to));
  const deleted = new Set(gone.filter((g) => !g.to).map((g) => posix.basename(g.from)));
  return new Set(newFiles.filter((f) => to.has(f) || deleted.has(posix.basename(f))));
}
/** The folder the message suggests to a project that has a ceiling but no archive yet (the setting itself has no default). */
export const DEFAULT_ARCHIVE_DIR = 'docs/archiv';
/** At most this many places of one deleted document are printed. */
const MAX_PLACES = 20;

/** An exception of `allowNoReader` may live at most this many days (the upstream constant). */
export const ALLOW_NO_READER_MAX_DAYS = 90;
const DAY_MS = 86400000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const SLOP_OK_RE = /^[ \t>*-]*slop-ok:[ \t]*(\S.{4,})$/im;
const COMMENT_RE = /^\s*(\/\/|\/\*|\*|#(?!!)|<!--|\{\/\*)/;
const LOCK_RE = /(^|\/)(package-lock|pnpm-lock|yarn)\.(json|yaml|lock)$/;
const GEN_START_RE = /GENERATED\S*\s.*START|GENERATED:\S+ START/;
const GEN_END_RE = /GENERATED\S*\s+END|GENERATED:\S+ END/;
/** Candidates of the default branch for the base of the diff, in order. */
export const BASE_CANDIDATES = Object.freeze(['origin/main', 'origin/master', 'main', 'master']);

/** `slop` config with the defaults filled in (a standalone file may give only a part). */
export function withDefaults(slop = {}) {
  const own = Object.fromEntries(Object.entries(slop ?? {}).filter(([, v]) => v !== undefined));
  return { ...SLOP_DEFAULTS, ...own, readerKinds: { ...SLOP_DEFAULTS.readerKinds, ...own.readerKinds } };
}

/** Lines of `git diff -U0` -> Map(file -> { added: [text], removed: [text] }). A deleted file keeps its old path. */
export function parseDiff(diffText) {
  const out = new Map();
  let cur = null;
  let old = null;
  for (const line of String(diffText).split('\n')) {
    if (line.startsWith('--- ')) { old = line.slice(4).trim().replace(/^a\//, ''); continue; }
    if (line.startsWith('+++ ')) {
      const p = line.slice(4).trim();
      cur = p === '/dev/null' ? (old === '/dev/null' ? null : old) : p.replace(/^b\//, '');
      if (cur && !out.has(cur)) out.set(cur, { added: [], removed: [] });
      continue;
    }
    if (!cur || line.startsWith('diff ') || line.startsWith('@@')) continue;
    if (line.startsWith('+')) out.get(cur).added.push(line.slice(1));
    else if (line.startsWith('-')) out.get(cur).removed.push(line.slice(1));
  }
  return out;
}

/** Counts for the ratio: doc = added lines of documentation files + added comment lines in code; code = added and removed non-empty code lines without comments. */
export function measure(perFile, { isDoc, codeExt = CODE_EXT, skip = () => false }) {
  const ext = new Set(codeExt);
  let doc = 0;
  let code = 0;
  for (const [f, { added, removed }] of perFile) {
    if (skip(f)) continue;
    if (isDoc(f)) { doc += added.filter((l) => l.trim()).length; continue; }
    if (!ext.has(posix.extname(f)) || LOCK_RE.test(f)) continue;
    for (const l of added) { if (!l.trim()) continue; if (COMMENT_RE.test(l)) doc++; else code++; }
    for (const l of removed) if (l.trim() && !COMMENT_RE.test(l)) code++;
  }
  return { doc, code };
}

/** A line `slop-ok: <reason>` (at least 5 characters) in any of the texts -> the reason, else null. */
export function slopOkReason(texts) {
  for (const t of texts) { const m = SLOP_OK_RE.exec(String(t ?? '')); if (m) return m[1].trim(); }
  return null;
}

/** New files from `git diff --name-status -M`: added (A) and renamed / moved (R) under the NEW path - a move is not an old file. Keeps only documentation files. */
export function newDocFiles(nameStatus, isDoc) {
  return String(nameStatus).split('\n').map((l) => l.split('\t')).filter((c) => /^[AR]/.test(c[0] ?? '')).map((c) => c[c.length - 1]).filter((f) => f && isDoc(f));
}

/** Lines outside generated blocks (`GENERATED... START` ... `END`): growth of a generated block must not trip the ratchet. */
export function countOutsideGenerated(text) {
  let n = 0;
  let inGen = false;
  const lines = text.split('\n');
  lines.pop(); // like wc -l
  for (const l of lines) {
    if (!inGen && GEN_START_RE.test(l)) { inGen = true; continue; }
    if (inGen) { if (GEN_END_RE.test(l)) inGen = false; continue; }
    n++;
  }
  return n;
}

/** (e) Sum of lines of the documentation files in `files` (tracked files of the tree), minus `exclude`. `read` returns the text or throws (a missing file counts 0). */
export function countDocLines(files, read, { isDoc, exclude = [] }) {
  const skip = matcher(exclude);
  let total = 0;
  for (const f of files) {
    if (!isDoc(f) || skip(f)) continue;
    let text;
    try { text = read(f); } catch { continue; }
    if (text) total += countOutsideGenerated(text);
  }
  return total;
}

/** (d) Exceptions of `allowNoReader`: an expiry date today .. today + 90 days (UTC) and at most `allowNoReaderMax` of them. Problems `{ code, vars }`. */
export function expiryProblems(config, now = new Date()) {
  const problems = [];
  const list = config.allowNoReader ?? [];
  const expiry = config.allowNoReaderExpiry ?? {};
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  for (const entry of list) {
    const date = expiry[entry];
    // Round trip: V8 parses 2026-02-30 as 2 March, an impossible date must count as missing.
    const at = typeof date === 'string' && DATE_RE.test(date) && new Date(`${date}T00:00:00Z`).toISOString().startsWith(date) ? Date.parse(`${date}T00:00:00Z`) : NaN;
    if (Number.isNaN(at)) problems.push({ code: 'expiryMissing', vars: { entry } });
    else if (at < today) problems.push({ code: 'expiryPast', vars: { entry, date } });
    else if (at > today + ALLOW_NO_READER_MAX_DAYS * DAY_MS) problems.push({ code: 'expiryFar', vars: { entry, date, days: ALLOW_NO_READER_MAX_DAYS } });
  }
  if (typeof config.allowNoReaderMax === 'number' && list.length > config.allowNoReaderMax) problems.push({ code: 'allowMax', vars: { count: list.length, max: config.allowNoReaderMax } });
  return problems;
}

/**
 * Pure verdict. Problems are `{ code, vars }` (the CLI renders them from the catalog `gate.slop.<code>`).
 * `noReader` = Set of new files the graph found without a reader (only meaningful for `newFiles`); `now` is the clock of the expiry check.
 * `dangling` = result of `danglingRefs`; `noNote` = Set of new archived files without the archive note.
 * `moved` = result of `movedDocs`: such a document may enter the archive under a forbidden name.
 * @param {{ config: object, newFiles: string[], perFile: Map, docLines?: number|null, okTexts?: string[], noReader?: Set<string>, dangling?: { file: string, places: string[] }[], noNote?: Set<string>, moved?: Set<string>, now?: Date }} o
 */
export function evaluate({ config, newFiles, perFile, docLines = null, okTexts = [], noReader = new Set(), dangling = [], noNote = new Set(), moved = new Set(), now = new Date() }) {
  const cfg = withDefaults(config);
  const isDoc = docMatcher(cfg);
  const inArchive = archiveMatcher(cfg);
  const forbidden = matcher(cfg.forbiddenPaths);
  const cap = cfg.budgets?.docLinesTotal;
  const problems = [];
  for (const f of newFiles) if (forbidden(f) && !(inArchive(f) && moved.has(f))) problems.push({ code: 'forbiddenPath', vars: { file: f } });
  problems.push(...expiryProblems(cfg, now));
  const allowed = matcher(cfg.allowNoReader);
  for (const f of newFiles) if (noReader.has(f) && !allowed(f) && !inArchive(f)) problems.push({ code: 'noReader', vars: { file: f } });
  for (const { file, places } of dangling) problems.push({ code: 'dangling', vars: { file, count: places.length, places: `${places.slice(0, MAX_PLACES).join(', ')}${places.length > MAX_PLACES ? ', …' : ''}` } });
  for (const f of newFiles) if (inArchive(f) && noNote.has(f)) problems.push({ code: 'archiveNote', vars: { file: f } });
  const max = typeof cap?.max === 'number' ? cap.max : null;
  if (max !== null && typeof docLines === 'number' && docLines > max) problems.push({ code: 'ratchet', vars: { lines: docLines, max, archive: cfg.archiveDir ?? DEFAULT_ARCHIVE_DIR } });
  const data = matcher(cap?.exclude);
  const m = measure(perFile, { isDoc, skip: (f) => data(f) || (isDoc(f) && inArchive(f)) });
  const over = m.doc >= cfg.minDocLines && m.doc > cfg.maxDocRatio * m.code;
  const slopOk = over ? slopOkReason(okTexts) : null;
  if (over && !slopOk) problems.push({ code: 'ratio', vars: { doc: m.doc, code: m.code, ratio: cfg.maxDocRatio, min: cfg.minDocLines } });
  return { problems, info: { ...m, over, slopOk, docLines, docLinesMax: max, newFiles: newFiles.length } };
}

const git = (root, args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });

/** Merge-base of HEAD with the first existing candidate (`--base` or the default branch); '' when there is none (then nothing is measured, the ratchet still is). */
export function resolveBase(root, ref) {
  for (const c of ref ? [ref] : BASE_CANDIDATES) {
    try { const b = git(root, ['merge-base', c, 'HEAD']).trim(); if (b) return b; } catch { /* next candidate */ }
  }
  return '';
}

/** Reads a tracked file of the tree; a symlink or a path leaving the root is not read (counts 0). */
function readTracked(root, f) {
  const p = join(root, f);
  if (lstatSync(p).isSymbolicLink()) return '';
  return readFileSync(p, 'utf8');
}

/** IO part: git diff against the base + the tree. Never writes. `prBody` = description of the PR (untrusted text, only searched for `slop-ok:`); the CLI takes it from the environment. @param {{ root: string, config: object, base?: string, prBody?: string, now?: Date }} o */
export function runSlopGuard({ root, config, base, prBody = '', now = new Date() }) {
  const cfg = withDefaults(config);
  const isDoc = docMatcher(cfg);
  const mergeBase = resolveBase(root, base);
  const perFile = mergeBase ? parseDiff(git(root, ['diff', '-U0', '--no-color', '--no-ext-diff', '-M', mergeBase])) : new Map();
  const newFiles = mergeBase ? newDocFiles(git(root, ['diff', '--name-status', '--diff-filter=AR', '-M', mergeBase]), isDoc) : [];
  const cap = cfg.budgets?.docLinesTotal;
  const tracked = git(root, ['ls-files']).split('\n').filter(Boolean);
  const trackedSet = new Set(tracked);
  const inArchive = archiveMatcher(cfg);
  const docLines = cap ? countDocLines(tracked, (f) => readTracked(root, f), { isDoc: (f) => isDoc(f) && !inArchive(f), exclude: cap.exclude }) : null;
  const gone = mergeBase ? goneFiles(git(root, ['diff', '--name-status', '--diff-filter=DR', '-M', '-z', mergeBase])).filter((g) => isDoc(g.from)) : [];
  const noReads = matcher(cfg.ignoreReaders);
  const dangling = gone.length ? danglingRefs({ gone, files: git(root, ['ls-files', '-z']).split('\0').filter(Boolean), read: (f) => readTreeFile(root, f), ignored: (f) => f === MAP_PATH || noReads(f) }) : [];
  const noNote = new Set(newFiles.filter((f) => inArchive(f) && !hasArchiveNote(readTreeFile(root, f))));
  // The graph is built only when a new document appears (it reads every tracked text file).
  const noReader = new Set(newFiles.length ? buildGraph({ files: tracked, read: (f) => readTreeFile(root, f), readerKinds: cfg.readerKinds, ignoreReaders: cfg.ignoreReaders, candidates: newFiles.filter((f) => trackedSet.has(f)) }).noReader.map((i) => i.file) : []);
  const okTexts = [prBody, mergeBase ? git(root, ['log', '--format=%B', `${mergeBase}..HEAD`]) : ''];
  return { ...evaluate({ config: cfg, newFiles, perFile, docLines, okTexts, noReader, dangling, noNote, moved: movedDocs(gone, newFiles), now }), base: mergeBase };
}
