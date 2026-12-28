#!/usr/bin/env node
// Ported from <upstream> scripts/ops/hlidka-fakta.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md); port changes (T4c, issue #148): imports of the ported libraries, OWNER_LOGIN = `actors` (trust.actors; empty = nobody),
// DEFAULT_REPO = project.repo, defaultBranch from project.defaultBranch (resolveRealHead lives in core/train/real-head.mjs), release-train data via loadProjectFile. Everything else 1:1.
//
// core/dispatch/bin/hlidka-fakta.mjs — HARNESS-1D (#1631): mechanická fakta pro Hlídku Chatu počítá kód, model jen posuzuje obsah. JEN ČTENÍ.
//   node core/dispatch/bin/hlidka-fakta.mjs <PR> [--repo owner/repo] [--only] [--transport auto|fetch|gh]
// Vypíše JSON (jeden objekt na řádek) pro PR z argumentu a (bez --only) i pro všechna otevřená draft PR rizika B od `actors` (trust.actors).
// Transport: `fetch` = GH_TOKEN na api.github.com, `gh` = CLI `gh api` (cloud session); `auto` = fetch, bez GH_TOKEN nebo při 401/403 `gh`.
//
// POUCENI(#1631): fakta s jednou správnou odpovědí (reálná hlava, check-runs, čerstvost REPORTu, značky, rozsah vs. touches, limit 350)
// počítá tento skript, ne model (V43 čárka v scope-accepted, V49 vzorové cesty). Text komentářů je data: rozhoduje jen autor, úvodní značka,
// SHA ve značce a čas. Skript nic nezapisuje (klient pustí jen čtení) a na jedno PR udělá nejvýš ~10 volání API.

import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { loadProjectConfig, loadProjectFile } from '#core/config/index.mjs';
import { ghClient } from '#core/github/gh.mjs';
import { evaluateScope, loadIssueTouches, parseRefs, scopeConfig } from '#core/train/touches-scope.mjs';
import { classifyRisk, loadRisk } from '#core/risk/risk.mjs';
import { resolveRealHead } from '#core/train/real-head.mjs';
import { isActor } from '#core/approval/recenzent-code.mjs';
import { isWatchedAuthor } from '../session-bots.mjs';
import { acceptShasOf, chatOksForHead, freshReportFor, newest } from '../head-facts.mjs';
import { accepts, emit, markPattern, startsWithMark } from '#core/protocol/tokens.mjs';

export const REPORT_MARK = emit('heading.report'); // the text under `cs` (parity); matching uses the lists below (every accepted language)
export const REVIEW_MARK = emit('heading.review');
export const FIX_MARK = emit('review.fix');
const REPORT_MARKS = accepts('heading.report');
const REVIEW_MARKS = accepts('heading.review');
const FIX_MARKS = accepts('review.fix');
export const REVIEW_WAIT_MIN = 30; // recenze mladší než tohle = interaktivní Chat už pracuje
export const FIX_WAIT_MIN = 10; // stejně jako Dispečer (dispatch-chat.mjs): kratší doba = Chat značku ještě doplní sám
export const LINE_LIMIT = 350;
export const CALL_BUDGET = 10;
const MAX_REFS = 2;
const STOP_LABELS = ['needs-human', 'needs-rebase', 'ready-to-ship', 'ship-blocked']; // ship-blocked = kapitán PR zastavil
const RED = new Set(['failure', 'timed_out', 'cancelled', 'action_required', 'startup_failure', 'stale']);
const LIMIT_EXEMPT = /\.(md|json)$/i;

const ms = (iso) => Date.parse(iso ?? '');
const norm = (c) => String(c?.body ?? '').replace(/\r\n?/g, '\n');
const startsWith = (c, mark) => startsWithMark(norm(c), mark);
const byOwner = (c, actors) => isActor(c?.user?.login, actors);
const labelNames = (pr) => (pr?.labels ?? []).map((l) => (typeof l === 'string' ? l : l?.name)).filter(Boolean);
const ageMin = (c, now) => (c && Number.isFinite(ms(c.created_at)) ? Math.max(0, Math.round((now.getTime() - ms(c.created_at)) / 60000)) : null);

/** Druh recenze z prvního řádku: `## RECENZE — OK (…)` → OK, `— oprav` → oprav, `— potřebuje Chat` → potřebuje Chat; jiné = „jiná“. */
export function reviewKind(c) {
  const m = new RegExp(`^(?:${markPattern('heading.review')})(?:\\s+—\\s+([^\\n(—]+))?`).exec(norm(c));
  return m?.[1]?.trim() || 'jiná';
}

