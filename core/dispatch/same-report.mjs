// core/dispatch/same-report.mjs — T195 (#1401): the same bug for the third time. Was a bug in these files reported and "fixed" before? Reads only.
// No guessing by words. Facts only: a task (label `prompt`) made from an idea (`teamwain-idea-source`) that the role Zadavatel marked as a bug (BUG_MARK), a MERGED change with `Refs` to that task, the files the change touched.
// A wish has no mark and a report closed without a change has no merged change, so neither counts; tasks from before the mark existed do not count either.
// The answer holds numbers and the asked paths only, never a text of an idea. The role (templates/<lang>/routines/zadavatel.md, STEP 3) asks the person; nothing is taken back or stopped here.
// `undo` = the newest of those fixes that the workflow `undo.yml` can take back: merged into the main branch, not taken back yet, not a revert itself. It is a FIX, so the bug it fixed may come back with it.
import { read } from '#core/connections/bin/fetch-ideas.mjs';
import { parseRefs } from '#core/train/touches-scope.mjs';
import { ideaSourceOf } from './dispatch-zadavatel.mjs';

/** In the body of every task made from an idea that reports a bug. */
export const BUG_MARK = '<!-- teamwain-bug v1 -->';
/** Second line of the question about the third report: it is asked once per idea. */
export const SAME_REPORT_MARK = '<!-- teamwain-same-report v1 -->';
/** How many ideas back we look, and how many earlier reports with a merged change make the new one the third. */
export const LAST_IDEAS = 30;
export const EARLIER_REPORTS = 2;
/** The label of a task (work-queue.json `labels.prompt`; the role writes it literally). A stranger can write the marks into an issue, but cannot give it a label. */
const TASK_LABEL = 'prompt';
const PAGE = 100;
const MAX_PAGES = 20; // of issues and changes, newest first
const UNDO_WORKFLOW = 'undo.yml'; // templates/workflows/undo.yml

const newestFirst = (a, b) => b - a;
/** The change a pull request takes back, as its body says: the mark of scripts/workflows/undo.mjs (UNDO_MARKER), or the line GitHub's button "Revert" writes. */
const REVERTS = [/^<!-- teamwain-undo v1 pr=(\d+) -->/m, /^Reverts (?:[\w.-]+\/[\w.-]+)?#(\d+)\s*$/m];
const revertOf = (body) => REVERTS.map((re) => Number(re.exec(String(body ?? ''))?.[1] ?? 0)).find(Boolean) ?? 0;
const isTask = (issue) => (issue.labels ?? []).some((l) => (l?.name ?? l) === TASK_LABEL);
const hasBugMark = (body) => String(body ?? '').split(/\r?\n/).some((l) => l.trim() === BUG_MARK);

/** The last ideas before `idea` that became tasks: Map idea -> { bug, tasks }. `items` = GET /issues (issues and pull requests), newest first. */
function ideasBefore(items, idea) {
  const all = new Map();
  for (const i of items) {
    const source = i.pull_request || !isTask(i) ? 0 : ideaSourceOf(i.body);
    if (!source || source >= idea) continue;
    const one = all.get(source) ?? { bug: false, tasks: new Set() };
    one.bug ||= hasBugMark(i.body);
    one.tasks.add(i.number);
    all.set(source, one);
  }
  return new Map([...all].sort(([a], [b]) => newestFirst(a, b)).slice(0, LAST_IDEAS));
}

/** Earlier bug reports that led to a merged change: [{ idea, changes: [{ number, merged, url }] }]. */
export function mergedReports(items, idea) {
  const changes = items.filter((i) => i.pull_request?.merged_at).map((i) => ({ number: i.number, merged: i.pull_request.merged_at, url: String(i.html_url ?? ''), refs: parseRefs(i.body) }));
  return [...ideasBefore(items, idea)].filter(([, one]) => one.bug)
    .map(([number, { tasks }]) => ({ idea: number, changes: changes.filter((c) => c.refs.some((r) => tasks.has(r))).map(({ refs, ...c }) => c) }))
    .filter((r) => r.changes.length > 0);
}

/**
 * Keeps the reports whose merged changes touched one of `files`. `touched` = Map change -> its paths.
 * @returns {{ third: boolean, earlier: { idea: number, changes: number[], files: string[] }[], fixes: { number: number, merged: string, url: string }[] }} `fixes` = those changes, the one merged last first
 */
export function sameFiles(reports, files, touched) {
  const hits = (c) => files.filter((f) => touched.get(c.number)?.includes(f));
  const same = reports.map((r) => ({ idea: r.idea, changes: r.changes.filter((c) => hits(c).length > 0) })).filter((r) => r.changes.length > 0);
  const fixes = [...new Map(same.flatMap((r) => r.changes).map((c) => [c.number, c])).values()].sort((a, b) => Date.parse(b.merged) - Date.parse(a.merged) || newestFirst(a.number, b.number));
  return {
    third: same.length >= EARLIER_REPORTS,
    earlier: same.map((r) => ({ idea: r.idea, changes: r.changes.map((c) => c.number), files: [...new Set(r.changes.flatMap(hits))] })),
    fixes,
  };
}

/** Numbers of the merged changes that were taken back and not put back since (a revert that was itself reverted does not count), and of the reverts themselves. */
export function reverted(items) {
  const reverts = items.filter((i) => i.pull_request?.merged_at).map((i) => ({ number: i.number, of: revertOf(i.body) })).filter((r) => r.of > 0 && r.of < r.number);
  const back = new Set();
  for (const r of reverts.sort((a, b) => newestFirst(a.number, b.number))) if (!back.has(r.number)) back.add(r.of);
  return { back, reverts: new Set(reverts.map((r) => r.number)) };
}

/** The newest of `fixes` that can be taken back from `branch`: { change, merged, url } (`url` = the page where a person does it), null = none, undefined = could not be read. */
function undoable({ repo, branch, fixes, items }, get) {
  const { back, reverts } = reverted(items);
  for (const c of fixes.filter((f) => !back.has(f.number) && !reverts.has(f.number))) {
    const { data } = get(`/repos/${repo}/pulls/${c.number}`);
    if (!data?.base?.ref) return undefined;
    if (data.base.ref === branch) return { change: c.number, merged: c.merged, url: c.url.replace(/\/pull\/\d+$/, `/actions/workflows/${UNDO_WORKFLOW}`) };
  }
  return null;
}

/** Pages of a list until `enough(all)`; null = a page could not be read. */
function pages(path, get, enough = () => false) {
  const all = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const { data } = get(`${path}${path.includes('?') ? '&' : '?'}per_page=${PAGE}&page=${page}`);
    if (!Array.isArray(data)) return null;
    all.push(...data);
    if (data.length < PAGE || enough(all)) break;
  }
  return all;
}

