// Ported from <upstream> scripts/ops/lib/flow-watch.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md); port changes (T2l3) are listed in docs/rozhodnuti/T2l3-hlidace.md
// Port change (T2l3): the owner (a constant login upstream) = `actors` (trust.actors; empty = nobody); the canary label is data (`labelRules`). Everything else 1:1. T2l4: the owner row token is `OWNER_ROLE` (shown as the owner's name from data, owner-names.mjs).
// scripts/ops/lib/flow-watch.mjs — HLIDAC-TOKU-3B (#1560): tok položek ve STÍNU (návrh docs/platform/_proposals/2026-11-20-hlidac-toku.md § 2).
// Položka = issue s prompt štítkem nebo otevřené PR; každá má stav, vlastníka a limit (minuty). Jen čistá funkce nad daty, která tick už má
// (snímek, tick.candidates / tick.notes, kniha) — žádné volání API, žádné odeslání. `stall-watch` běží dál beze změny; přepnutí = HLIDAC-TOKU-4.
// 🔴 Ven jdou jen čísla, pevné názvy stavů a vlastníků — titulky ani komentáře (data od aktérů) se nikdy nepoužijí.
//
// POUCENI(#1560): PR bez značky bylo neviditelné (#1422 stálo od 18. 11.) — `sirotek` měří stáří poslední události (commit / komentář), ne štítku.
// Test: core/dispatch/__tests__/flow-watch.test.mjs (sirotek 25 h ano, 23 h ne, needs-human ne; flow ⊇ stall).

import { isActor } from '#core/approval/recenzent-code.mjs';
import { byReporter, prBodyReport } from './session-bots.mjs';
import { hasChatOk } from './work-shared.mjs';
import { DEFAULT_LABEL_RULES, isCanary } from './label-rules.mjs';
import { reviewsForHead } from './head-facts.mjs';
import { OWNER_ROLE } from './owner-names.mjs';
import { accepts, startsWithMark } from '#core/protocol/tokens.mjs';

const MIN_MS = 60_000;
const MAX_KEYS = 300;
const REPORT_MARK = accepts('heading.report'); // lists: every accepted language
const REVIEW_MARK = accepts('heading.review');
const APPROVED_MARK = accepts('review.approved');

/** Stavy tabulky návrhu § 2 + `chat-ok` (chat-ok bez ready) + `sirotek`; vlastník a výchozí limit v minutách (přepis `deploy/dispatch.json` › `flowWatch.limits`). */
export const STATES = Object.freeze({
  zadani: { owner: 'Chat', limit: 1440 },
  've-fronte': { owner: 'automat', limit: 360 },
  session: { owner: 'automat', limit: 180 },
  'recenze-A': { owner: 'automat', limit: 60 },
  'ceka-na-kod': { owner: 'Recenzent B', limit: 120 },
  'schvaleno-bez-stitku': { owner: OWNER_ROLE, limit: 10080 },
  'ceka-na-chat': { owner: 'Chat', limit: 20 },
  opravar: { owner: 'automat', limit: 60 },
  'needs-human': { owner: 'Chat', limit: 30 },
  'chat-ok': { owner: 'automat', limit: 30 },
  ready: { owner: 'kapitán', limit: 75 },
  'ceka-na-klepnuti-B': { owner: OWNER_ROLE, limit: 480 },
  brana: { owner: 'automat', limit: 40 },
  nasazeni: { owner: 'okno', limit: 60 },
  overeno: { owner: 'Chat', limit: 1440 },
  sirotek: { owner: 'Chat', limit: 1440 },
});
export const DEFAULT_LIMITS = Object.freeze(Object.fromEntries(Object.entries(STATES).map(([k, v]) => [k, v.limit])));

/** Tabulka shody se `stall-watch` (klíč → stavy flow-watch, které ho pokrývají); hlídá ji test „flow ⊇ stall“. `recenze-clovek` (T258) has no state here on purpose: stall-watch itself sends its one message. */
export const STALL_MAP = Object.freeze({
  'fronta-prazdna': ['ve-fronte'], 'fronta-mala': ['ve-fronte'], 'ceka-na-chat': ['ceka-na-chat'], 'recenze-clovek': [], 'opravar-vycerpano': ['opravar'], 'oprava-stoji': ['opravar'],
  'chat-ok-bez-stitku': ['chat-ok'], 'ready-nesloucene': ['ready', 'ceka-na-klepnuti-B'], blokovane: ['needs-human'], 'stop-ceka-na-vlastnika': ['zadani'],
});

