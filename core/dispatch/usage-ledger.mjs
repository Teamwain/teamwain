// usage-ledger.mjs — T23a (#418): what one task costs. One JSONL row = one measurement of a session (or of its share of the weekly limit).
// 🔴 A row holds ONLY numbers and short keys: never the prompt, never the text of an answer, never a token (the writer keeps a closed list of fields, `sanitizeRow`).
// 🔴 A missing measurement writes NOTHING (never a zero): `sanitizeRow` returns null for a row that carries no number of usage.
// Two sources: (a) exact - the JSON result of a CLI (`rowFromCliJson`: usage + cost + duration); (b) estimated - the change of the weekly percentage between two
// probe samples split over the sessions that ran meanwhile (`splitPct`, `usageTick`); such a row has `estimated: true`.
// The file sits next to the dispatch ledger (`usageLedgerPath`): the same directory, the same path checks, the same O_NOFOLLOW opens - no new config key.
import { closeSync, constants as fsConst, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { t } from '#core/i18n/index.mjs';
import { readJsonSafe, writeJsonAtomic } from './state-file.mjs';

export const USAGE_FILE_NAME = 'usage-ledger.jsonl';
export const USAGE_SAMPLE_FILE_NAME = 'usage-sample.json';
/** Rows older than this are dropped when the file is pruned. */
export const USAGE_RETENTION_DAYS = 60;
/** A session is never counted longer than this (the result of a run is resolved from GitHub hours later; the session itself ends sooner). */
export const RUN_CAP_MIN = 90;
export const TOP_DEFAULT = 5;
const MEASURES = ['tokensIn', 'tokensOut', 'cacheRead', 'costUsd', 'pctWeek'];
const NUMBERS = [...MEASURES, 'minutes'];
const ROLE_RE = /^[a-z][a-z0-9-]{0,30}$/;
const MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,95}$/;
const RUN_RE = /^[A-Za-z0-9._:#/-]{1,80}$/;
const NOFOLLOW = fsConst.O_NOFOLLOW ?? 0;
const DAY = 86_400_000;

/** Sibling files of the dispatch ledger (the ledger path itself was already validated by ledger-path.mjs). */
export const usageLedgerPath = (ledgerFile) => join(dirname(ledgerFile), USAGE_FILE_NAME);
export const usageSamplePath = (ledgerFile) => join(dirname(ledgerFile), USAGE_SAMPLE_FILE_NAME);

const num = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
const posInt = (v) => (Number.isInteger(v) && v > 0 && v <= 1e9 ? v : null);
const round = (v, d) => { const k = 10 ** d; return Math.round(v * k) / k; };

/**
 * The row as it may be written, or `null` (invalid / no measurement). Only the closed list of fields survives; anything else (a prompt, a text) is dropped.
 * @param {object} r `{ issue?, pr?, role, model, tokensIn?, tokensOut?, cacheRead?, costUsd?, pctWeek?, minutes?, estimated?, ts?, run? }`
 */
export function sanitizeRow(r) {
  if (!r || typeof r !== 'object') return null;
  const issue = posInt(r.issue); const pr = posInt(r.pr);
  if (issue === null && pr === null) return null; // a row must belong to something
  if (typeof r.role !== 'string' || !ROLE_RE.test(r.role)) return null;
  const ts = typeof r.ts === 'string' && !Number.isNaN(Date.parse(r.ts)) ? new Date(r.ts).toISOString() : null;
  if (ts === null) return null;
  const out = { issue, pr, role: r.role, model: typeof r.model === 'string' && MODEL_RE.test(r.model) ? r.model : null };
  let measured = false;
  for (const k of NUMBERS) {
    const v = num(r[k]);
    out[k] = v === null ? null : k === 'costUsd' ? round(v, 4) : k === 'pctWeek' ? round(v, 2) : k === 'minutes' ? round(v, 1) : Math.round(v);
    if (v !== null && MEASURES.includes(k)) measured = true;
  }
  if (!measured) return null; // minutes alone are not a usage measurement; a missing measurement is NOT a zero row
  out.estimated = r.estimated === true;
  out.ts = ts;
  out.run = typeof r.run === 'string' && RUN_RE.test(r.run) ? r.run : null;
  return out;
}

function openAppend(file) {
  mkdirSync(dirname(file), { recursive: true });
  return openSync(file, fsConst.O_WRONLY | fsConst.O_APPEND | fsConst.O_CREAT | NOFOLLOW, 0o640);
}

/** Appends the rows that pass `sanitizeRow` (append + fsync, one descriptor, a symlink at the path is an error). @returns {number} how many rows were written (0 = nothing, no file touched). */
export function appendUsage(file, rows) {
  const clean = (Array.isArray(rows) ? rows : [rows]).map(sanitizeRow).filter(Boolean);
  if (clean.length === 0) return 0;
  const fd = openAppend(file);
  try { writeSync(fd, `${clean.map((x) => JSON.stringify(x)).join('\n')}\n`); fsyncSync(fd); } finally { closeSync(fd); }
  return clean.length;
}

/** Rows of the file (damaged lines are skipped, rows are sanitized again); no file = []. A symlink at the path throws. */
export function readUsage(file) {
  let fd;
  try { fd = openSync(file, fsConst.O_RDONLY | NOFOLLOW); } catch (err) { if (err?.code === 'ENOENT') return []; throw err; }
  let text;
  try { text = readFileSync(fd, 'utf8'); } finally { closeSync(fd); }
  return text.split('\n').filter(Boolean).flatMap((l) => { try { const r = sanitizeRow(JSON.parse(l)); return r ? [r] : []; } catch { return []; } });
}

/** Drops the rows older than `retentionDays`; rewrites the file (tmp + fsync + rename) only when something goes. @returns {number} dropped */
export function pruneUsage(file, { now = new Date(), retentionDays = USAGE_RETENTION_DAYS } = {}) {
  const rows = readUsage(file);
  const kept = rows.filter((r) => Date.parse(r.ts) >= now.getTime() - retentionDays * DAY);
  if (kept.length === rows.length) return 0;
  const tmp = `${file}.tmp`;
  const fd = openSync(tmp, fsConst.O_WRONLY | fsConst.O_CREAT | fsConst.O_TRUNC | NOFOLLOW, 0o640);
  try { writeSync(fd, kept.map((x) => JSON.stringify(x)).join('\n') + (kept.length ? '\n' : '')); fsyncSync(fd); } finally { closeSync(fd); }
  renameSync(tmp, file);
  return rows.length - kept.length;
}

/**
 * Exact row from the JSON result of a CLI (`claude -p --output-format json`: `usage.input_tokens`, `usage.output_tokens`, `usage.cache_read_input_tokens`, `total_cost_usd`, `duration_ms`).
 * No `usage` object with a number (a CLI that reports nothing, plain text, damaged JSON) = `null`: nothing is invented. The text of the answer (`result`) is never read.
 * @param {string|object} json  @param {{ issue?: number, pr?: number, role: string, model?: string, ts?: string, run?: string }} ctx
 */
export function rowFromCliJson(json, ctx) {
  let j = json;
  if (typeof j === 'string') { try { j = JSON.parse(j); } catch { return null; } }
  const u = j && typeof j === 'object' ? j.usage : null;
  if (!u || typeof u !== 'object') return null;
  const row = {
    issue: ctx?.issue, pr: ctx?.pr, role: ctx?.role, model: ctx?.model, ts: ctx?.ts ?? new Date().toISOString(), run: ctx?.run, estimated: false,
    tokensIn: num(u.input_tokens), tokensOut: num(u.output_tokens), cacheRead: num(u.cache_read_input_tokens),
    costUsd: num(j.total_cost_usd) ?? undefined, minutes: num(j.duration_ms) === null ? undefined : j.duration_ms / 60_000,
  };
  return sanitizeRow(row);
}

/**
 * Splits a change of the weekly percentage over the runs that overlapped the window, by the minutes of the overlap (the longer run takes the bigger share).
 * A run with no overlap gets nothing (not a zero); `delta` that is not a positive number = nothing to split (a week reset or an unchanged probe is no measurement of a run).
 * @param {number|null} delta  @param {{ from: number, to: number }} win ms  @param {{ key: string, start: number, end: number }[]} runs ms
 * @returns {{ key: string, minutes: number, pctWeek: number }[]}
 */
export function splitPct(delta, win, runs) {
  if (!(typeof delta === 'number' && Number.isFinite(delta) && delta > 0) || !(win.to > win.from)) return [];
  const parts = runs.map((r) => ({ key: r.key, ms: Math.min(win.to, r.end) - Math.max(win.from, r.start) })).filter((p) => p.ms > 0);
  const total = parts.reduce((s, p) => s + p.ms, 0);
  if (total === 0) return [];
  return parts.map((p) => ({ key: p.key, minutes: round(p.ms / 60_000, 1), pctWeek: round(delta * (p.ms / total), 2) }));
}

const SESSION_VYSLEDKY_OUT = new Set(['stin', 'chyba', 'neprevzato']); // a shadow record, a failed start, a session that never took the task: nothing ran

/** The runs of the ledger as time spans: live, started, with the cap `RUN_CAP_MIN`; the end is the resolved result time (when earlier) else the cap. */
export function runsOf(entries, { capMin = RUN_CAP_MIN } = {}) {
  return (Array.isArray(entries) ? entries : []).filter((e) => e?.mode === 'live' && typeof e.key === 'string' && !SESSION_VYSLEDKY_OUT.has(e.vysledek) && Number.isInteger(e.target) && e.target > 0 && !Number.isNaN(Date.parse(e.ts)))
    .map((e) => {
      const start = Date.parse(e.ts); const cap = start + capMin * 60_000;
      const resolved = Date.parse(e.vysledekTs);
      return { key: e.key, start, end: Number.isNaN(resolved) ? cap : Math.min(cap, Math.max(resolved, start)), role: e.routine, model: e.model, druh: e.druh, target: e.target };
    });
}

/**
 * One tick of the estimate (source b). `sample` = the newest probe measurement `{ ts, pct }` (or null: no measurement = nothing happens). The previous sample is the baseline;
 * the first sample, a week reset (pct fell), the same sample again = the baseline moves and nothing is written.
 * Writes only when `live` (the shadow tick and `stav` never write). Never throws: an error is a line.
 * @returns {{ written: number, lines: string[] }}
 */
export function usageTick({ ledgerFile, sample, entries, issueOfPr = () => null, now = new Date(), live = false, capMin = RUN_CAP_MIN, lang = 'en' }) {
  const lines = [];
  if (!live || !sample || !Number.isFinite(sample.pct) || Number.isNaN(Date.parse(sample.ts))) return { written: 0, lines };
  try {
    const prev = readJsonSafe(usageSamplePath(ledgerFile));
    const prevOk = prev && Number.isFinite(prev.pct) && !Number.isNaN(Date.parse(prev.ts));
    if (prevOk && Date.parse(sample.ts) <= Date.parse(prev.ts)) return { written: 0, lines }; // the same (or an older) measurement: already counted
    writeJsonAtomic(usageSamplePath(ledgerFile), { ts: new Date(sample.ts).toISOString(), pct: sample.pct });
    if (!prevOk) return { written: 0, lines };
    const runs = runsOf(entries, { capMin });
    const shares = splitPct(sample.pct - prev.pct, { from: Date.parse(prev.ts), to: Date.parse(sample.ts) }, runs);
    const byKey = new Map(runs.map((r) => [r.key, r]));
    const rows = shares.map((s) => {
      const r = byKey.get(s.key);
      const isIssue = r.druh === 'implementator';
      return { issue: isIssue ? r.target : issueOfPr(r.target) ?? undefined, pr: isIssue ? undefined : r.target, role: r.role, model: r.model, pctWeek: s.pctWeek, minutes: s.minutes, estimated: true, ts: new Date(sample.ts).toISOString(), run: s.key };
    });
    const written = appendUsage(usageLedgerPath(ledgerFile), rows);
    pruneUsage(usageLedgerPath(ledgerFile), { now });
    if (written > 0) lines.push(t('dispatch.usage.written', { n: written, pct: round(sample.pct - prev.pct, 2), runs: shares.length }, lang));
    return { written, lines };
  } catch (err) { return { written: 0, lines: [t('dispatch.usage.failed', { why: String(err?.message ?? err).slice(0, 120) }, lang)] }; }
}

const sum = (xs) => (xs.some((x) => x !== null) ? xs.reduce((s, x) => s + (x ?? 0), 0) : null); // all unknown = unknown (null), never 0
/** `tokens` of a row = in + out (the cache read is kept apart: it is cheap and would drown the picture); null when neither is known. */
const tokensOf = (r) => (r.tokensIn === null && r.tokensOut === null ? null : (r.tokensIn ?? 0) + (r.tokensOut ?? 0));

function totals(rows) {
  const runs = new Set(rows.map((r) => r.run ?? `${r.issue}:${r.pr}:${r.role}:${r.ts}`));
  return {
    tokens: sum(rows.map(tokensOf)), cacheRead: sum(rows.map((r) => r.cacheRead)), costUsd: sum(rows.map((r) => r.costUsd)), pctWeek: sum(rows.map((r) => r.pctWeek)),
    minutes: sum(rows.map((r) => r.minutes)), runs: runs.size, estimated: rows.some((r) => r.estimated),
  };
}

/** The valid rows of the window `[from, to)` (ms or Date; null = open end). */
export function windowRows(rows, from = null, to = null) {
  const f = from === null ? -Infinity : +new Date(from); const t = to === null ? Infinity : +new Date(to);
  return (Array.isArray(rows) ? rows : []).map(sanitizeRow).filter((r) => r && Date.parse(r.ts) >= f && Date.parse(r.ts) < t);
}

/**
 * Aggregates the rows of the window `[from, to)` (ms or Date, both optional) by issue (the sum over all rounds), by role and by week.
 * A row of a PR whose issue is unknown is grouped under the PR (`pr:N`). `weekOf(ts) -> string` names the week of a row (default: ISO date of the Monday 00:00 UTC).
 */
export function aggregate(rows, { from = null, to = null, weekOf = mondayOf } = {}) {
  const inWin = windowRows(rows, from, to);
  const group = (keyOf) => { const m = new Map(); for (const r of inWin) { const k = keyOf(r); m.set(k, [...(m.get(k) ?? []), r]); } return m; };
  const list = (m, extra) => [...m].map(([key, rs]) => ({ key, ...extra(rs), ...totals(rs) }));
  return {
    total: totals(inWin), count: inWin.length,
    byIssue: list(group((r) => (r.issue !== null ? `#${r.issue}` : `pr:${r.pr}`)), (rs) => ({ issue: rs[0].issue, pr: rs[0].issue === null ? rs[0].pr : null, roles: [...new Set(rs.map((r) => r.role))].sort() })),
    byRole: list(group((r) => r.role), () => ({})),
    byWeek: list(group((r) => weekOf(r.ts)), () => ({})).sort((a, b) => a.key.localeCompare(b.key)),
  };
}

/** Monday 00:00 UTC of the week of `ts`, as a date string (the default grouping of `aggregate`; the Pulpit counts from the real weekly reset instead). */
export function mondayOf(ts) {
  const d = new Date(ts); const k = (d.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - k)).toISOString().slice(0, 10);
}

