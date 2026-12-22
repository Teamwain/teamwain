// Ported from <upstream> scripts/ops/lib/dispatch-work.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md), split by candidate kind (350 lines per file); port changes (T2l2) are listed in docs/rozhodnuti/T2l2-vyber-prace.md
// Port change (T2l2): the owner (OWNER_LOGIN upstream) = `actors` (trust.actors, `ctx.actors`; else the project's trust.actors; empty = nobody = nothing starts); every project path / label is read from the work queue / dispatch data.
import { parseMeta } from '#core/queue/prompt-issue.mjs';
import { parseRefs } from '#core/train/touches-scope.mjs';
import { adaptiveCaps, throughputOf, unitsPerSession } from './adaptive-cap.mjs';
import { reviewsForHead } from './head-facts.mjs';
import { chatCandidates } from './dispatch-chat.mjs';
import { revizeCandidates } from './dispatch-revize.mjs';
import { zadavatelCandidates } from './dispatch-zadavatel.mjs';
import { poradceCandidates } from './dispatch-poradce.mjs';
import { implementatorCandidates } from './dispatch-implementator.mjs';
import { recenzentCandidates } from './dispatch-recenzent.mjs';
import { opravarCandidates, dorovnaniCandidates } from './dispatch-opravar.mjs';
import { requesterOf } from './per-person.mjs';
import { budgetNote } from './usage-ledger.mjs';
import { actorsOf, hasFreshReport, ignoredPr, labelsOf, sessionBotsOf } from './work-shared.mjs';

// Everything the other modules of the Dispatcher import from "dispatch-work" stays importable from here (as upstream).
export { gateWorthy, implementatorCandidates } from './dispatch-implementator.mjs';
export { recenzentCandidates } from './dispatch-recenzent.mjs';
export { opravarCandidates, dorovnaniCandidates, secondAttemptOf } from './dispatch-opravar.mjs';
export { DOCS_VERIFY_PREFIX, WAIT_OPUS_MARK, docsOnlyFiles, docsVerifyDone, hasChatOk, hasFreshReport, ignoredPr, sharedBoth, waitOpusFor } from './work-shared.mjs';

/** Kapitán neběžel > staleHours a přitom čeká PR ready-to-ship → poznámka pro `stav` (náhradní kapitán se nedělá, #938). */
export function captainNote(snap, cfg) {
  const ready = snap.captain?.readyCount ?? 0;
  if (ready === 0) return null;
  const last = Date.parse(snap.captain?.lastRunAt ?? '');
  const ageH = Number.isFinite(last) ? (snap.now.getTime() - last) / 3_600_000 : Infinity;
  if (ageH <= cfg.captain.staleHours) return null;
  return { kind: 'kapitan', target: 0, text: `kapitán neběžel ${Number.isFinite(ageH) ? `${ageH.toFixed(1)} h` : '(žádný běh)'}, a přitom čeká ${ready} PR ready-to-ship` };
}

/**
 * DISPECER-PLOVOUCI-STROP (#1246): stropy souběhu { impl, helpers, reason } jednou za tick. Zásobník = PR ready-to-ship + PR s REPORTem bez recenze,
 * propustnost = PR sloučená za 6 h / 6 (`recentPrs[].merged_at`). `/strop N` (wq.limits.stropBot) je ruční horní mez. Vypnuto = dnešní pevné stropy.
 */
