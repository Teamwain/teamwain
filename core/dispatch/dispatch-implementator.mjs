// Ported from <upstream> scripts/ops/lib/dispatch-work.mjs @ adc4f4b7d587f9ad49330146a7f6c59332001cf9 (UPSTREAM.md), split by candidate kind (350 lines per file); port changes (T2l2) are listed in docs/rozhodnuti/T2l2-vyber-prace.md
// Port change (T2l3): the model literals ('opus' / 'sonnet') are the tiers `large` / `medium` of the project (`dispatch.models`, passed as `models` or read from `ctx.cfg.models` / `wq.modelTiers`); defaults = the upstream models.
// Port change (T2l2): the owner (OWNER_LOGIN upstream) = `actors` (trust.actors, `ctx.actors`; else the project's trust.actors; empty = nobody = nothing starts); every project path / label is read from the work queue / dispatch data.
import { dayClaimProblems, forbiddenTouches, opusOnlyPatterns, sharedBoth } from '#core/queue/day-claim.mjs';
import { pickDayClaim, pickRows } from './unblock-score.mjs'; // DIRIGENT-1: selection with the score of dependents
import { inFlight, keyBlocked } from './dispatch-ledger.mjs';
import { parseMeta, runnable } from '#core/queue/prompt-issue.mjs';
import { lockNote } from './dispatch-review-scope.mjs';
import { gateByStage } from './token-watch.mjs';
import { modelsOf } from './dispatch-model.mjs';
import { canonicalModel } from './model-tier.mjs';
import { touchesCollide } from '#core/risk/risk.mjs';
import { bodySha256 } from '#core/queue/night-claim.mjs';
import { parseRefs } from '#core/train/touches-scope.mjs';
import { tierOf } from './model-tier.mjs';
import { actorsOf, labelsOf } from './work-shared.mjs';
import { WAITING_LABEL } from '#core/human/constants.mjs';
import { t } from '#core/i18n/index.mjs';
import { perPersonCap, personLoad, requesterOf } from './per-person.mjs';
import { budgetNote } from './usage-ledger.mjs';

/**
 * Má smysl počítat bránu validátoru (API) pro issue? (#1003) Jen když mu nebrání nic jiného: runnable (štítky, platnost, závislost,
 * kolize s běžícím, strop souběhu), vlastní / kolizní otevřené PR (jako implementatorCandidates) a stupeň Hlídače (gateByStage s Opusem).
 * Čistá funkce. Vynechané issue zůstane bez brány = nespustí se (fail closed), jen šetří volání API.
 */
export function gateWorthy(issue, snap, { wq, stage = '🟢', paths = [], releaseLabels, models = modelsOf(null, wq) } = {}) {
  const issues = snap.issues ?? [];
  const metaOf = (i) => parseMeta(i.body, wq).meta ?? {};
  const running = issues.filter((i) => labelsOf(i).includes(wq.labels.state.bezi)).map((i) => ({ number: i.number, touches: metaOf(i).touches ?? [], shared: metaOf(i).shared ?? [] }));
  const base = { number: issue.number, state: issue.state, labels: labelsOf(issue), body: issue.body };
  if (runnable(base, { closedOrMerged: snap.closedOrMerged ?? new Set(), running, now: snap.now, night: false }, wq).reasons.length > 0) return false;
  const meta = metaOf(issue);
  const byNumber = new Map(issues.map((i) => [i.number, i]));
  const refs = (snap.prs ?? []).flatMap((p) => parseRefs(p.body));
  if (refs.includes(issue.number)) return false;
  if (refs.some((n) => { if (n === issue.number || !byNumber.has(n)) return false; const o = metaOf(byNumber.get(n)); const both = sharedBoth(meta.shared ?? [], o.shared ?? []); return touchesCollide(meta.touches ?? [], o.touches ?? [], { sharedA: both, sharedB: both }).length > 0; })) return false;
  const only = opusOnlyPatterns(wq);
  const forbidden = !only || forbiddenTouches(meta.touches ?? [], only).length > 0;
  const c = { druh: 'implementator', forbidden, touches: meta.touches ?? [], headerPriority: meta.priority, hotfix: labelsOf(issue).includes(releaseLabels?.hotfix ?? 'hotfix') };
  return gateByStage(c, { model: models.large, base: models.large, stage, paths, models }) !== null;
}