/** The metric all rows of a ranking are compared by: the one the most rows carry (ties: cost, percentage, tokens). Units are never mixed in one ranking. */
export function rankMetric(rows) {
  const count = { costUsd: 0, pctWeek: 0, tokens: 0 };
  for (const r of rows) { if (r.costUsd != null) count.costUsd += 1; if (r.pctWeek != null) count.pctWeek += 1; if ((r.tokensIn ?? null) !== null || (r.tokensOut ?? null) !== null) count.tokens += 1; }
  const best = ['costUsd', 'pctWeek', 'tokens'].reduce((a, k) => (count[k] > count[a] ? k : a), 'costUsd');
  return count[best] > 0 ? best : null;
}

/** The `n` most expensive issues of the window by `rankMetric` (an issue without that metric is not ranked, never ranked as zero). @returns {{ metric: string|null, items: object[] }} */
export function topIssues(rows, { n = TOP_DEFAULT, from = null, to = null } = {}) {
  const inWin = windowRows(rows, from, to);
  const agg = aggregate(inWin);
  const metric = rankMetric(inWin);
  if (metric === null) return { metric: null, items: [] };
  const items = agg.byIssue.filter((i) => i[metric] !== null).sort((a, b) => b[metric] - a[metric] || a.key.localeCompare(b.key)).slice(0, n);
  return { metric, items };
}