export function planCaps(snap, { cfg, wq, watch, entries = [], repair, train, actors: given, sessionBots: givenBots }) {
  const actors = actorsOf({ actors: given });
  const sessionBots = sessionBotsOf({ sessionBots: givenBots });
  const fixed = { impl: wq.limits.maxParallelSessions, helpers: cfg.tick?.maxParallelHelpers };
  if (cfg.adaptive?.enabled !== true) return { ...fixed, reason: null };
  const mark = repair?.recenzent?.reportMark;
  const backlog = (snap.prs ?? []).filter((p) => !ignoredPr(p, repair, snap.repo) && parseRefs(p.body).length > 0
    && (labelsOf(p).includes(train?.labels?.ready) || (p.draft && !hasReview(p, actors) && hasFreshReport(p, mark, actors, sessionBots)))).length;
  const manual = wq.limits.stropBot === true ? wq.limits.maxParallelSessions : null; // #1780: tempo z control.json nese wq.limits.tempo (withStrop)
  return adaptiveCaps({ watch, backlog, throughput: throughputOf(snap.recentPrs, snap.now), cfg, fixed, manual, now: snap.now, unitsPerSession: unitsPerSession(entries, snap.now, cfg.tokenWatch), tempo: wq.limits.tempo ?? null });
}
const hasReview = (p, actors) => reviewsForHead(p, actors).length > 0;

/** Priorita issue z `Refs #N` PR (nejnižší číslo = nejdůležitější); chybí = 3. Jen pořadí pomocníků — implementátor beze změny. */
const HELPER_DRUHY = new Set(['recenzent', 'opravar', 'dorovnani', 'chat']);
function withIssuePriority(c, snap, wq) {
  if (!HELPER_DRUHY.has(c.druh)) return c;
  const nums = c.druh === 'chat' ? (c.prs ?? [c.target]) : [c.target];
  const refs = nums.flatMap((n) => parseRefs((snap.prs ?? []).find((p) => p.number === n)?.body ?? ''));
  const prios = refs.map((r) => Number(parseMeta((snap.issues ?? []).find((i) => i.number === r)?.body, wq).meta?.priority)).filter(Number.isFinite);
  const who = refs.map((r) => requesterOf((snap.issues ?? []).find((i) => i.number === r))).find(Boolean); // T8i: the requester of the task the PR refers to (ledger, `teamwain team`)
  return { ...c, issuePriority: prios.length ? Math.min(...prios) : 3, ...(who && !c.zadavatel ? { zadavatel: who } : {}) };
}
const byOrder = (a, b) => a.priority - b.priority || (a.issuePriority !== undefined && b.issuePriority !== undefined ? a.issuePriority - b.issuePriority : 0);

/** Všichni kandidáti (pořadí: opravy a dorovnání, recenze, implementace) + poznámky. Klíč = `<druh>:<cíl>:<sha | sha:podnět | body-sha256>`. */
export function selectWork(snap, ctx0) {
  const ctx = { ...ctx0, actors: actorsOf(ctx0), sessionBots: sessionBotsOf(ctx0) };
  const parts = [opravarCandidates(snap, ctx), dorovnaniCandidates(snap, ctx), recenzentCandidates(snap, ctx), implementatorCandidates(snap, ctx), chatCandidates(snap, ctx), revizeCandidates(snap, ctx), zadavatelCandidates(snap, ctx), poradceCandidates(snap, ctx)];
  const stops = snap.budgetStops;
  // T23c (#431): a Fixer run for a PR whose issue (Refs) the budget stopped does not start (the Implementer is stopped at the source, dispatch-implementator); the review of the PR goes on.
  const stopOf = (c) => (c.druh === 'opravar' ? parseRefs((snap.prs ?? []).find((p) => p.number === c.target)?.body).find((n) => stops.has(n)) : undefined);
  const budgetNotes = [];
  const kept = stops?.size ? parts.flatMap((p) => p.candidates).filter((c) => { const n = stopOf(c); if (n !== undefined) budgetNotes.push(budgetNote(n, stops.get(n), ctx.cfg?.language)); return n === undefined; }) : parts.flatMap((p) => p.candidates);
  const candidates = kept.map((c) => withIssuePriority({ ...c, key: `${c.druh}:${c.target}:${c.keyPart}` }, snap, ctx.wq)).sort(byOrder);
  const notes = [...parts.flatMap((p) => p.notes), ...budgetNotes];
  const cap = captainNote(snap, ctx.cfg);
  if (cap) notes.push(cap);
  return { candidates, notes };
}