/**
 * Implementátor (milník): pickDayClaim pro každý model + kolize s otevřenými PR s Refs.
 * opusOnlyTouches (#999/#1127): kandidát s `forbidden: true` — posoudí ho dayClaimProblems přesně jako Routine (`claim --day opus N`), model vždy Opus
 * (baseModel), Hlídač tokenů ho pustí ve 🟢 / 🟡 jako bezpečnost (gateByStage). Bez čísla od Dispečera ho nevezme nikdo.
 */
export function implementatorCandidates(snap, { wq, releaseLabels, ...ctx } = {}) {
  const notes = [];
  const actors = actorsOf(ctx);
  const M = modelsOf(ctx.cfg, wq);
  const pripraveno = wq.labels.state.pripraveno;
  const prRefs = (snap.prs ?? []).flatMap((p) => parseRefs(p.body).map((n) => ({ pr: p.number, n })));
  const touchesOf = (i) => parseMeta(i.body, wq).meta?.touches ?? [];
  const sharedOf = (i) => parseMeta(i.body, wq).meta?.shared ?? [];
  const byNumber = new Map((snap.issues ?? []).map((i) => [i.number, i]));
  const blocked = new Set();
  const forbidden = new Set();
  for (const i of snap.issues ?? []) {
    if (!labelsOf(i).includes(pripraveno)) continue;
    // T19a (#391): an issue that waits for the person's answers is never taken (a running one stays in the pool, like for the PR rules below).
    if (labelsOf(i).includes(WAITING_LABEL)) { blocked.add(i.number); notes.push({ kind: 'ceka-na-info', target: i.number, text: t('dispatch.note.ceka-na-info', { n: i.number, label: WAITING_LABEL }, ctx.cfg?.language) }); continue; }
    // T23c (#431): the budget step of the Dispatcher marked the issue (snap.budgetStops) - no further round; a running one stays in the pool (like the other blocks).
    const stop = snap.budgetStops?.get(i.number);
    if (stop) { blocked.add(i.number); notes.push(budgetNote(i.number, stop, ctx.cfg?.language)); continue; }
    const only = opusOnlyPatterns(wq);
    if (!only || forbiddenTouches(touchesOf(i), only).length > 0) forbidden.add(i.number);
    const own = prRefs.find((r) => r.n === i.number);
    if (own) { blocked.add(i.number); notes.push({ kind: 'ma-pr', target: i.number, text: `#${i.number}: už má otevřené PR #${own.pr}` }); continue; }
    const other = prRefs.filter((r) => r.n !== i.number && byNumber.has(r.n)).find((r) => { const both = sharedBoth(sharedOf(i), sharedOf(byNumber.get(r.n))); return touchesCollide(touchesOf(i), touchesOf(byNumber.get(r.n)), { sharedA: both, sharedB: both }).length > 0; });
    if (other) { blocked.add(i.number); notes.push({ kind: 'kolize-pr', target: i.number, text: `#${i.number}: kolize touches s otevřeným PR #${other.pr}` }, ...lockNote(i.number, (snap.prs ?? []).find((p) => p.number === other.pr), snap.now, [ctx.repair?.labels?.needsHuman ?? 'needs-human', ctx.labels?.blocked ?? 'ship-blocked'])); }
  }
  // Běžící issue (prompt:bezi) v poolu zůstávají vždy — pickDayClaim z nich počítá kolize touches a strop souběhu.
  const pool = (snap.issues ?? []).filter((i) => !blocked.has(i.number) || labelsOf(i).includes(wq.labels.state.bezi));
  const out = [];
  const rows = {};
  const closedOrMerged = snap.closedOrMerged ?? new Set();
  const push = (n, extra = {}) => {
    const issue = byNumber.get(n);
    const meta = parseMeta(issue.body, wq).meta ?? {};
    out.push({ druh: 'implementator', target: n, ...(requesterOf(issue) ? { zadavatel: requesterOf(issue) } : {}), headerModel: meta.model, modelTier: tierOf(meta.model, wq.modelTiers), headerModelReason: meta.modelReason, headerPriority: meta.priority, risk: meta.risk === 'A' ? 'A' : 'B', hotfix: labelsOf(issue).includes(releaseLabels?.hotfix ?? 'hotfix'), touches: meta.touches ?? [], keyPart: bodySha256(issue.body), priority: 1, ...extra });
  };
  // DISPECER-VICE-ZA-TICK (#1235): s evidencí (`ctx.entries`) se bere víc issue za tick — `limit` = volná místa Implementátora (strop − v letu),
  // issue s blokovaným klíčem (v letu / cooldown, jako `keyBlocked` v runTick) se při výběru přeskočí a vybraná se mezi sebou nekryjí v touches.
  // Bez `entries` (dřívější volání) zůstává přesně jedno issue na model.
  const entries = Array.isArray(ctx?.entries) ? ctx.entries : null;
  let free = 1;
  const exclude = [];
  if (entries) {
    const bezi = pool.filter((i) => labelsOf(i).includes(wq.labels.state.bezi)).map((i) => i.number);
    free = Math.max(0, (ctx?.caps?.impl ?? wq.limits.maxParallelSessions ?? 0) - inFlight(entries, bezi, { druh: 'implementator' }));
    const cooldownMin = ctx?.cfg?.tick?.cooldownMin ?? 30;
    for (const i of pool) if (keyBlocked(entries, `implementator:${i.number}:${bodySha256(i.body)}`, { now: snap.now, cooldownMin, mode: 'live' })) exclude.push(i.number);
  }
  const taken = [];
  // T8i: `limits.perPerson.concurrent` - tasks of a requester who already has that many sessions running are skipped, the queue of the others goes on.
  const cap = entries ? perPersonCap(wq) : null;
  const authorOf = (n) => requesterOf(byNumber.get(n));
  const person = cap ? { cap, authorOf, load: personLoad(entries, pool.filter((i) => labelsOf(i).includes(wq.labels.state.bezi)).map((i) => i.number), authorOf) } : null;
  const left = () => (entries ? free - out.length : 1);
  // Cesty jen pro Opus (opusOnlyTouches, #1127): stejné posouzení jako `claim --day opus N` v Routine (výslovné N), podle pořadí fronty; jdou první.
  const forbRows = pool.filter((i) => forbidden.has(i.number) && !blocked.has(i.number))
    .map((i) => ({ number: i.number, ...dayClaimProblems(pool, { n: i.number, routineModel: M.large, closedOrMerged, now: snap.now, gates: snap.gates ?? null, cleared: snap.cleared, actors, models: M }, wq), meta: parseMeta(i.body, wq).meta ?? {}, labels: labelsOf(i) }));
  rows.forbidden = new Map(forbRows.map((r) => [r.number, r]));
  for (const n of pickRows(forbRows, { limit: left(), exclude, taken, tasks: snap.issues ?? [], person }, wq, releaseLabels)) push(n, { forbidden: true });
  for (const routineModel of [M.large, M.medium]) {
    // dispatched: číslo pak pošle Dispečer jako N → smí bránu validátoru (snap.gates, #999); model a opusOnlyTouches jako výběr z fronty.
    const pick = pickDayClaim(pool, { routineModel, closedOrMerged, now: snap.now, dispatched: true, gates: snap.gates ?? null, cleared: snap.cleared, actors, limit: left(), exclude, taken, tasks: snap.issues ?? [], person }, wq, releaseLabels);
    rows[routineModel] = new Map(pick.rows.map((r) => [r.number, r]));
    for (const n of pick.numbers) if (!out.some((c) => c.target === n)) push(n);
  }
  // Proč připravené issue nejde (z řádku modelu podle hlavičky) — jen do `stav`, nic se nespouští.
  for (const i of pool.filter((x) => labelsOf(x).includes(pripraveno) && !out.some((c) => c.target === x.number))) {
    const rm = forbidden.has(i.number) ? 'forbidden' : canonicalModel(parseMeta(i.body, wq).meta?.model, M).toLowerCase() === M.large.toLowerCase() ? M.large : M.medium;
    const row = rows[rm]?.get(i.number);
    // #1003: brána nad stropem souborů má vlastní kód, aby byla vidět v `stav` (ten z poznámky vypisuje jen kind a číslo).
    if (row && !row.ok) notes.push({ kind: row.reasons.some((r) => /příliš velké touches/.test(r)) ? 'nejde-overit-velke-touches' : 'nespustitelne', target: i.number, text: `#${i.number}: ${row.reasons.slice(0, 2).join('; ')}` });
  }
  return { candidates: out, notes };
}