// ── T23c (#431): a budget per task - the Dispatcher starts no further round of an issue over the limit ───────────────────────────────────────────────────────────────
// POUCENI(#431): a task that keeps failing (STOP -> fix -> again) burned tens of percent of the week with nobody stopping it. The limit is the sum of `pctWeek` of the ledger rows
// of the issue (estimate rows count, the message says "estimate") and the number of runs (Implementer + Fixer). Tests: __tests__/token-budget.test.mjs.
// Fail open ONLY where nothing was measured (no rows = null = no stop); an invalid CONFIG fails closed (validateTokenBudget throws, the caller blocks everything).
export const BUDGET_DEFAULTS = Object.freeze({ perIssuePct: 6, maxRounds: 3 });
/** The range of `budgetPct:` in the header of an issue (whole % of the week). */
export const BUDGET_PCT_RANGE = Object.freeze({ min: 1, max: 30 });
/** Every comment of the budget step starts with this; the limits it was written for follow (`pct=6 rounds=3`) so the same stop is never written twice. */
export const BUDGET_MARK = '<!-- teamwain-budget v1';
const RAISE_RE = /^\s*(?:pokračuj|pokracuj|continue|weiter)\s*\+\s*(\d{1,2})\s*%?\s*$/iu;
const ROUND_DRUHY = new Set(['implementator', 'opravar']);