const ms = (v) => Date.parse(v ?? '');
const names = (x) => (x?.labels ?? []).map((l) => (typeof l === 'string' ? l : l?.name));
const sha8 = (pr) => String(pr?.head?.sha ?? '?').slice(0, 8);
const limitOf = (state, limits) => (Number.isFinite(limits?.[state]) && limits[state] >= 0 ? limits[state] : DEFAULT_LIMITS[state]);
const fromOwner = (c, actors) => isActor(c?.user?.login, actors);
const starts = (c, mark) => startsWithMark(c?.body, mark);

/** Poslední událost PR (commit / komentář / vznik) v ms; nečitelné = NaN (sirotek se pak nehlásí — fail quiet). */
export function lastEventMs(pr) {
  const times = [ms(pr?.created_at), ms(pr?.headDate), ...(pr?.comments ?? []).map((c) => ms(c?.created_at))].filter(Number.isFinite);
  return times.length ? Math.max(...times) : NaN;
}

/**
 * POUCENI(#1896): PR s `## RECENZE — schváleno …` pro aktuální hlavu bez ready-to-ship (štítek záměrně odložen, #1845 do 3. 12.) nečeká na recenzi A
 * a není sirotek → stav `schvaleno-bez-stitku` (vlastník, 7 dní). Test: flow-watch.test.mjs (mutace: bez stavu → #1845-like PR je `sirotek`).
 */
export const approvedForHead = (pr, actors) => starts(reviewsForHead(pr ?? {}, actors).at(-1), APPROVED_MARK);

/** Vlastník sirotka podle poslední značky (pevný text). */
export function orphanOwner(pr, actors, sessionBots = []) {
  const c = pr?.comments ?? [];
  if (!c.some((x) => byReporter(x, actors, sessionBots) && starts(x, REPORT_MARK)) && !(pr?.issueReports ?? []).some((x) => byReporter(x, actors, sessionBots) && starts(x, REPORT_MARK)) && !prBodyReport(pr, REPORT_MARK, actors, sessionBots)) return 'Implementátor / Opravář';
  if (!c.some((x) => fromOwner(x, actors) && starts(x, REVIEW_MARK))) return 'Recenzent / Chat';
  return 'Chat';
}

/**
 * Čistá funkce: položky a jejich aktuální stav. @returns {{ key: string, state: string, owner: string, target: number|null, sha: string, since: string|null }[]}
 * `since` je jen u `sirotek` (čas poslední události); jinak ho dodá krok z `first`.
 * `labels` = { ready, blocked, needsHuman, needsRebase, pripraveno, bezi, navrh, review, slouceno }; `stalls` = výstup detectStalls (fronta-*, stop-ceka-na-vlastnika, recenze-clovek);
 * `facts` = { brana: [PR], nasazeni: [PR] } z jiných zdrojů (ve 3B bez zdroje → prázdné).
 */