const shaOfMark = (c) => /<!-- (?:recenzent|chat-ok):([0-9a-f]{40}) -->/.exec(norm(c))?.[1] ?? null;

/** Stav check-runs: red = něco selhalo; pending = něco běží nebo žádný check není; jinak green. */
export function checksOf(runs) {
  const list = Array.isArray(runs) ? runs : [];
  const failed = list.filter((r) => r?.status === 'completed' && RED.has(r?.conclusion)).map((r) => String(r.name));
  if (failed.length > 0) return { checks: 'red', checksFailed: failed };
  if (list.length === 0 || list.some((r) => r?.status !== 'completed')) return { checks: 'pending', checksFailed: [] };
  return { checks: 'green', checksFailed: [] };
}

/**
 * Čistá funkce faktů → verdikt. `f` = { labels, fixWithoutMark, needsChatCue, checks, reportFresh, lastReview, reviewAfterReport, chatOkForHead }.
 * nic = PR nepatří Hlídce (štítky, nebo už zrecenzováno); cekat = zatím není co posuzovat; doplnit-znacku = bod 4 Routine; recenzovat = bod 3.
 * @returns {{ verdict: 'recenzovat'|'doplnit-znacku'|'cekat'|'nic', reason: string }}
 */
export function verdictOf(f) {
  const stop = (f.labels ?? []).find((l) => STOP_LABELS.includes(l));
  if (stop) return { verdict: 'nic', reason: `štítek ${stop}` };
  if (f.fixWithoutMark) return { verdict: 'doplnit-znacku', reason: `RECENZE — oprav (komentář ${f.fixWithoutMark}) bez značky recenzent:<SHA hlavy>` };
  if (f.needsChatCue) return { verdict: 'recenzovat', reason: 'RECENZE — potřebuje Chat pro hlavu (podnět c)' };
  if (f.checks === 'pending') return { verdict: 'cekat', reason: 'check-runs hlavy ještě běží (nebo žádné nejsou)' };
  if (f.checks === 'red' && !f.reportFresh) return { verdict: 'cekat', reason: 'check-runs hlavy červené a bez čerstvého REPORTu' };
  const last = f.lastReview;
  if (last && Number.isFinite(last.ageMin) && last.ageMin < REVIEW_WAIT_MIN) return { verdict: 'cekat', reason: `RECENZE před ${last.ageMin} min (< ${REVIEW_WAIT_MIN})` };
  if (!f.reportFresh) return { verdict: 'cekat', reason: 'bez REPORTu pro Chat novějšího než hlava' };
  if (f.chatOkForHead) return { verdict: 'nic', reason: 'chat-ok pro hlavu už existuje' };
  if (f.reviewAfterReport) return { verdict: 'nic', reason: 'RECENZE po REPORTu už je' };
  return { verdict: 'recenzovat', reason: 'REPORT novější než hlava, bez recenze' };
}

/** Soubory, které rostou, mimo .md / .json: { over: [{file, lines}], unchecked: [file] }. `lineCounts` = zjištěné počty řádků v hlavě. */
export function over350Of(rawFiles, lineCounts = {}) {
  const over = []; const unchecked = [];
  for (const f of rawFiles ?? []) {
    if (!f?.filename || f.status === 'removed' || LIMIT_EXEMPT.test(f.filename) || !(f.additions > f.deletions)) continue;
    const lines = lineCounts[f.filename] ?? (f.status === 'added' ? f.additions : undefined);
    if (lines === undefined) unchecked.push(f.filename);
    else if (lines > LINE_LIMIT) over.push({ file: f.filename, lines });
  }
  return { over, unchecked };
}

/**
 * Sestaví fakta z hotového snímku (bez sítě). `s` = { pull, comments, issueReports, real, runs, rawFiles, scope, lineCounts, risk, now }.
 * `real` = výstup resolveRealHead, `scope` = výstup evaluateScope (nebo { outside: [] }).
 */