/** The whole answer from GitHub, or null when something could not be read (then nobody knows, and the report goes the usual way). */
export function sameReport({ repo, branch, idea, files }, get = read) {
  // Newest first: a change is always newer than its task, so with the tasks of enough ideas we already have their changes too.
  const items = pages(`/repos/${repo}/issues?state=all&sort=created&direction=desc`, get, (all) => ideasBefore(all, idea).size >= LAST_IDEAS);
  if (!items) return null;
  const reports = mergedReports(items, idea), touched = new Map();
  for (const n of new Set(reports.flatMap((r) => r.changes.map((c) => c.number)))) {
    const list = pages(`/repos/${repo}/pulls/${n}/files`, get);
    if (!list) return null;
    touched.set(n, list.flatMap((f) => [f.filename, f.previous_filename].filter(Boolean)));
  }
  const { fixes, ...same } = sameFiles(reports, files, touched);
  const undo = same.third ? undoable({ repo, branch, fixes, items }, get) : null; // only the question needs it
  return undo === undefined ? null : { ...same, undo };
}

export function main(argv, { write = (s) => console.log(s), get = read } = {}) {
  const a = {};
  for (let i = 0; i < argv.length; i += 2) a[argv[i]] = argv[i + 1];
  const branch = a['--branch'] ?? '', idea = Number(a['--idea']), files = [...new Set(String(a['--files'] ?? '').split(',').map((f) => f.trim().replace(/^\+?(?:\.\/)?/, '')).filter(Boolean))];
  if (!/^[\w.-]+\/[\w.-]+$/.test(a['--repo'] ?? '') || !/^[\w.\/-]+$/.test(branch) || !Number.isSafeInteger(idea) || idea <= 0 || files.length === 0) { write("CHYBA: --repo <owner/name> --branch <main branch> --idea <N> --files '<path,path>'"); return 2; }
  write(JSON.stringify(sameReport({ repo: a['--repo'], branch, idea, files }, get) ?? { third: false, unknown: true }));
  return 0;
}