/** The validated budget section (defaults for a missing one); anything else than numbers in range throws (fail closed). */
export function validateTokenBudget(tb) {
  const b = { ...BUDGET_DEFAULTS, ...(tb === undefined ? {} : tb) };
  if (tb !== undefined && (tb === null || typeof tb !== 'object' || Array.isArray(tb))) throw new Error('tokenBudget must be an object');
  if (!(typeof b.perIssuePct === 'number' && Number.isFinite(b.perIssuePct) && b.perIssuePct > 0 && b.perIssuePct <= 100)) throw new Error('tokenBudget.perIssuePct must be a number in (0, 100]');
  if (!(Number.isInteger(b.maxRounds) && b.maxRounds >= 1 && b.maxRounds <= 50)) throw new Error('tokenBudget.maxRounds must be a whole number 1-50');
  return b;
}

/** `budgetPct:` of the header overrides the project value when it is a whole number in range; anything else is ignored here (validateMeta reports it). */
export const budgetLimits = (tb, meta) => {
  const b = validateTokenBudget(tb);
  const own = meta?.budgetPct;
  return { perIssuePct: Number.isInteger(own) && own >= BUDGET_PCT_RANGE.min && own <= BUDGET_PCT_RANGE.max ? own : b.perIssuePct, maxRounds: b.maxRounds };
};