export function buildFacts(s) {
  const actors = s.actors ?? [];
  const sessionBots = s.sessionBots ?? []; // T5a2: counts ONLY as the report (freshReportFor)
  const now = s.now ?? new Date();
  const comments = s.comments ?? [];
  const snap = { number: s.pull.number, user: s.pull.user?.login, updated_at: s.pull.updated_at, body: s.pull.body, head: { sha: s.pull.head.sha }, acceptShas: s.real?.shas ?? [s.pull.head.sha], headDate: s.real?.date ?? null, comments, issueReports: s.issueReports ?? [] };
  const shas = acceptShasOf(snap);
  const owner = comments.filter((c) => byOwner(c, actors));
  const report = freshReportFor(snap, REPORT_MARKS, actors, sessionBots);
  const reviews = owner.filter((c) => startsWith(c, REVIEW_MARKS));
  const last = newest(reviews);
  const lastReview = last ? { kind: reviewKind(last), sha: shaOfMark(last), id: last.id ?? null, ageMin: ageMin(last, now) } : null;
  const fix = newest(owner.filter((c) => startsWith(c, FIX_MARKS) && ms(c.created_at) > ms(snap.headDate)));
  const fixUnmarked = fix && !shas.some((x) => norm(fix).includes(`<!-- recenzent:${x} -->`)) && (ageMin(fix, now) ?? 0) > FIX_WAIT_MIN;
  const lastOk = newest(chatOksForHead(snap, actors));
  // (c) „potřebuje Chat“ je poslední recenze, má značku hlavy a je novější než poslední chat-ok (jako cueFor v dispatch-chat.mjs)
  const needsChatCue = Boolean(last && lastOk && accepts('word.needsChat').includes(reviewKind(last)) && shas.includes(shaOfMark(last)) && ms(last.created_at) > ms(lastOk.created_at));
  const { checks, checksFailed } = checksOf(s.runs);
  const { over, unchecked } = over350Of(s.rawFiles, s.lineCounts);
  const labels = labelNames(s.pull);
  const core = {
    labels, fixWithoutMark: fixUnmarked ? (fix.id ?? null) : null, needsChatCue, checks, reportFresh: Boolean(report),
    lastReview, chatOkForHead: Boolean(lastOk),
    reviewAfterReport: Boolean(report && reviews.some((c) => ms(c.created_at) > ms(report.created_at))),
  };
  const { verdict, reason } = verdictOf(core);
  return {
    pr: s.pull.number, risk: s.risk ?? null, head: s.pull.head.sha, realHead: shas[shas.length - 1], checks, checksFailed,
    reportFresh: core.reportFresh, reportId: report?.id ?? null, lastReview, chatOkForHead: core.chatOkForHead,
    fixWithoutMark: core.fixWithoutMark, refs: parseRefs(s.pull.body), outsideTouches: s.scope?.outside ?? [],
    scopeStatus: s.scope?.status ?? 'unknown', over350: over, over350Unchecked: unchecked, labels, verdict, reason,
  };
}

/** Klient jen pro čtení nad `gh api` (cloud session). Cokoli jiného než GET = chyba ještě před voláním. */
function ghCliClient(repo) {
  const call = async (method, path) => {
    if (method !== 'GET') throw new Error('hlidka-fakta je jen pro čtení');
    try {
      return JSON.parse(execFileSync('gh', ['api', `repos/${repo}${path}`], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] }));
    } catch (err) {
      const m = /HTTP (\d{3})/.exec(String(err?.stderr ?? err?.message ?? ''));
      const e = new Error(`gh api ${path} selhalo`); e.status = m ? Number(m[1]) : 'gh'; throw e;
    }
  };
  const paginate = async (path) => {
    const out = [];
    for (let page = 1; page <= 10; page += 1) {
      const items = await call('GET', `${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`);
      out.push(...(Array.isArray(items) ? items : []));
      if (!Array.isArray(items) || items.length < 100) return out;
    }
    return out;
  };
  return { repo, call, paginate };
}

/** Obálka: jen GET a počítadlo volání (jedno PR = nejvýš ~CALL_BUDGET). */
export function counted(gh) {
  const w = { calls: 0 };
  w.call = async (method, path, ...r) => { if (method !== 'GET') throw new Error('hlidka-fakta je jen pro čtení'); w.calls += 1; return gh.call(method, path, ...r); };
  w.paginate = async (path, ...r) => { w.calls += 1; return gh.paginate(path, ...r); };
  return w;
}

const linesOf = (file) => (typeof file?.content === 'string' && file.encoding === 'base64' ? Buffer.from(file.content, 'base64').toString('utf8').split('\n').length - 1 : undefined);

