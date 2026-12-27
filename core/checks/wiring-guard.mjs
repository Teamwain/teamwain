// T36 (#491): the wiring guard. What the factory creates must be wired: a NEW file in the code areas needs a caller, or an honest mark that names an open issue.
// Deterministic, 0 tokens, reads git and files, writes nothing. The only allowed mark: `<TAG>(#N): <reason>` in a line comment (`//`, `#`, `*`) or `<!-- <TAG>(#N) -->` in md / yml
// (TAG = `NOT` + `-WIRED`, assembled below so this source holds no mark). `#N` must be an open issue with a `prompt:*` label; the gate checks the form (it has no network),
// the daily watch (wiring-watch.mjs) checks the issue. Free text saying the wiring is missing (patterns in the config) without a number is a finding.
// POUCENI(#491): exceptions live in the config (teamwain.wiring.json), never in this code, and every exception carries a reason.
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { matcher, parseDiff, resolveBase } from './slop-guard.mjs';

export const MARK_TAG = `NOT${'-'}WIRED`;
const MARK_LINE = new RegExp('^\\s*(?://|#|\\*)\\s*' + MARK_TAG + '\\(#(\\d+)\\):\\s+(\\S.*)$');
const MARK_HTML = new RegExp('<!--\\s*' + MARK_TAG + '\\(#(\\d+)\\)(?::\\s*(\\S.*?))?\\s*-->');
const MARK_ANY = new RegExp(MARK_TAG);
const IMPORT_RE = /(?:\bfrom|\bimport|\brequire)\s*\(?\s*(['"`])([^'"`\n]+)\1/g;

/** Defaults of the config; a project file (`--config`) overrides single keys. */
export const WIRING_DEFAULTS = Object.freeze({
  newFileGlobs: Object.freeze(['core/**', 'adapters/**', 'templates/workflows/**', 'bin/commands/**']),
  extensions: Object.freeze(['.mjs', '.js', '.cjs', '.yml', '.yaml']),
  skipGlobs: Object.freeze(['**/__tests__/**', '**/fixtures/**']),
  callerSkipGlobs: Object.freeze(['**/__tests__/**', 'docs/**', 'CLAUDE.md', 'README*.md', '**/README*.md', 'CONTRIBUTING.md', 'INSTALL.md', 'SECURITY.md', 'UPSTREAM.md']),
  scanGlobs: Object.freeze(['core/**', 'adapters/**', 'bin/**', 'scripts/**', 'templates/workflows/**', '.github/workflows/**', 'docs/workflows.md']),
  looseSkipGlobs: Object.freeze(['**/__tests__/**', 'docs/**']),
  loosePatterns: Object.freeze(['not[ -]wired', 'not yet[ ]wired', 'zat[ií]m nevol', 'zat[ií]m neověř', 'zatim[ ]neover', 'nic se zat[ií]m nevynucuje', 'nobody calls (?:it|this)']),
  entryPoints: Object.freeze([]),
  looseAllow: Object.freeze([]),
});

/** Config with the defaults filled in; an exception without a reason is refused (fail closed). */
export function withDefaults(raw = {}) {
  const own = Object.fromEntries(Object.entries(raw ?? {}).filter(([, v]) => v !== undefined));
  const cfg = { ...WIRING_DEFAULTS, ...own };
  for (const key of ['entryPoints', 'looseAllow']) {
    for (const e of cfg[key]) if (typeof e?.glob !== 'string' || typeof e?.reason !== 'string' || e.reason.trim().length < 5) throw new Error(`wiring config: every ${key} entry needs "glob" and a "reason" of at least 5 characters`);
  }
  return cfg;
}

/** Marks of one text: `{ marks: [{ line, issue, reason }], bad: [line] }`. A line that holds the tag in any other form is `bad`. */
export function parseMarks(text) {
  const marks = [];
  const bad = [];
  String(text).split('\n').forEach((l, i) => {
    if (!MARK_ANY.test(l)) return;
    const m = MARK_LINE.exec(l) ?? MARK_HTML.exec(l);
    if (m) marks.push({ line: i + 1, issue: Number(m[1]), reason: (m[2] ?? '').trim() });
    else bad.push(i + 1);
  });
  return { marks, bad };
}

/** Lines of free text about missing wiring (no valid mark on the same line). `looseAllow` exceptions are applied by the caller. @returns {number[]} line numbers */
export function looseLines(text, patterns = WIRING_DEFAULTS.loosePatterns) {
  const re = new RegExp(patterns.join('|'), 'i');
  return String(text).split('\n').flatMap((l, i) => (re.test(l) && !MARK_ANY.test(l) ? [i + 1] : []));
}

/** Repo path an import specifier of `from` points to (possible spellings), or []. `#core/x` → `core/x`; relative = from the caller's directory. */
function specifierTargets(spec, from) {
  let base;
  if (spec.startsWith('#')) base = spec.slice(1);
  else if (spec.startsWith('.')) base = posix.join(posix.dirname(from), spec);
  else return [];
  return [base, `${base}.mjs`, `${base}.js`, `${base}/index.mjs`, `${base}/index.js`];
}
/** Specifier with `${…}` (a dynamic import by name) → RegExp over the repo path, or null. */
function dynamicTarget(spec, from) {
  if (!spec.includes('${')) return null;
  const base = spec.startsWith('#') ? spec.slice(1) : spec.startsWith('.') ? posix.join(posix.dirname(from), spec) : null;
  if (base === null) return null;
  const esc = base.split(/\$\{[^}]*\}/).map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]+');
  return new RegExp(`^${esc}$`);
}

/** Does the text of `caller` refer to `file` (import, dynamic import by name, path string, or the name of a workflow)? */
export function refersTo(file, caller, text) {
  const hit = (p) => p === file;
  for (const m of text.matchAll(IMPORT_RE)) {
    const spec = m[2];
    if (specifierTargets(spec, caller).some(hit)) return true;
    const dyn = dynamicTarget(spec, caller);
    if (dyn && dyn.test(file)) return true;
  }
  const esc = file.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
  if (new RegExp(`(?<![\\w.-])${esc}(?![\\w-])`).test(text)) return true;
  if (/\.ya?ml$/.test(file)) {
    const base = posix.basename(file).replace(/^teamwain-/, '').replace(/[.+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`(?<![\\w.])(?:teamwain-)?${base}(?![\\w])`).test(text)) return true;
  }
  return false;
}

/**
 * New files that nobody calls and that carry no mark. Pure: `files` = tracked paths, `read(f)` = text | null, `candidates` = new files.
 * @returns {{ file: string }[]}
 */
export function findUnwired({ candidates, files, read, config = WIRING_DEFAULTS }) {
  const cfg = withDefaults(config);
  const skipCaller = matcher(cfg.callerSkipGlobs);
  const entry = matcher(cfg.entryPoints.map((e) => e.glob));
  const callers = files.filter((f) => !skipCaller(f));
  const texts = new Map();
  const textOf = (f) => { if (!texts.has(f)) texts.set(f, read(f) ?? ''); return texts.get(f); };
  return candidates.filter((file) => {
    if (entry(file)) return false;
    if (parseMarks(textOf(file)).marks.length > 0) return false;
    return !callers.some((c) => c !== file && refersTo(file, c, textOf(c)));
  }).map((file) => ({ file }));
}

/** New files the guard judges: added / renamed paths in the code areas, a code or workflow extension, not a test or fixture. */
export function candidatesOf(newFiles, config = WIRING_DEFAULTS) {
  const cfg = withDefaults(config);
  const inArea = matcher(cfg.newFileGlobs);
  const skip = matcher(cfg.skipGlobs);
  const ext = new Set(cfg.extensions);
  return newFiles.filter((f) => inArea(f) && !skip(f) && ext.has(posix.extname(f)));
}

/** Form problems of marks and free notes in `texts` (path → text). `onlyLines` (path → Set of line numbers) limits the judgement to added lines. Problems `{ code, vars }`. */
export function noteProblems({ texts, config = WIRING_DEFAULTS, onlyLines = null }) {
  const cfg = withDefaults(config);
  const scan = matcher(cfg.scanGlobs);
  const skip = matcher(cfg.looseSkipGlobs);
  const allowed = matcher(cfg.looseAllow.map((e) => e.glob));
  const problems = [];
  for (const [file, text] of texts) {
    if (!scan(file) || skip(file)) continue;
    const keep = (n) => !onlyLines || onlyLines.get(file)?.has(n);
    for (const line of parseMarks(text).bad) if (keep(line)) problems.push({ code: 'badMark', vars: { file, line } });
    if (allowed(file)) continue;
    for (const line of looseLines(text, cfg.loosePatterns)) if (keep(line)) problems.push({ code: 'looseNote', vars: { file, line } });
  }
  return problems;
}

const git = (root, args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
/** Text of a tracked file; a symlink is not read. */
export function readTracked(root, f) {
  try {
    const p = `${root}/${f}`;
    return lstatSync(p).isSymbolicLink() ? '' : readFileSync(p, 'utf8');
  } catch { return null; }
}

/** Added lines per file from a `git diff -U0` text: Map(file → Set(line numbers in the new file)). */
export function addedLineNumbers(diffText) {
  const out = new Map();
  let cur = null;
  let n = 0;
  for (const line of String(diffText).split('\n')) {
    if (line.startsWith('+++ ')) { const p = line.slice(4).trim(); cur = p === '/dev/null' ? null : p.replace(/^b\//, ''); if (cur) out.set(cur, new Set()); continue; }
    const h = /^@@ -\S+ \+(\d+)/.exec(line);
    if (h) { n = Number(h[1]); continue; }
    if (cur && line.startsWith('+') && !line.startsWith('+++')) { out.get(cur).add(n); n += 1; }
  }
  return out;
}

/** IO part. `all` = judge the notes of the whole tree (not only the added lines). Never writes. @returns {{ problems: {code,vars}[], info: object, base: string }} */
export function runWiringGuard({ root, config, base, all = false }) {
  const cfg = withDefaults(config);
  const mergeBase = resolveBase(root, base);
  const nameStatus = mergeBase ? git(root, ['diff', '--name-status', '--diff-filter=AR', '-M', mergeBase]) : '';
  const newFiles = nameStatus.split('\n').map((l) => l.split('\t')).filter((c) => /^[AR]/.test(c[0] ?? '')).map((c) => c[c.length - 1]).filter(Boolean);
  const tracked = git(root, ['ls-files']).split('\n').filter(Boolean);
  const trackedSet = new Set(tracked);
  const candidates = candidatesOf(newFiles, cfg).filter((f) => trackedSet.has(f));
  const unwired = candidates.length ? findUnwired({ candidates, files: tracked, read: (f) => readTracked(root, f), config: cfg }) : [];
  const diff = mergeBase && !all ? git(root, ['diff', '-U0', '--no-color', '--no-ext-diff', '-M', mergeBase]) : '';
  const changed = all ? tracked : [...parseDiff(diff).keys()].filter((f) => trackedSet.has(f));
  const texts = new Map(changed.map((f) => [f, readTracked(root, f) ?? '']));
  const notes = noteProblems({ texts, config: cfg, onlyLines: all || !mergeBase ? null : addedLineNumbers(diff) });
  const problems = [...unwired.map((u) => ({ code: 'unwired', vars: { file: u.file } })), ...notes];
  return { problems, info: { newFiles: newFiles.length, candidates: candidates.length, unwired: unwired.length, notes: notes.length }, base: mergeBase };
}
