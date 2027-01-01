// T38 (#493): the weekly dead-code scan (knip) as the second net of T36. T36 (wiring-guard) catches a NEW file nobody calls in a pull request; knip also finds the OLD things that stopped being called
// (left-overs of a refactor, unused dependencies). Warning only, never blocks, deletes nothing. Pure functions: the run is scripts/workflows/dead-code.mjs, the data of a finding is knip's JSON report.
// POUCENI(#493): exceptions (entry points) live in the config (`knip.json` of the project, `entryPoints` of teamwain.wiring.json), never in this code. A file that carries a mark of T36 is not reported.
import { t } from '#core/i18n/index.mjs';
import { matcher } from './slop-guard.mjs';
import { parseMarks, withDefaults } from './wiring-guard.mjs';

/** The knip version the weekly run uses (one source: the workflow never names it). A tested, at least two weeks old release; raise it deliberately. */
export const KNIP_VERSION = '6.50.0';
/** What the scan reports: unused files and unused dependencies. Exports are far too noisy for a hint nobody has to answer. */
export const KNIP_INCLUDE = Object.freeze(['files', 'dependencies', 'devDependencies']);
export const DEAD_CODE_LABEL = 'teamwain:dead-code';
export const DEAD_CODE_LABEL_COLOR = 'cfd3d7';
/** Hidden first line: how the weekly run finds its own issue again - one issue, never a new one per run. */
export const DEAD_CODE_MARKER = '<!-- teamwain-dead-code v1 -->';
/** CH60: only a hint, so without the label of a question: nobody has to answer it. */
export const ISSUE_LABELS = [DEAD_CODE_LABEL];
/** CH61: files teamwain itself puts into a project and starts by name (hooks of the AI, rules of Semgrep with their samples, the icons of the starter app): nobody imports them and the person must not delete them. */
export const OWN_FILES = Object.freeze(['.claude/**', '.semgrep/**', '.teamwain/**', 'scripts/make-icons.mjs']);
/** The list in the issue is cut here (the issue is a pointer, not a report). */
export const MAX_LISTED = 40;
/** Profile whose repository has no `package.json` (T17b): skipped. */
export const SKIPPED_PROFILE = 'python-data';

const uniqueSorted = (a) => [...new Set(a)].sort();
const names = (list) => (Array.isArray(list) ? list.map((x) => (typeof x === 'string' ? x : x?.name)).filter((n) => typeof n === 'string' && n.length > 0) : []);

/**
 * Findings of a knip JSON report (`--reporter json`): `{ files, dependencies }`, both sorted and distinct. A report of another shape is an error (never a silent "all clean").
 * @param {unknown} report parsed JSON
 */
export function parseKnip(report) {
  if (!report || typeof report !== 'object' || !Array.isArray(report.issues)) throw new Error('the knip report has no "issues" list');
  const files = [];
  const dependencies = [];
  for (const row of report.issues) {
    if (!row || typeof row !== 'object') continue;
    if (names(row.files).length > 0 && typeof row.file === 'string') files.push(row.file);
    for (const kind of ['dependencies', 'devDependencies']) dependencies.push(...names(row[kind]));
  }
  return { files: uniqueSorted(files), dependencies: uniqueSorted(dependencies) };
}

/**
 * Drops what the project already explained: a file with a mark of T36 (its wiring is a tracked open issue) and a file of an entry point glob of the wiring config (loaded by a name, not by an import).
 * @param {{ files: string[], dependencies: string[] }} findings
 * @param {{ read: (file: string) => string | null, config?: object }} o `read` = text of a file of the project (null = unreadable: the file stays reported)
 */
export function filterFindings(findings, { read, config } = {}) {
  const cfg = withDefaults(config ?? {});
  const entry = matcher([...OWN_FILES, ...cfg.entryPoints.map((e) => e.glob)]);
  const files = findings.files.filter((f) => !entry(f) && parseMarks(read(f) ?? '').marks.length === 0);
  return { files, dependencies: findings.dependencies, dropped: findings.files.length - files.length };
}

/** Why a project is not scanned, or null: no `package.json`, or the Python profile (T17b). */
export function skipReason({ hasPackageJson, profile }) {
  if (profile === SKIPPED_PROFILE) return 'skip.python';
  return hasPackageJson ? null : 'skip.noPackage';
}

/** @returns {{ title: string, body: string }} the issue of the findings (never empty: callers close the issue instead). */
export function deadCodeIssue({ files, dependencies }, { lang, runUrl } = {}) {
  const f = files.length;
  const d = dependencies.length;
  const title = f > 0 ? (f === 1 ? t('deadcode.issue.titleFilesOne', {}, lang) : t('deadcode.issue.titleFiles', { files: f }, lang)) : (d === 1 ? t('deadcode.issue.titleDepsOne', {}, lang) : t('deadcode.issue.titleDeps', { deps: d }, lang));
  const list = (items) => [...items.slice(0, MAX_LISTED).map((x) => `- \`${x}\``), ...(items.length > MAX_LISTED ? [t('deadcode.issue.more', { n: items.length - MAX_LISTED }, lang)] : [])];
  const body = [DEAD_CODE_MARKER, t('deadcode.issue.intro', {}, lang), '',
    ...(f > 0 ? [t('deadcode.issue.files', { n: f }, lang), ...list(files), ''] : []),
    ...(d > 0 ? [t('deadcode.issue.deps', { n: d }, lang), ...list(dependencies), ''] : []),
    ...(runUrl ? [t('deadcode.issue.run', { url: runUrl }, lang), ''] : []),
    t('deadcode.issue.after', {}, lang), ''].join('\n');
  return { title, body };
}

/**
 * What the weekly run does with its issue.
 * @param {{ issues: { number: number, state: string, title: string, body: string }[], findings: { files: string[], dependencies: string[] }, lang: string, runUrl?: string }} o `issues` = ours (marker), newest first
 * @returns {{ action: 'none' } | { action: 'create'|'update', number?: number, title: string, body: string } | { action: 'close', number: number, comment: string }}
 */
export function planDeadCode({ issues, findings, lang, runUrl }) {
  const open = issues.find((i) => i.state === 'open');
  if (findings.files.length === 0 && findings.dependencies.length === 0) return open ? { action: 'close', number: open.number, comment: t('deadcode.issue.closed', {}, lang) } : { action: 'none' };
  const made = deadCodeIssue(findings, { lang, runUrl });
  if (!open) return { action: 'create', ...made };
  return open.title === made.title && open.body === made.body ? { action: 'none' } : { action: 'update', number: open.number, ...made };
}