export function detectFlow({ snap, tick, labels, stalls = [], facts = {}, now = new Date(), limits = {}, actors = [], sessionBots = [], labelRules = DEFAULT_LABEL_RULES }) {
  const out = [];
  const add = (state, target, sha = '', extra = {}) => out.push({ key: `${state}:${target ?? ''}`, state, owner: extra.owner ?? STATES[state].owner, target, sha, since: extra.since ?? null });
  const prs = (snap?.prs ?? []).filter((p) => !isCanary(p, labelRules));
  for (const i of snap?.issues ?? []) {
    const l = names(i);
    if (l.includes(labels.bezi)) add('session', i.number);
    else if (l.includes(labels.pripraveno)) add('ve-fronte', i.number);
    // POUCENI(#1876): `prompt:navrh` = parkoviště mimo tok, ne zadání čekající na Chat; zaseknutý STOP u návrhu hlásí dál `stop-ceka-na-vlastnika` (stalls).
    else if (labels.navrh && l.includes(labels.navrh)) continue;
    else if (labels.slouceno && l.includes(labels.slouceno)) add('overeno', i.number);
  }
  for (const s of stalls) {
    if (s.kind === 'fronta-prazdna' || s.kind === 'fronta-mala') add('ve-fronte', null, '', { owner: 'Chat' });
    if (s.kind === 'stop-ceka-na-vlastnika') add('zadani', s.target, '', { owner: OWNER_ROLE });
  }
  const noteTargets = (kind) => new Set((tick?.notes ?? []).filter((n) => n.kind === kind && Number.isInteger(n.target)).map((n) => n.target));
  const waitChat = noteTargets('ceka-na-chat');
  const repairDone = noteTargets('opravar-vycerpano');
  const repairing = new Set((tick?.candidates ?? []).filter((c) => c.druh === 'opravar' && Number.isInteger(c.target)).map((c) => c.target));
  const waitCode = noteTargets('ceka-na-kod');
  const reviewing = new Set((tick?.candidates ?? []).filter((c) => c.druh === 'recenzent' && Number.isInteger(c.target)).map((c) => c.target));
  const brana = new Set((facts.brana ?? []).map(Number));
  const deploy = new Set((facts.nasazeni ?? []).map(Number));
  const person = new Set(stalls.filter((s) => s.kind === 'recenze-clovek').map((s) => s.target));
  const orphanMin = limitOf('sirotek', limits);
  for (const pr of prs) {
    if (person.has(pr.number)) continue; // T258: stall-watch tells the person once, with the reason; a flow row would be a second message (and a reminder)
    const l = names(pr);
    const n = pr.number;
    const s = sha8(pr);
    let parked = false;
    const human = [labels.needsHuman, labels.blocked, labels.needsRebase].some((x) => x && l.includes(x));
    if (human) add('needs-human', n, s);
    else if (deploy.has(n)) add('nasazeni', n, s);
    else if (brana.has(n)) add('brana', n, s);
    else if (l.includes(labels.ready)) add((pr.risk ?? 'B') === 'B' && pr.bApproved !== true ? 'ceka-na-klepnuti-B' : 'ready', n, s);
    else if (waitChat.has(n)) add('ceka-na-chat', n, s);
    else if (repairDone.has(n) || repairing.has(n)) add('opravar', n, s);
    else if (waitCode.has(n)) add('ceka-na-kod', n, s);
    else if (Array.isArray(pr.comments) && hasChatOk(pr, actors)) add('chat-ok', n, s);
    else if ((parked = !reviewing.has(n) && approvedForHead(pr, actors))) add('schvaleno-bez-stitku', n, s);
    else add('recenze-A', n, s);
    // sirotek: otevřené PR bez události > limit a bez needs-human ani záměrně odloženého štítku (vlastník podle poslední značky)
    const last = lastEventMs(pr);
    if (!parked && !(labels.needsHuman && l.includes(labels.needsHuman)) && Number.isFinite(last) && now.getTime() - last >= orphanMin * MIN_MS) {
      out.push({ key: `sirotek:${n}`, state: 'sirotek', owner: orphanOwner(pr, actors, sessionBots), target: n, sha: s, since: new Date(last).toISOString() });
    }
  }
  return out;
}

/** Stav ze watch.json: `first` = { klíč: ISO }, `reported` = klíče už zapsané do journalu (dedup příčina + SHA). */
export function normalizeFlow(raw) {
  const first = {};
  for (const [k, v] of Object.entries(raw?.first && typeof raw.first === 'object' ? raw.first : {}).slice(0, MAX_KEYS)) if (typeof k === 'string' && Number.isFinite(ms(v))) first[k] = v;
  return { first, reported: (Array.isArray(raw?.reported) ? raw.reported : []).filter((k) => typeof k === 'string').slice(0, MAX_KEYS) };
}

/**
 * Krok stínu: doplní `since` (první spatření stavu položky; změna stavu = nový klíč = nový čas), vyhodnotí limity. Nic neposílá.
 * @returns {{ state, rows: {…item, since, limit, overMin}[], over: rows[] }}
 */
export function flowWatchStep({ items, now, state: raw, limits = {} }) {
  const st = normalizeFlow(raw);
  const first = {};
  const rows = items.map((it) => {
    const since = it.since ?? (first[`${it.key}`] = st.first[it.key] ?? now.toISOString());
    const limit = limitOf(it.state, limits);
    const overMin = Math.floor((now.getTime() - ms(since)) / MIN_MS);
    return { ...it, since, limit, overMin };
  });
  const over = rows.filter((r) => r.overMin >= r.limit);
  const keys = new Set(over.map((r) => `${r.key}:${r.sha}`));
  return { state: { first, reported: st.reported.filter((k) => keys.has(k)) }, rows, over };
}
