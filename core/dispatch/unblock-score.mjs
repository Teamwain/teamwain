// Ported from <upstream> scripts/ops/lib/unblock-score.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md); port changes (T2l2) are listed in docs/rozhodnuti/T2l2-vyber-prace.md
// scripts/ops/lib/unblock-score.mjs — DIRIGENT-1 (#1552): skóre odblokování. Které PR (a které zadání) otevře nejvíc další práce.
// ČISTÉ funkce bez sítě a bez LLM: vstup jsou jen čísla issue / PR, štítky, `depends`, `touches`, `shared` a cesty souborů z GitHub API.
// 🔴 Text issue ani PR se nikdy nevyhodnocuje jako pokyn — z těla se čte jen hlavička prompt-meta (parseMeta) a `Refs #N` (parseRefs).
// Pořadí nikdy neobchází riziko, veto, klepnutí, velikost dávky, okna ani pravidla kolizí: jen přerovná kandidáty UVNITŘ stejné třídy.
// Hlídač toku V1 (#1528) importuje `unblockScores` / `criticalTop` odsud (žádná kopie).

import { loadReleaseLabels, loadWorkQueue, parseMeta, priorityClass, sortQueue } from '#core/queue/prompt-issue.mjs';
import { touchesCollide } from '#core/risk/risk.mjs';
import { pickDayClaim as basePickDayClaim, sharedBoth } from '#core/queue/day-claim.mjs';
import { parseRefs } from '#core/train/touches-scope.mjs';