/** Percent of the week of the issue so far: the sum of its rows that carry `pctWeek`; none = `null` (not measured, never 0). */
export function spendOf(rows, issue) {
  const mine = (Array.isArray(rows) ? rows : []).map(sanitizeRow).filter((r) => r && r.issue === issue && r.pctWeek !== null);
  return mine.length === 0 ? { pct: null, estimated: false } : { pct: round(mine.reduce((s, r) => s + r.pctWeek, 0), 2), estimated: mine.some((r) => r.estimated) };
}

/** Live runs of the Implementer and the Fixer of the issue (a Fixer run belongs to the issue its PR refers to: `issueOfPr`). Shadow records and failed starts do not count (runsOf). */
export const roundsOf = (entries, issue, issueOfPr = () => null) => new Set(runsOf(entries).filter((r) => ROUND_DRUHY.has(r.druh) && (r.druh === 'implementator' ? r.target : issueOfPr(r.target)) === issue).map((r) => r.key)).size;

/**
 * The raises written by people in the comments of the issue. A stop comment (`BUDGET_MARK`) opens ONE answer: the first `pokračuj +N %` (cs / en `continue` / de `weiter`) of a trusted actor
 * (`actors` = trust.actors, never a bot) after it adds N % and one more round; later answers wait for the next stop comment. A stranger's answer counts for nothing.
 * @returns {{ pct: number, rounds: number, sig: string|null }} `sig` = the limits written in the newest stop comment (null = none yet)
 */
