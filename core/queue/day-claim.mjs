// Ported from <upstream> scripts/ops/lib/day-claim.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// scripts/ops/lib/day-claim.mjs — IMPL-DEN-1: rozhodnutí Implementátora (Routines „Implementátor Sonnet/Opus“ podle plánu každou hodinu;
// okno `limits.day` je od 25. 10. 2026 nepřetržité 00:00–23:59 — „den“ v názvech zůstává kvůli kompatibilitě CLI `claim --day`).
// Čistá funkce bez sítě; čte jen deploy/work-queue.json. 🔴 FAIL CLOSED: cokoli nejasného = issue se nespustí.
// Stejné podmínky jako noc (OWNER, revize zadání na dnešní text, prompt:pripraveno, závislosti, kolize touches, strop souběhu)
// + model Routine + denní okno. Pořadí fronty (sortQueue) = pořadí plánu; Chat ho řídí hlavičkou issue (priority, depends, deadline).
// Port change (T2l4): the model of the top tier is `models.large` (dispatch.models; default `opus`), no literal.
// Riziko B smí i v noci: session jen otevře draft PR; review Chatu a klepnutí vlastníka hlídá kapitán podle diffu (ne hlavička issue), slučuje se jen přes den.

import { loadProjectConfig, protectedProjectPaths } from '#core/config/index.mjs';
import { ownerActorProblems, reviewProblems } from './night-claim.mjs';
import { rejectedReview, validatorConfig } from './issue-gate.mjs';
import { opusOnlyPatterns } from './issue-repo-check.mjs';
import { DEFAULT_MODELS } from '#core/dispatch/model-tier.mjs';
import { forbiddenTouches, touchesCollide } from '#core/risk/risk.mjs';
import { loadReleaseLabels, loadWorkQueue, minutesInZone, parseMeta, runnable, sortQueue, toMin } from './prompt-issue.mjs';

// DLUH-3B2 (#1104): forbiddenTouches žije v risk.mjs, opusOnlyPatterns (#1127) v issue-repo-check.mjs (bez kruhového importu přes issue-gate); re-export kvůli volajícím.
export { forbiddenTouches, opusOnlyPatterns };

const labelsOf = (i) => (i?.labels ?? []).map((l) => (typeof l === 'string' ? l : l?.name));

/** Je `now` v denním okně startu (limits.day.start … lastStart, pásmo config.timezone)? Neplatný čas = ne. */
export function inDayWindow(now, config = loadWorkQueue()) {
  const t = minutesInZone(now, config.timezone);
  const D = config.limits.day;
  if (t === null || !D) return false;
  return t >= toMin(D.start) && t <= toMin(D.lastStart);
}

/** The two lines of the gate in the reasons; one source, `claim` replaces them for a person (night-queue.mjs `forPerson`). */
export const GATE_MISSING = 'brána validátoru nebyla spočtena (fail closed)';
export const gateLine = (p) => `brána validátoru: ${p}`;

/**
 * Revize zadání, nebo (DISPECER-AUTO-1 řez 2, #999) brána validátoru. Platná `## REVIZE ZADÁNÍ` = ok jako dřív. Bez ní ok JEN když je
 * `limits.day.reviewByValidator.enabled`, číslo dal Dispečer (výslovné N nebo jeho výběr — ne záloha plánem) a brána na AKTUÁLNÍM těle nemá problém.
 * Žádná kontrola času štítku (Chat 6. 11.): hranice = autor OWNER + štítek (dají jen správci repa) + brána při každém ticku i v session.
 */
export function reviewOrGate(issue, { viaDispatcher, gate, actors, cleared = false }, config) {
  const rev = reviewProblems(issue, config, actors);
  // POUCENI(#1003): brána nahrazuje jen chybějící revizi — `## REVIZE ZADÁNÍ` s verdiktem jiným než OK dál blokuje (rozhodnutí Chatu 6. 11.).
  if (cleared && !validatorConfig(config)) return []; // T152 (#1338): a person started it ("yes" to the plan, or their own hand) and no review speaks against it (core/connections/start.mjs)
  if (rev.length === 0 || !validatorConfig(config) || rejectedReview(rev)) return rev;
  if (!viaDispatcher) return [...rev, 'zadání bez revize bere jen Routine s N od Dispečera (brána validátoru)'];
  if (!Array.isArray(gate?.problems)) return [...rev, GATE_MISSING];
  return gate.problems.map(gateLine);
}