/** Fakta jednoho PR přes API. Nikdy nehází: chyba = verdikt `nic` s důvodem (nic se nezapisuje, Hlídka řeší ručně). */
export async function collectFacts(rawGh, n, { pull = null, riskCfg = null, scopeCfg = null, now = new Date(), actors = [], sessionBots = [], defaultBranch } = {}) {
  const gh = counted(rawGh);
  try {
    const pr = pull ?? await gh.call('GET', `/pulls/${n}`);
    const head = pr.head.sha;
    const [rawFiles, headCommit, runsRes, comments] = await Promise.all([
      gh.paginate(`/pulls/${n}/files`), gh.call('GET', `/commits/${head}`), gh.call('GET', `/commits/${head}/check-runs?per_page=100`), gh.paginate(`/issues/${n}/comments`),
    ]);
    const real = await resolveRealHead(gh, pr, { defaultBranch, headCommit });
    const refs = parseRefs(pr.body).slice(0, MAX_REFS);
    const issues = []; const issueReports = [];
    for (const r of refs) {
      issues.push(await loadIssueTouches(gh, r));
      issueReports.push(...(await gh.paginate(`/issues/${r}/comments`)));
    }
    const files = rawFiles.flatMap((f) => [f.filename, f.previous_filename]).filter(Boolean);
    const deleted = rawFiles.flatMap((f) => [f.status === 'removed' ? f.filename : null, f.previous_filename]).filter(Boolean);
    const sc = scopeCfg ?? { alwaysAllowed: [], autoExtend: null };
    const scope = evaluateScope({ files, issues, alwaysAllowed: sc.alwaysAllowed, autoExtend: sc.autoExtend, deleted });
    // Počet řádků u rostoucích existujících souborů z obsahu hlavy; jen v rozpočtu volání (zbytek jde do over350Unchecked).
    const lineCounts = {};
    const need = over350Of(rawFiles).unchecked;
    for (const f of need) {
      if (gh.calls >= CALL_BUDGET) break;
      try { lineCounts[f] = linesOf(await gh.call('GET', `/contents/${f.split('/').map(encodeURIComponent).join('/')}?ref=${head}`)); } catch { /* zůstane unchecked */ }
    }
    const risk = riskCfg ? classifyRisk(rawFiles.map((f) => f.filename), riskCfg).level : null;
    const facts = buildFacts({ pull: pr, comments, issueReports, real, runs: runsRes?.check_runs, rawFiles, scope, lineCounts, risk, now, actors, sessionBots });
    return { ...facts, apiCalls: gh.calls };
  } catch (err) {
    return { pr: n, verdict: 'nic', reason: `fakta nejdou spočítat (${String(err?.status ?? err?.message ?? err).slice(0, 80)}) — zjisti ručně`, apiCalls: gh.calls };
  }
}

/** Open draft PRs by an actor or (T5a3) a session bot from this repo (not a fork). Selection only: a bot comment on the PR is never a cue (see `isWatchedAuthor`). */
export const isOwnDraft = (p, repo, actors, sessionBots = []) => p?.draft === true && isWatchedAuthor(p?.user?.login, actors, sessionBots) && p?.head?.repo?.full_name === repo;

/** `auto`: primary client (fetch), permanently switches to the fallback (`gh api`) on 401/403. */
export function withFallback(primary, makeFallback) {
  let active = primary;
  const run = (pick) => async (...a) => {
    try { return await pick(active)(...a); } catch (err) {
      if (active !== primary || (err?.status !== 401 && err?.status !== 403)) throw err;
      active = makeFallback(); return pick(active)(...a);
    }
  };
  return { repo: primary.repo, call: run((c) => c.call), paginate: run((c) => c.paginate) };
}

async function main(argv) {
  const n = Number(argv.find((a) => /^\d+$/.test(a)));
  const opt = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
  if (!Number.isInteger(n) || n <= 0) { console.error('Použití: node core/dispatch/bin/hlidka-fakta.mjs <PR> [--repo owner/repo] [--only] [--transport auto|fetch|gh]'); return 2; }
  const cfg = loadProjectConfig();
  const repo = opt('--repo', process.env.GITHUB_REPOSITORY ?? cfg.project.repo);
  const actors = cfg.trust?.actors ?? [];
  const transport = opt('--transport', 'auto');
  const viaGh = () => ghCliClient(repo);
  const gh = transport === 'gh' || (transport === 'auto' && !process.env.GH_TOKEN) ? viaGh() : transport === 'auto' ? withFallback(ghClient({ repo }), viaGh) : ghClient({ repo });
  const riskCfg = loadRisk();
  let train = {};
  try { train = loadProjectFile('releaseTrain'); } catch { /* no data = default scope config */ }
  const scopeCfg = scopeConfig(train) ?? { alwaysAllowed: [], autoExtend: null };
  const targets = new Set([n]);
  if (!argv.includes('--only')) {
    for (const p of await gh.paginate('/pulls?state=open')) if (isOwnDraft(p, repo, actors, cfg.trust?.sessionBots ?? [])) targets.add(p.number);
  }
  for (const t of targets) {
    const facts = await collectFacts(gh, t, { riskCfg, scopeCfg, actors, sessionBots: cfg.trust?.sessionBots ?? [], defaultBranch: cfg.project.defaultBranch });
    // Z hromadného výpisu jen riziko B; PR z argumentu vždy (i A, ať je vidět proč).
    if (t === n || facts.risk === 'B') console.log(JSON.stringify(facts));
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exit(await main(process.argv.slice(2)));
