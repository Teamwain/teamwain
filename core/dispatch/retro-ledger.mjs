// retro-ledger.mjs — T20a (#451): every task leaves ONE row "how it went" per outcome (merged / closed without merge / STOP / stopped by the budget).
// A row = `{ issue, pr, outcome, rounds, causes[], area, ts }`: only numbers and short keys from closed lists, never a text of a comment (the writer keeps a closed list, `sanitizeRetro`).
// Causes come ONLY from data the Dispatcher has (labels, label events, comments with protocol marks, failed checks, the dispatch ledger); nothing derivable = `unknown`.
// The file sits next to the dispatch ledger (like usage-ledger.jsonl): same directory, same O_NOFOLLOW opens, no new config key. T20b (repetition) and T20c (dashboard) read it.
import { closeSync, constants as fsConst, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { t } from '#core/i18n/index.mjs';
import { accepts, startsWithMark } from '#core/protocol/tokens.mjs';
import { IDEA_ASK_MARK, WAITING_LABEL } from '#core/human/constants.mjs';
import { parseMeta } from '#core/queue/prompt-issue.mjs';
import { fallbackTouches, parseRefs } from '#core/train/touches-scope.mjs';
import { readOnlyGh } from '#core/approval/recenzent-signer.mjs';
import { BUDGET_MARK, roundsOf } from './usage-ledger.mjs';
import { isActor } from '#core/approval/recenzent-code.mjs';

export const RETRO_FILE_NAME = 'retro-ledger.jsonl';
export const RETRO_OUTCOMES = Object.freeze(['merged', 'closed', 'stop', 'budget']);
export const RETRO_CAUSES = Object.freeze(['stop-missing-info', 'stop-out-of-touches', 'ci-failure', 'review-rounds', 'guessed-returned', 'merge-conflict', 'timeout', 'budget', 'slop-guard', 'ui-tokens', 'unknown']);
/** Rows older than this are dropped when the file is pruned (the aggregation looks 30 days back). */
export const RETRO_RETENTION_DAYS = 60;
/** A PR outcome older than this is not recorded any more (the first run must not backfill old history from the recent PR list). */
export const RETRO_LOOKBACK_DAYS = 30;
/** At most this many new PR outcomes are read from GitHub per tick (each costs a few GET calls); the rest waits for the next tick. */
export const RETRO_MAX_PER_TICK = 5;
export const RETRO_TOP = 3;
const AREA_RE = /^[A-Za-z0-9._-]{1,60}(?:\/[A-Za-z0-9._-]{1,60})?$/;
const NOFOLLOW = fsConst.O_NOFOLLOW ?? 0;
const DAY = 86_400_000;
const OUT_OF_TOUCHES = /mimo[\s-]+touches|outside[\s-]+(?:the\s+)?touches|au(?:ß|ss)erhalb\s+(?:der\s+)?touches/iu;
const GUESSED = /co jsem domyslel|what i (?:assumed|guessed)|was ich angenommen habe/iu;
const SLOP = /slop[\s_-]?guard/iu;
const UI_TOKENS = /ui[\s_-]?tokens/iu;

export const retroLedgerPath = (ledgerFile) => join(dirname(ledgerFile), RETRO_FILE_NAME);
const posInt = (v) => (Number.isInteger(v) && v > 0 && v <= 1e9 ? v : null);
/** The idempotence key: one task = one row per outcome (a merged and a closed PR of the same issue are two outcomes). */
export const retroKey = (r) => `${r.issue}|${r.pr}|${r.outcome}`;

/** The row as it may be written, or `null`. A cause outside the list becomes `unknown`; a non-merged outcome without a cause = `['unknown']` (never an empty "it went fine" by accident). */
export function sanitizeRetro(r) {
  if (!r || typeof r !== 'object') return null;
  const issue = posInt(r.issue); const pr = posInt(r.pr);
  if (issue === null) return null; // a retro row belongs to a task
  if (!RETRO_OUTCOMES.includes(r.outcome)) return null;
  const ts = typeof r.ts === 'string' && !Number.isNaN(Date.parse(r.ts)) ? new Date(r.ts).toISOString() : null;
  if (ts === null) return null;
  const rounds = Number.isInteger(r.rounds) && r.rounds >= 0 && r.rounds <= 1000 ? r.rounds : null;
  const causes = [...new Set((Array.isArray(r.causes) ? r.causes : []).map((c) => (RETRO_CAUSES.includes(c) ? c : 'unknown')))].sort();
  const area = typeof r.area === 'string' && AREA_RE.test(r.area) ? r.area : 'unknown';
  // a merged task with no derivable cause is a clean run ([]); any other outcome without a cause did NOT go fine for an unknown reason
  return { issue, pr, outcome: r.outcome, rounds, causes: causes.length === 0 && r.outcome !== 'merged' ? ['unknown'] : causes, area, ts };
}

/**
 * `area` = the directory of the first path of `touches`, at most two segments (`+core/dispatch/x.mjs` -> `core/dispatch`, `docs/a.md` -> `docs`).
 * A glob segment ends the path (`templates/**` -> `templates`); a root file is its own area; no touches = `unknown`.
 */
export function areaOf(touches) {
  const first = (Array.isArray(touches) ? touches : []).map((x) => String(x ?? '').trim().replace(/^\+/, '').replace(/^\.?\//, '')).find(Boolean);
  if (!first) return 'unknown';
  const segs = first.split('/').filter(Boolean);
  const plain = []; for (const s of segs) { if (/[*?[\]{}]/.test(s)) break; plain.push(s); }
  const dir = plain.length === segs.length ? plain.slice(0, -1) : plain;
  const area = (dir.length ? dir : plain).slice(0, 2).join('/');
  return AREA_RE.test(area) ? area : 'unknown';
}

/** `touches` of a task body: the header through `parseMeta`, an unreadable header or config = the plain `touches:` line (never throws). */
export function touchesOf(body, wq) {
  try { const m = parseMeta(body, wq).meta; if (Array.isArray(m?.touches)) return m.touches; } catch { /* fall back below */ }
  try { return fallbackTouches(String(body ?? '')) ?? []; } catch { return []; }
}

const bodyOf = (c) => String(c?.body ?? '').replace(/\r\n?/g, '\n');
const labelNames = (x) => (x?.labels ?? []).map((l) => (typeof l === 'string' ? l : l?.name));

/**
 * The causes from a snapshot of facts (pure; the facts are read by `prFacts` or come from the snapshot of an open issue).
 * `facts` = { issueComments, prComments, prLabelEvents: string[], prLabels, issueLabels, failedChecks: string[], ledgerTimeout, dorovnaniRuns, budgetStopped, actors, labels }.
 * Only comments of trusted actors count (a stranger cannot plant a cause). @returns {string[]} (empty = nothing derivable; `sanitizeRetro` decides about `unknown`)
 */
export function deriveCauses(f) {
  const own = (cs) => (Array.isArray(cs) ? cs : []).filter((c) => isActor(c?.user?.login, f.actors ?? []));
  const issueC = own(f.issueComments); const prC = own(f.prComments);
  const lab = f.labels ?? {};
  const prLabels = new Set([...(f.prLabelEvents ?? []), ...(f.prLabels ?? [])]);
  const stops = issueC.filter((c) => startsWithMark(c.body, accepts('heading.dayStop')));
  const fixes = prC.filter((c) => startsWithMark(c.body, accepts('review.fix')));
  const checks = (f.failedChecks ?? []).map(String);
  const out = new Set();
  if (issueC.some((c) => bodyOf(c).startsWith(IDEA_ASK_MARK)) || (f.issueLabels ?? []).includes(WAITING_LABEL)) out.add('stop-missing-info');
  if (stops.some((c) => OUT_OF_TOUCHES.test(bodyOf(c))) || (lab.needsChat && prLabels.has(lab.needsChat))) out.add('stop-out-of-touches');
  if ((lab.blocked && prLabels.has(lab.blocked)) || checks.length > 0) out.add('ci-failure');
  if (fixes.length > 0) out.add('review-rounds');
  if (fixes.some((c) => GUESSED.test(bodyOf(c)))) out.add('guessed-returned');
  if ((lab.needsRebase && prLabels.has(lab.needsRebase)) || f.dorovnaniRuns > 0) out.add('merge-conflict');
  if (f.ledgerTimeout === true) out.add('timeout');
  if (f.budgetStopped === true || issueC.some((c) => bodyOf(c).startsWith(BUDGET_MARK))) out.add('budget');
  const blockTexts = [...fixes, ...prC.filter((c) => startsWithMark(c.body, accepts('text.captain.blocked')))].map(bodyOf);
  if (checks.some((n) => SLOP.test(n)) || blockTexts.some((b) => SLOP.test(b))) out.add('slop-guard');
  if (checks.some((n) => UI_TOKENS.test(n)) || blockTexts.some((b) => UI_TOKENS.test(b))) out.add('ui-tokens');
  return [...out].sort();
}

function openAppend(file) {
  mkdirSync(dirname(file), { recursive: true });
  return openSync(file, fsConst.O_WRONLY | fsConst.O_APPEND | fsConst.O_CREAT | NOFOLLOW, 0o640);
}

/** Rows of the file (damaged lines skipped, rows sanitized again); no file = []. A symlink at the path throws. */
export function readRetro(file) {
  let fd;
  try { fd = openSync(file, fsConst.O_RDONLY | NOFOLLOW); } catch (err) { if (err?.code === 'ENOENT') return []; throw err; }
  let text;
  try { text = readFileSync(fd, 'utf8'); } finally { closeSync(fd); }
  return text.split('\n').filter(Boolean).flatMap((l) => { try { const r = sanitizeRetro(JSON.parse(l)); return r ? [r] : []; } catch { return []; } });
}

/** Appends the rows whose key is not in the file yet (idempotent: one row per task and outcome). @returns {number} written */
export function appendRetro(file, rows) {
  const seen = new Set(readRetro(file).map(retroKey));
  const clean = [];
  for (const r of (Array.isArray(rows) ? rows : [rows]).map(sanitizeRetro)) {
    if (!r || seen.has(retroKey(r))) continue;
    seen.add(retroKey(r)); clean.push(r);
  }
  if (clean.length === 0) return 0;
  const fd = openAppend(file);
  try { writeSync(fd, `${clean.map((x) => JSON.stringify(x)).join('\n')}\n`); fsyncSync(fd); } finally { closeSync(fd); }
  return clean.length;
}

/** Drops rows older than `retentionDays` (tmp + fsync + rename, only when something goes). @returns {number} dropped */
export function pruneRetro(file, { now = new Date(), retentionDays = RETRO_RETENTION_DAYS } = {}) {
  const rows = readRetro(file);
  const kept = rows.filter((r) => Date.parse(r.ts) >= now.getTime() - retentionDays * DAY);
  if (kept.length === rows.length) return 0;
  const tmp = `${file}.tmp`;
  const fd = openSync(tmp, fsConst.O_WRONLY | fsConst.O_CREAT | fsConst.O_TRUNC | NOFOLLOW, 0o640);
  try { writeSync(fd, kept.map((x) => JSON.stringify(x)).join('\n') + (kept.length ? '\n' : '')); fsyncSync(fd); } finally { closeSync(fd); }
  renameSync(tmp, file);
  return rows.length - kept.length;
}

/**
 * The aggregation for `days` back from `now`: tasks = distinct issues with a row in the window; first time = a merged row with `rounds === 1` and no STOP / budget row of the
 * same issue (in the whole file). `pct` = null when no task finished (never 0 %). `byArea` = top causes per area (`unknown` counted too, it shows what is not measured).
 */
export function retroSummary(rows, { now = new Date(), days = 7, top = RETRO_TOP } = {}) {
  const all = (Array.isArray(rows) ? rows : []).map(sanitizeRetro).filter(Boolean);
  const from = now.getTime() - days * DAY;
  const inWin = all.filter((r) => Date.parse(r.ts) >= from && Date.parse(r.ts) <= now.getTime());
  const stopped = new Set(all.filter((r) => r.outcome === 'stop' || r.outcome === 'budget').map((r) => r.issue));
  const tasks = new Set(inWin.map((r) => r.issue));
  const first = new Set(inWin.filter((r) => r.outcome === 'merged' && r.rounds === 1 && !stopped.has(r.issue)).map((r) => r.issue));
  const areas = new Map();
  for (const r of inWin) for (const c of r.causes) { const m = areas.get(r.area) ?? new Map(); m.set(c, (m.get(c) ?? 0) + 1); areas.set(r.area, m); }
  const byArea = [...areas].map(([area, m]) => ({ area, causes: [...m].map(([cause, n]) => ({ cause, n })).sort((a, b) => b.n - a.n || a.cause.localeCompare(b.cause)).slice(0, top) }))
    .sort((a, b) => b.causes.reduce((s, c) => s + c.n, 0) - a.causes.reduce((s, c) => s + c.n, 0) || a.area.localeCompare(b.area));
  return { days, tasks: tasks.size, firstPass: first.size, pct: tasks.size === 0 ? null : Math.round((first.size / tasks.size) * 100), byArea };
}

/** One line of the tick: first-time % for 7 and 30 days + the top cause of the busiest areas. */
export function retroLine(rows, { now = new Date(), lang = 'en' } = {}) {
  const w = retroSummary(rows, { now, days: 7 }); const m = retroSummary(rows, { now, days: 30 });
  const pct = (s) => (s.pct === null ? '—' : `${s.pct} %`);
  const topText = m.byArea.slice(0, RETRO_TOP).map((a) => `${a.area}: ${a.causes[0].cause} ${a.causes[0].n}×`).join(', ') || '—';
  return t('dispatch.retro.summary', { p7: pct(w), n7: w.tasks, p30: pct(m), n30: m.tasks, top: topText }, lang);
}

const labelsCfgOf = (train, repair) => ({ blocked: train?.labels?.blocked, needsRebase: repair?.labels?.needsRebase, needsChat: repair?.labels?.needsChat });

/** Facts of one PR outcome from GitHub (GET only): comments + label events of the PR, the referenced issue with its comments, failed checks of the last head. */
export async function prFacts(gh, pr, issueNo) {
  const prComments = await gh.paginate(`/issues/${pr.number}/comments`);
  const events = await gh.paginate(`/issues/${pr.number}/events`);
  const issue = await gh.call('GET', `/issues/${issueNo}`);
  const issueComments = await gh.paginate(`/issues/${issueNo}/comments`);
  let failedChecks = [];
  if (/^[0-9a-f]{40}$/.test(pr.head?.sha ?? '')) {
    const runs = (await gh.call('GET', `/commits/${pr.head.sha}/check-runs?per_page=100`))?.check_runs ?? [];
    failedChecks = runs.filter((r) => ['failure', 'timed_out'].includes(r?.conclusion)).map((r) => String(r?.name ?? '').slice(0, 80));
  }
  return { issue, issueComments, prComments, prLabelEvents: events.filter((e) => e?.event === 'labeled').map((e) => e.label?.name).filter(Boolean), failedChecks };
}

/**
 * One tick of the retro ledger. Outcomes: closed PRs of the snapshot (`recentPrs`, `Refs #N` of a prompt issue) -> merged / closed; open prompt issues whose last trusted comment is a STOP
 * (`## DEN — STOP` / the ask mark) -> stop; `snap.budgetStops` (not a config stop) -> budget. Writes only when `live`; the summary line in every mode. Never throws: an error is a line.
 * @returns {Promise<{ written: number, lines: string[] }>}
 */
export async function retroTick({ client, snap, entries, ledgerFile, wq, train, repair, actors = [], now = new Date(), live = false, lang = 'en', max = RETRO_MAX_PER_TICK, read = prFacts }) {
  const lines = []; const file = retroLedgerPath(ledgerFile);
  let written = 0;
  try {
    const have = new Set(readRetro(file).map(retroKey));
    const prs = snap?.recentPrs ?? [];
    const issueOfPr = (n) => parseRefs([...(snap?.prs ?? []), ...prs].find((p) => p.number === n)?.body)[0] ?? null;
    const rows = [];
    const labels = labelsCfgOf(train, repair);
    const ledgerTimeout = (issue) => (entries ?? []).some((e) => e?.mode === 'live' && e.druh === 'implementator' && e.target === issue && e.vysledek === 'bez-vysledku');
    const dorovnani = (pr) => (entries ?? []).filter((e) => e?.mode === 'live' && e.druh === 'dorovnani' && e.target === pr).length;
    if (live) {
      // (1) PR outcomes: merged / closed without merge
      const gh = client ? readOnlyGh(client) : null;
      let budget = max;
      for (const p of prs) {
        const issue = parseRefs(p.body)[0];
        const outcome = p.merged_at ? 'merged' : 'closed';
        const ts = p.merged_at ?? now.toISOString();
        if (!gh || !issue || budget <= 0 || have.has(`${issue}|${p.number}|${outcome}`)) continue;
        if (Date.parse(p.merged_at ?? p.created_at) < now.getTime() - RETRO_LOOKBACK_DAYS * DAY) continue;
        budget -= 1;
        try {
          const f = await read(gh, p, issue);
          if (!labelNames(f.issue).includes(wq?.labels?.prompt)) continue; // not a task of the factory
          const causes = deriveCauses({ ...f, issueLabels: labelNames(f.issue), prLabels: p.labels, ledgerTimeout: ledgerTimeout(issue), dorovnaniRuns: dorovnani(p.number), actors, labels });
          const fixes = (f.prComments ?? []).filter((c) => isActor(c?.user?.login, actors) && startsWithMark(c.body, accepts('review.fix'))).length;
          rows.push({ issue, pr: p.number, outcome, rounds: Math.max(roundsOf(entries, issue, issueOfPr), 1 + fixes), causes, area: areaOf(touchesOf(f.issue?.body, wq)), ts });
        } catch (err) { lines.push(t('dispatch.retro.failed', { why: `#${p.number} HTTP ${err?.status ?? '?'}` }, lang)); }
      }
      // (2) STOP of an open task (the comments of a `navrh` issue are in the snapshot) and (3) the budget stop
      for (const i of snap?.issues ?? []) {
        const area = areaOf(touchesOf(i.body, wq));
        const last = (i.comments ?? []).filter((c) => isActor(c?.user?.login, actors)).at(-1);
        const isStop = last && (startsWithMark(last.body, accepts('heading.dayStop')) || bodyOf(last).startsWith(IDEA_ASK_MARK));
        const facts = { issueComments: i.comments, issueLabels: labelNames(i), ledgerTimeout: ledgerTimeout(i.number), actors, labels };
        if (isStop && !have.has(`${i.number}|null|stop`)) rows.push({ issue: i.number, pr: null, outcome: 'stop', rounds: roundsOf(entries, i.number, issueOfPr), causes: deriveCauses(facts), area, ts: last.created_at ?? now.toISOString() });
        const v = snap?.budgetStops?.get?.(i.number);
        if (v?.stop && v.why !== 'config' && !have.has(`${i.number}|null|budget`)) rows.push({ issue: i.number, pr: null, outcome: 'budget', rounds: roundsOf(entries, i.number, issueOfPr), causes: deriveCauses({ ...facts, budgetStopped: true }), area, ts: now.toISOString() });
      }
      written = appendRetro(file, rows);
      pruneRetro(file, { now });
      if (written > 0) lines.push(t('dispatch.retro.written', { n: written }, lang));
    }
    lines.push(retroLine(readRetro(file), { now, lang }));
  } catch (err) { lines.push(t('dispatch.retro.failed', { why: String(err?.message ?? err).slice(0, 120) }, lang)); }
  return { written, lines };
}