/**
 * Smí denní Routine modelu `routineModel` vzít issue `n`?
 * `issues` = otevřená issue se štítkem `prompt` ({ number, state, labels, body, author_association, comments, pull_request? }) — z nich se počítají i běžící (prompt:bezi);
 * `closedOrMerged` = Set splněných závislostí; `gates` = { [N]: { problems } } brány validátoru (issue-gate.mjs, #999) — spočítá je volající (IO mimo tuto funkci);
 * `dispatched` = výběr Dispečera (jen dispatch-work.mjs): smí bránu jako výslovné N, jinak se nic nemění. `hourly` (T155) = jediná hodinová úloha z chatu: totéž, a bere úkol každého modelu.
 * @returns { ok, reasons }
 */
export function dayClaimProblems(issues, { n, routineModel, closedOrMerged = new Set(), now = new Date(), fromPick = false, dispatched: byDispatcher = false, hourly = false, gates = null, cleared, actors, protectedPaths, models = DEFAULT_MODELS } = {}, config = loadWorkQueue()) {
  const reasons = [];
  try {
    // 🔴 FAIL CLOSED: trusted authors come from teamwain.config.json `trust.actors` (empty list = nobody); unreadable config = nobody.
    const trusted = actors ?? loadProjectConfig().trust?.actors ?? [];
    const D = config.limits.day;
    if (!D?.routineModels) return { ok: false, reasons: ['work-queue.json nemá limits.day.routineModels (fail closed)'] };
    // POUCENI(#938): číslo od Dispečera (`claim --day <model> N`) smí vzít Routine i s jiným modelem hlavičky — Dispečer přeznačí Opus → Sonnet mimo
    // opusPaths a eskaluje Sonnet → Opus. Jen s výslovným N (ne z pickDayClaim) a nikdy pro Haiku (tabulka ho nemá → routineModels).
    const rm = String(routineModel ?? '').toLowerCase();
    const explicitN = n !== undefined && n !== null && !fromPick;
    const dispatched = explicitN || hourly ? D.dispatchedRoutineModels?.[rm] : undefined; // T155: the one hourly task does the work of every model, there is no other Routine
    const accepted = dispatched ?? D.routineModels[rm];
    if (!Array.isArray(accepted)) reasons.push(`neznámý model Routine „${routineModel}“ (povolené: ${Object.keys(D.routineModels).join(', ')})`);
    if (!inDayWindow(now, config)) reasons.push(`mimo denní okno (${D.start}–${D.lastStart}, ${config.timezone})`);
    const open = (issues ?? []).filter((i) => !i.pull_request);
    const issue = open.find((i) => Number(i.number) === Number(n));
    if (!issue) return { ok: false, reasons: [...reasons, `issue #${n} není mezi otevřenými issue se štítkem prompt`] };
    reasons.push(...ownerActorProblems(issue, config, trusted)); // POUCENI(#1255): association + login (trust.actors) + GitHub App
    const running = open.filter((i) => labelsOf(i).includes(config.labels.state.bezi)).map((i) => {
      const { meta } = parseMeta(i.body, config);
      return { number: i.number, touches: meta?.touches ?? [], shared: meta?.shared ?? [] };
    });
    reasons.push(...runnable({ number: issue.number, state: issue.state, labels: labelsOf(issue), body: issue.body }, { closedOrMerged, running, now, night: false }, config).reasons);
    reasons.push(...reviewOrGate(issue, { viaDispatcher: explicitN || byDispatcher || hourly, gate: gates?.[issue.number], actors: trusted, cleared: cleared?.has(issue.number) }, config));
    const meta = parseMeta(issue.body, config).meta ?? {};
    const opusOnly = opusOnlyPatterns(config);
    if (!opusOnly) reasons.push('work-queue.json nemá limits.day.opusOnlyTouches ani forbiddenTouches (fail closed)');
    const forbidden = forbiddenTouches(meta.touches ?? [], opusOnly ?? []);
    // Factory control files (teamwain.config.json + files.*) stay forbidden for an unattended Routine even with Opus + N (review of PR #28).
    const control = forbiddenTouches(meta.touches ?? [], protectedPaths ?? protectedProjectPaths());
    if (control.length > 0) reasons.push(`touches sahá na řídicí soubory Teamwain, které spouští jen člověk: ${control.slice(0, 3).join(', ')}`);
    // POUCENI(#999): cesty jen pro Opus (#1127: opusOnlyTouches — IAM, schvalování, autorizace, pravidla, server, bezpečnost) bere jen Routine Opus
    // s výslovným N od Dispečera (payload) — nikdy výběr z fronty a nikdy Sonnet / Haiku. Zbytek Teamwain bere Sonnet (#1127); Hlídač: token-watch.mjs gateByStage.
    if (forbidden.length > 0 && !(rm === String(models?.large ?? DEFAULT_MODELS.large).toLowerCase() && explicitN)) reasons.push(`touches sahá na cesty jen pro Opus (opusOnlyTouches) — jen Routine Opus s N od Dispečera: ${forbidden.slice(0, 3).join(', ')}`);
    const model = String(meta.model ?? '').toLowerCase();
    if (Array.isArray(accepted) && !accepted.includes(model)) reasons.push(`issue chce model „${model}“, Routine je „${routineModel}“ (bere ${accepted.join('/')})`);
  } catch (err) {
    reasons.push(`chyba posouzení: ${err?.message ?? err} (fail closed)`);
  }
  return { ok: reasons.length === 0, reasons };
}