export function raiseOf(comments, actors) {
  let open = false; let pct = 0; let rounds = 0; let sig = null;
  for (const c of Array.isArray(comments) ? comments : []) {
    const body = String(c?.body ?? '').replace(/\r\n?/g, '\n');
    if (body.startsWith(BUDGET_MARK)) { open = true; sig = /^<!-- teamwain-budget v1 (pct=[\d.]+ rounds=\d+)/.exec(body)?.[1] ?? ''; continue; }
    const m = open ? RAISE_RE.exec(body) : null;
    if (m && Number(m[1]) >= 1 && Array.isArray(actors) && actors.includes(c?.user?.login) && c?.user?.type !== 'Bot') { pct += Number(m[1]); rounds += 1; open = false; }
  }
  return { pct, rounds, sig };
}

/**
 * The verdict for one issue: `{ stop, why, spent, estimated, limit, rounds, maxRounds }`. `why` = 'pct' | 'rounds' | null (both over: 'pct').
 * `over` over the percentage = spent > limit; over the rounds = the next run would be run number maxRounds + 1 (rounds >= maxRounds). A missing measurement never stops by the percentage.
 */
export function budgetVerdict({ issue, meta, budget, rows, entries, issueOfPr, raise = { pct: 0, rounds: 0 } }) {
  const lim = budgetLimits(budget, meta);
  const spent = spendOf(rows, issue); const rounds = roundsOf(entries, issue, issueOfPr);
  const limit = round(lim.perIssuePct + raise.pct, 2); const maxRounds = lim.maxRounds + raise.rounds;
  const overPct = spent.pct !== null && spent.pct > limit; const overRounds = rounds >= maxRounds;
  return { stop: overPct || overRounds, why: overPct ? 'pct' : overRounds ? 'rounds' : null, spent: spent.pct, estimated: spent.estimated, limit, rounds, maxRounds };
}

/** The text of a verdict for people: the why, the numbers, "estimate" when the spend is an estimate. `vars` for `dispatch.budget.comment` / `.note`. */
export function budgetVars(n, v, lang = 'en') {
  const estimate = v.estimated ? t('dispatch.budget.estimate', {}, lang) : '';
  return { n, why: t(`dispatch.budget.why.${v.why}`, {}, lang), spent: v.spent === null ? t('dispatch.budget.unknown', {}, lang) : v.spent, estimate, limit: v.limit, rounds: v.rounds, maxRounds: v.maxRounds };
}
/** The note of `stav` about an issue the budget stopped (`kind: 'rozpocet'`). A config stop (`why: 'config'`) carries its own line from the step. */
export const budgetNote = (n, v, lang = 'en') => ({ kind: 'rozpocet', target: n, text: v.why === 'config' ? t('dispatch.budget.config', { why: v.error ?? '?' }, lang) : t('dispatch.budget.note', budgetVars(n, v, lang), lang) });