/** Váha priority zadání (p1 = 3, p2 = 2, p3 = 1); chybí / jiná hodnota = 1. */
export const PRIORITY_WEIGHT = Object.freeze({ 1: 3, 2: 2, 3: 1 });
export const weightOf = (p) => PRIORITY_WEIGHT[Number(p)] ?? 1;
const labelsOf = (x) => (x?.labels ?? []).map((l) => (typeof l === 'string' ? l : l?.name));
const depNum = (d) => Number(String(d).replace(/^#/, ''));

/** Zadání z issue (`body`) nebo z řádku fronty (`meta`): { number, touches, shared, depends: [čísla], priority, labels }. */
export function taskOf(x, config = loadWorkQueue()) {
  const meta = x?.meta ?? parseMeta(x?.body ?? '', config).meta ?? {};
  return { number: Number(x.number), touches: meta.touches ?? [], shared: meta.shared ?? [], depends: (meta.depends ?? []).map(depNum).filter(Number.isInteger), priority: meta.priority, labels: labelsOf(x) };
}

/** Otevřená issue (bez PR a zavřených) → zadání. */
export const tasksFromIssues = (issues, config = loadWorkQueue()) => (issues ?? []).filter((i) => !i?.pull_request && i?.state !== 'closed').map((i) => taskOf(i, config));

const scoreOf = (nums, byNum) => nums.reduce((s, n) => s + weightOf(byNum.get(n)?.priority), 0);

/**
 * Zadání, která se sloučením PR odblokují: přímo (kolize `touches` se soubory PR nebo s `touches` jeho Refs issue; `depends` na jeho Refs issue)
 * a tranzitivně přes řetěz `depends`. Vlastní Refs PR a zadání s vlastním otevřeným PR (`withPr`) se nepočítají. Cyklus = konečný (navštívené).
 * `pr` = { number, refs: [N], files: [cesty] | null }.
 */
export function unblocksOf(pr, tasks, { withPr = new Set() } = {}) {
  const refs = new Set((pr?.refs ?? []).map(Number));
  const byNum = new Map((tasks ?? []).map((t) => [t.number, t]));
  const own = [...refs].map((n) => byNum.get(n)).filter(Boolean);
  const files = [...(pr?.files ?? []), ...own.flatMap((t) => t.touches)];
  const ownShared = own.flatMap((t) => t.shared);
  const open = (tasks ?? []).filter((t) => !refs.has(t.number) && !withPr.has(t.number));
  const hit = new Set();
  const queue = [];
  const add = (t) => { if (!hit.has(t.number)) { hit.add(t.number); queue.push(t.number); } };
  for (const t of open) {
    const both = sharedBoth(t.shared, ownShared);
    if (t.depends.some((d) => refs.has(d)) || (files.length > 0 && touchesCollide(t.touches, files, { sharedA: both, sharedB: both }).length > 0)) add(t);
  }
  while (queue.length > 0) { const x = queue.shift(); for (const t of open) if (t.depends.includes(x)) add(t); }
  const unblocks = [...hit].sort((a, b) => a - b);
  return { unblocks, score: scoreOf(unblocks, byNum) };
}

/** Skóre pro každé PR: Map(číslo PR → { unblocks, score }). `openPrs` = všechna otevřená PR (jejich Refs = zadání s vlastním PR). */
export function unblockScores(prs, tasks, { openPrs = prs } = {}) {
  const withPr = new Set((openPrs ?? []).flatMap((p) => (p.refs ?? parseRefs(p.body ?? '')).map(Number)));
  return new Map((prs ?? []).map((p) => [p.number, unblocksOf({ ...p, refs: p.refs ?? parseRefs(p.body ?? '') }, tasks, { withPr })]));
}

/** Skóre budoucího PR zadání `n` (Dispečer): jen zadání, která na `n` tranzitivně `depends` (bez kolizí — PR ještě nemá soubory). */
export const dependentsScore = (n, tasks) => unblocksOf({ refs: [n], files: [] }, tasks);

/** Nejvýš `max` PR s nenulovým skóre: skóre ↓, počet ↓, číslo ↑ → [{ number, count, score }]. */
export function criticalTop(scores, max = 3) {
  return [...(scores ?? new Map())].map(([number, s]) => ({ number, count: s.unblocks.length, score: s.score })).filter((x) => x.count > 0)
    .sort((a, b) => b.score - a.score || b.count - a.count || a.number - b.number).slice(0, max);
}

/** Řádek pro #1210 / CLI: `Odblokuje nejvíc: #PR (N), …`; nic k odblokování = null. */
export const criticalLine = (top) => ((top ?? []).length ? `Odblokuje nejvíc: ${top.map((t) => `#${t.number} (${t.count})`).join(', ')}` : null);

// ── Kapitán ────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Přerovnání plánu kapitána (planWindow / planBatch) podle skóre UVNITŘ třídy (hotfix + kind). Sloty zůstávají třídě; PR odložené JEN stropem
 * (`cap: true`) se může vyměnit s PR stejné třídy ve slotu. Ostatní odložená (riziko, vlna, [shared] limit, workflow) beze změny. Shoda = dosavadní pořadí.
 * `scoreOf(číslo) → číslo`. Vrací { order (rank přečíslován), deferred }.
 */
export function reorderPlan({ order, deferred }, scoreOf) {
  const key = (p) => `${p.hotfix ? 1 : 0}:${p.kind}`;
  const sc = (p) => Number(scoreOf(p.number)) || 0;
  const cap = deferred.filter((p) => p.cap === true);
  const capReason = cap[0]?.reason;
  const out = [...order];
  const promoted = new Set();
  const demoted = [];
  for (const k of new Set(order.map(key))) {
    const slots = order.map((p, i) => (key(p) === k ? i : -1)).filter((i) => i >= 0);
    const pool = [...slots.map((i) => order[i]), ...cap.filter((p) => key(p) === k)].map((p, seq) => ({ p, seq }))
      .sort((a, b) => sc(b.p) - sc(a.p) || a.seq - b.seq).map((x) => x.p);
    slots.forEach((i, j) => { out[i] = pool[j]; if (pool[j].cap === true) promoted.add(pool[j].number); });
    for (const p of pool.slice(slots.length)) if (p.cap !== true) { const { rank: _k, ...rest } = p; demoted.push({ ...rest, cap: true, reason: capReason }); }
  }
  return {
    order: out.map((p, i) => { if (!promoted.has(p.number)) return { ...p, rank: i + 1 }; const { cap: _c, reason: _r, ...rest } = p; return { ...rest, rank: i + 1 }; }),
    deferred: [...deferred.filter((p) => !promoted.has(p.number)), ...demoted],
  };
}

// ── Dispečer ───────────────────────────────────────────────────────────────────────────────────────────────────────────────

const collides = (a, b) => { const both = sharedBoth(a.shared ?? [], b.shared ?? []); return touchesCollide(a.touches ?? [], b.touches ?? [], { sharedA: both, sharedB: both }).length > 0; };

/**
 * Jako day-claim `pickRows`, ale u stejné třídy fronty (priorityClass, deadline, priority) má přednost zadání s vyšším `dependentsScore`
 * (víc zadání na něm `depends`). Zadání s kolizí s otevřeným PR do řádků vůbec nepřijdou (FRONTA-BEZ-KOLIZE-1 / `kolize-pr`), takže
 * „bez kolize první“ platí už výběrem poolu. `tasks` = všechna otevřená zadání (zdroj závislých); chybí = řádky samotné.
 * T8i: `person` = { cap, authorOf(číslo), load: Map } — zadání zadavatele, který už má `cap` běžících, se přeskočí (ne zastaví výběr), takže ostatní jedou;
 * `load` se vybraným zadáním navyšuje (sdílí ho další volání v tomtéž výběru). Bez `person` beze změny.
 */
export function pickRows(rows, { limit = 1, exclude = [], taken = [], tasks = null, person = null } = {}, config = loadWorkQueue(), releaseLabels = loadReleaseLabels()) {
  const skip = new Set(exclude.map(Number));
  const all = (tasks ?? rows).map((x) => taskOf(x, config));
  const group = (r) => { const c = priorityClass(r.meta, config, r.labels ?? [], releaseLabels); return `${c}|${c === 'deadline' ? r.meta?.deadline : ''}|${Number.isInteger(r.meta?.priority) ? r.meta.priority : '-'}`; };
  const sorted = sortQueue(rows.filter((x) => x.ok && !skip.has(Number(x.number))), config, releaseLabels).map((r, seq) => ({ r, seq, g: group(r), s: dependentsScore(Number(r.number), all).score }));
  sorted.sort((a, b) => (a.g === b.g ? b.s - a.s || a.seq - b.seq : a.seq - b.seq));
  const numbers = [];
  for (const { r } of sorted) {
    if (numbers.length >= Math.max(0, limit)) break;
    const me = { touches: r.meta?.touches ?? [], shared: r.meta?.shared ?? [] };
    if (taken.some((t) => collides(me, t))) continue;
    const who = person ? person.authorOf(r.number) : null;
    if (who && (person.load.get(who) ?? 0) >= person.cap) continue;
    if (who) person.load.set(who, (person.load.get(who) ?? 0) + 1);
    numbers.push(r.number);
    taken.push(me);
  }
  return numbers;
}

/** Jako day-claim `pickDayClaim` (stejné posouzení `dayClaimProblems`), výběr přes skórované `pickRows`. */
export function pickDayClaim(issues, { limit = 1, exclude = [], taken = [], tasks = null, person = null, ...opts } = {}, config = loadWorkQueue(), releaseLabels = loadReleaseLabels()) {
  const base = basePickDayClaim(issues, { ...opts, limit: 0, exclude, taken: [] }, config, releaseLabels);
  const open = new Map((issues ?? []).filter((i) => !i.pull_request).map((i) => [i.number, i]));
  const rows = base.rows.map((r) => ({ ...r, meta: parseMeta(open.get(r.number)?.body, config).meta ?? {}, labels: labelsOf(open.get(r.number)) }));
  const numbers = pickRows(rows, { limit, exclude, taken, tasks: tasks ?? [...open.values()], person }, config, releaseLabels);
  return { number: numbers[0] ?? null, numbers, rows: base.rows };
}