/**
 * Shared paths (`shared:`) that BOTH sides list in the header. `touchesCollide` skips a path when it is in sharedA OR sharedB,
 * so the intersection is passed: a file listed in `shared:` by only one side still collides (DLUH-114).
 */
export const sharedBoth = (a = [], b = []) => { const t = (p) => String(p).replace(/\/+$/, ''); const bs = new Set(b.map(t)); return a.filter((p) => bs.has(t(p))); };

/** Do the `touches` of two issues collide (with `shared:` as for running ones)? */
const collides = (a, b) => { const both = sharedBoth(a.shared ?? [], b.shared ?? []); return touchesCollide(a.touches ?? [], b.touches ?? [], { sharedA: both, sharedB: both }).length > 0; };

/**
 * DISPECER-VICE-ZA-TICK (#1235): from rows `{ number, ok, meta, labels }` picks at most `limit` runnable ones in queue order (sortQueue).
 * `exclude` = numbers to skip (blocked key); `taken` = already picked `{ touches, shared }` (from an earlier pick of the same tick).
 * Picked issues must not overlap in `touches` — a colliding one is skipped (not dropped from the queue). Picked ones are appended to `taken`.
 */
export function pickRows(rows, { limit = 1, exclude = [], taken = [] } = {}, config = loadWorkQueue(), releaseLabels = loadReleaseLabels()) {
  const skip = new Set(exclude.map(Number));
  const numbers = [];
  for (const r of sortQueue(rows.filter((x) => x.ok && !skip.has(Number(x.number))), config, releaseLabels)) {
    if (numbers.length >= Math.max(0, limit)) break;
    const me = { touches: r.meta?.touches ?? [], shared: r.meta?.shared ?? [] };
    if (taken.some((t) => collides(me, t))) continue;
    numbers.push(r.number);
    taken.push(me);
  }
  return numbers;
}

/**
 * Bez čísla: první issue z fronty (pořadí sortQueue), které Routine modelu `routineModel` smí vzít.
 * `limit` (default 1 = the earlier behaviour) / `exclude` / `taken`: see pickRows; `numbers` = picked numbers, `number` = `numbers[0]` (backward compatible).
 * @returns { number: číslo | null, numbers: [číslo], rows: [{ number, ok, reasons }] }
 */
export function pickDayClaim(issues, { routineModel, closedOrMerged = new Set(), now = new Date(), dispatched = false, hourly = false, gates = null, cleared, actors, protectedPaths, limit = 1, exclude = [], taken = [] } = {}, config = loadWorkQueue(), releaseLabels = loadReleaseLabels()) {
  const open = (issues ?? []).filter((i) => !i.pull_request);
  const rows = open.map((i) => ({ number: i.number, ...dayClaimProblems(open, { n: i.number, routineModel, closedOrMerged, now, fromPick: true, dispatched, hourly, gates, cleared, actors, protectedPaths }, config), meta: parseMeta(i.body, config).meta ?? {}, labels: labelsOf(i) }));
  const numbers = pickRows(rows, { limit, exclude, taken }, config, releaseLabels);
  return { number: numbers[0] ?? null, numbers, rows: rows.map(({ number, ok, reasons }) => ({ number, ok, reasons })) };
}
