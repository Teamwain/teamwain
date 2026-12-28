// T36 (#491): the wiring watch - what the daily run says about the marks of missing wiring (see wiring-guard.mjs). Deterministic, 0 tokens, READS only:
// it never closes or edits an issue; the result is data for the desk ("Waiting for you") and the text of one comment on an umbrella issue.
//   alarm    = the issue of a mark is closed, missing, or has no `prompt:*` label
//   stale    = a mark older than `staleDays` (done, but the wiring is missing)
//   umbrella = an open issue with a table of sub-issues, all of them closed (proposal: close it)
import { execFileSync } from 'node:child_process';
import { matcher } from './slop-guard.mjs';
import { WIRING_DEFAULTS, parseMarks, readTracked, withDefaults } from './wiring-guard.mjs';

export const STALE_DAYS = 14;
/** Hidden mark of the umbrella comment: one comment per umbrella, never a second. */
export const UMBRELLA_MARK = '<!-- wiring-watch:umbrella -->';
const DAY_MS = 86400000;
const PROMPT_LABEL = /^prompt:/;
const MAX_REFS = 40;

/** Marks of the tree: `[{ file, line, issue }]` (tracked files in `scanGlobs`, no tests). Not a git tree = none. */
export function collectMarks(root, config = WIRING_DEFAULTS) {
  const cfg = withDefaults(config);
  const scan = matcher(cfg.scanGlobs);
  const skip = matcher(cfg.looseSkipGlobs.filter((g) => g.includes('__tests__')));
  let files;
  try { files = execFileSync('git', ['-C', root, 'ls-files'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).split('\n').filter(Boolean); } catch { return []; }
  return files.filter((f) => scan(f) && !skip(f)).flatMap((file) => parseMarks(readTracked(root, file) ?? '').marks.map((m) => ({ file, line: m.line, issue: m.issue })));
}

/** Age of a mark in days from the first commit that added it (`git log -S`), or null (shallow / no history). */
export function markAgeDays(root, mark, now = new Date()) {
  try {
    const out = execFileSync('git', ['-C', root, 'log', '--format=%cI', '-S', `(#${mark.issue})`, '--', mark.file], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim().split('\n').filter(Boolean);
    const t = Date.parse(out.at(-1) ?? '');
    return Number.isFinite(t) ? Math.floor((now.getTime() - t) / DAY_MS) : null;
  } catch { return null; }
}

const labelNames = (i) => (i?.labels ?? []).map((l) => (typeof l === 'string' ? l : l?.name));
const isOpenPrompt = (i) => i?.state === 'open' && !i.pull_request && labelNames(i).some((l) => PROMPT_LABEL.test(l ?? ''));

/** Issue numbers named in table rows (`| ... #N ...`) of a body; self and duplicates dropped. */
export function tableRefs(body, self) {
  const refs = new Set();
  for (const row of String(body ?? '').split('\n').filter((l) => l.trim().startsWith('|'))) for (const m of row.matchAll(/#(\d+)/g)) refs.add(Number(m[1]));
  refs.delete(self);
  return [...refs].slice(0, MAX_REFS);
}

/**
 * Pure verdict. `issues` = Map(number → issue | null) for the numbers of marks and of umbrella references; `umbrellas` = open issues to judge (with `body`);
 * `ages` = Map(markKey → days | null) where markKey is `file:line`. @returns {{ alarms: number[], stale: number[], umbrellas: number[] }} sorted, distinct issue numbers
 */
export function evaluateWiring({ marks, issues, umbrellas = [], ages = new Map(), staleDays = STALE_DAYS }) {
  const alarms = new Set();
  const stale = new Set();
  for (const m of marks) {
    const i = issues.get(m.issue);
    if (!isOpenPrompt(i)) { alarms.add(m.issue); continue; }
    const age = ages.get(`${m.file}:${m.line}`);
    if (age !== null && age !== undefined && age >= staleDays) stale.add(m.issue);
  }
  const done = [];
  for (const u of umbrellas) {
    const refs = tableRefs(u.body, u.number);
    if (refs.length >= 2 && refs.every((n) => issues.get(n)?.state === 'closed')) done.push(u.number);
  }
  const sort = (s) => [...s].sort((a, b) => a - b);
  return { alarms: sort(alarms), stale: sort(stale), umbrellas: done.sort((a, b) => a - b) };
}

/** What the watch needs from GitHub (GET only): the issues of marks, the open `prompt` issues (umbrella candidates) and the issues they refer to. `api(method, path)` as in core/ui. */
export async function loadIssues({ api, repo, marks }) {
  const issues = new Map();
  const get = async (n) => { if (issues.has(n)) return; try { const i = await api('GET', `/repos/${repo}/issues/${n}`); issues.set(n, i && typeof i === 'object' && !i.message ? i : null); } catch { issues.set(n, null); } };
  await Promise.all([...new Set(marks.map((m) => m.issue))].map(get));
  let umbrellas = [];
  try {
    const list = await api('GET', `/repos/${repo}/issues?state=open&labels=prompt&per_page=100`);
    umbrellas = (Array.isArray(list) ? list : []).filter((i) => !i.pull_request && tableRefs(i.body, i.number).length >= 2);
  } catch { /* no right to list: no umbrella proposals */ }
  for (const u of umbrellas) await Promise.all(tableRefs(u.body, u.number).map(get));
  return { issues, umbrellas };
}

/** Whole run for one tree: marks → issues → verdict. An issue that cannot be read counts as missing (alarm): a mark must always point at a readable open issue. */
export async function watchWiring({ root, api, repo, config, now = new Date() }) {
  const marks = collectMarks(root, config);
  const { issues, umbrellas } = await loadIssues({ api, repo, marks });
  const ages = new Map(marks.map((m) => [`${m.file}:${m.line}`, markAgeDays(root, m, now)]));
  return { marks, ...evaluateWiring({ marks, issues, umbrellas, ages }), umbrellaIssues: umbrellas };
}
