// Ported from <upstream> scripts/ops/lib/stall-watch.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md); port changes (T2l3) are listed in docs/rozhodnuti/T2l3-hlidace.md
// Port change (T2l3): the owner (OWNER_LOGIN upstream) = `actors` (trust.actors; empty = nobody); the canary label is data (`dispatch.label.canary`, `labelRules`); the notify channel is `notify` = { ok, send(text, { silent, alert }) }
// (the core does not know its kind); the time zone of times / quiet hours / the daytime of the canary is `timeZone` (default DEFAULT_TIME_ZONE). Everything else 1:1.
// scripts/ops/lib/stall-watch.mjs — DLUH-132-HLIDAC-STANI (#1220): Dispečer hlásí do notify kanálu, že Teamwain STOJÍ.
// Vzor: start-watch.mjs (#1092/#1099). Detekce jen z dat, která tick už má (snímek, tick.candidates / tick.notes, kniha entries) — žádné nové volání API.
// Stav (`stallWatch` ve watch.json) drží `first` = kdy tick stání poprvé viděl (per klíč) a `notified` = klíče už oznámené.
// Zpráva jde při překročení limitu JEDNOU (at-most-once: uložit PŘED odesláním); klíč zmizí = smaže se (nové stání = nová zpráva).
// 🔴 Do zprávy jdou jen čísla a názvy druhů — titulky issue / PR a komentáře (data od aktérů) se nikdy nepoužijí.
//
// POUCENI(#1220): oznámení se ukládá PŘED odesláním a bez uložení se neposílá; bez `first` by limit nešel měřit. Test: core/dispatch/__tests__/stall-watch.test.mjs.

import { isActor, quiet } from '#core/approval/recenzent-code.mjs';
import { redactSecrets } from '#core/redact/index.mjs';
import { DEFAULT_TIME_ZONE } from '#core/train/window.mjs';
import { inFlight } from './dispatch-ledger.mjs';
import { hasChatOk } from './work-shared.mjs';
import { isWaitingReview } from './head-facts.mjs';
import { pragueStamp, startWatchTick, resolveRouting, escalationMessage } from './start-watch.mjs';
import { mergeWatchStep } from './merge-watch.mjs';
import { DEFAULT_LABEL_RULES, canaryProblems, isCanary } from './label-rules.mjs';
import { hourInZone } from './dispatch-revize.mjs';
import { stopMark, stopMarks } from './owner-names.mjs';
import { accepts, startsWithMark } from '#core/protocol/tokens.mjs';

const MIN_MS = 60_000;
const MAX_ROWS = 8;
const MAX_KEYS = 200;
/** Výchozí limity v minutách (přepisuje `deploy/dispatch.json` › `stallWatch.limits`). */
export const DEFAULT_LIMITS = Object.freeze({ 'fronta-prazdna': 30, 'ceka-na-chat': 20, 'recenze-clovek': 20, 'opravar-vycerpano': 20, 'oprava-stoji': 30, 'chat-ok-bez-stitku': 30, 'ready-nesloucene': 90, blokovane: 30, 'fronta-mala': 30, 'stop-ceka-na-vlastnika': 30 });

/**
 * POUCENI(#1638): stání „málo práce ve frontě“ (fronta malá / Implementátor bez kandidáta) zůstávají v #1210, ale do eskalace „Teamwain stojí“ nejdou
 * (23. 11. falešný poplach bez čísel, přitom se sloučilo 15 PR); eskalace bez jediného `#N` se neposílá. Test: stall-watch.test.mjs (V52).
 */
export const NO_ESCALATE_KINDS = Object.freeze(['fronta-prazdna', 'fronta-mala']);

/** T258 (#1581): a change no AI may review waits for a person. Its one message carries the reason, so it goes out also with `flowWatch.live` and `state-issue` routing, and no other watch reports the change. */
export const PERSON_KIND = 'recenze-clovek';

/**
 * PULPIT-TICHO-1A (#1709): „linka stojí kvůli čekání na vlastníka“ smí do notify kanálu až po tolika hodinách.
 * Platí jako výchozí, když `notifyRouting.escalateAfterMin` ve work-queue chybí.
 */
export const WAITING_ON_YOU_HOURS = 6;
/** Eskalace (`start-watch.mjs` › escalationMessage) = druh `ceka-na-vlastnika`; ostatní zprávy hlídačů jdou jen do pulpitu. */
export const ESCALATION_RE = /^🔴 Teamwain stojí > /u;
/** Druh pro politiku zvonění podle hlídače: stání / START → eskalace nebo nic; kanárek → 🚨 podvrh; sloučení mimo kapitána → vždy bezpečnost. */
export const watchAlert = {
  stall: (text) => (ESCALATION_RE.test(String(text ?? '')) ? 'ceka-na-vlastnika' : null),
  canary: (text) => (/^🚨/mu.test(String(text ?? '')) ? 'bezpecnost' : null),
  merge: () => 'bezpecnost',
};

/** First line of the comment the Patrol leaves when it hands a decision to a human (the same mark the Patrol routine writes). */
// Port change (T2l4): the mark follows the routine template (owner = first of `trust.actors`, default `vlastník`) - see owner-names.mjs › stopMark.
export const STOP_MARK = stopMark([]);
const ms = (iso) => Date.parse(iso ?? '');
const names = (x) => (x?.labels ?? []).map((l) => (typeof l === 'string' ? l : l?.name));
const sha8 = (pr) => String(pr?.head?.sha ?? '?').slice(0, 8);

const blockingOf = (pr, labels) => [labels.blocked, labels.needsHuman, labels.needsRebase].filter((x) => names(pr).includes(x));
const personKey = (pr) => `${PERSON_KIND}:${pr.number}:${sha8(pr)}`;
/**
 * T258: the changes that wait for a person, `Map(number -> our own text)`. A note of the tick exists only while the change is a candidate (the Chat watch gives none for `minIntervalMin` after each of its runs),
 * so a change already in `state` is held without a note until it is closed, gets a new head, a review (a chat-ok is one; T270: not one that only waits for an independent check) newer than the first sight, `ready` or a blocking label.
 */
export function personRows({ snap, tick, labels, actors = [], labelRules = DEFAULT_LABEL_RULES, state = null }) {
  const prs = (snap?.prs ?? []).filter((p) => !isCanary(p, labelRules) && !blockingOf(p, labels).length);
  const rows = new Map((tick?.notes ?? []).filter((x) => x.kind === PERSON_KIND && prs.some((p) => p.number === x.target)).map((x) => [x.target, x.text]));
  const { first } = normalizeStall(state);
  for (const pr of prs) {
    const key = personKey(pr); const text = state?.person?.[key];
    if (rows.has(pr.number) || !first[key] || typeof text !== 'string' || names(pr).includes(labels.ready)) continue;
    const reviewed = (pr.comments ?? []).some((c) => isActor(c?.user?.login, actors) && startsWithMark(c.body, accepts('heading.review')) && !isWaitingReview(c) && ms(c.created_at) > ms(first[key]));
    if (!reviewed) rows.set(pr.number, text);
  }
  return rows;
}

/**
 * Čistá funkce: aktuálně platná stání. @returns {{ key: string, kind: string, target: number|null, text: string }[]}
 * `labels` = { ready, blocked, needsHuman, needsRebase, pripraveno, bezi, navrh } (názvy štítků z konfigurace), `cap` = strop Implementátora, `minQueue` = minimum `prompt:pripraveno`.
 * `tick.person` = what `watchesTick` really reports to a person (T258, `personRows`); without it the notes of the tick decide.
 */
export function detectStalls({ snap, tick, entries, labels, cap, minQueue = 5, actors = [], labelRules = DEFAULT_LABEL_RULES }) {
  // HLIDAC-TOKU-3A (#1559): kanárek hlídá canary.mjs (2 h přes den) — tady se nepočítá, jinak by se hlásil dvakrát.
  const canaries = new Set((snap?.prs ?? []).filter((p) => isCanary(p, labelRules)).map((p) => p.number));
  const prs = (snap?.prs ?? []).filter((p) => !canaries.has(p.number));
  const issues = snap?.issues ?? [];
  const out = [];
  const prOf = (n) => prs.find((p) => p.number === n);
  const person = tick?.person ?? personRows({ snap, tick, labels, actors, labelRules }); // our own text (locales), never one from GitHub
  const add = (kind, target, suffix, text) => { if (!canaries.has(target) && (kind === PERSON_KIND || !person.has(target))) out.push({ key: `${kind}:${target ?? ''}${suffix ? `:${suffix}` : ''}`, kind, target, text }); };
  const bezi = issues.filter((i) => names(i).includes(labels.bezi)).map((i) => i.number);
  const candidates = tick?.candidates ?? [];
  if (Number.isInteger(cap) && inFlight(entries ?? [], bezi, { druh: 'implementator' }) < cap && !candidates.some((c) => c.druh === 'implementator')) {
    add('fronta-prazdna', null, '', 'Implementátor má volné místo, ale není co spustit');
  }
  for (const [n, text] of person) add(PERSON_KIND, n, sha8(prOf(n)), text);
  for (const n of (tick?.notes ?? []).filter((x) => x.kind === 'ceka-na-chat' && Number.isInteger(x.target))) add('ceka-na-chat', n.target, sha8(prOf(n.target)), `PR #${n.target} čeká na chat-ok`);
  for (const n of (tick?.notes ?? []).filter((x) => x.kind === 'opravar-vycerpano' && Number.isInteger(x.target))) add('opravar-vycerpano', n.target, sha8(prOf(n.target)), `PR #${n.target} má nové „RECENZE — oprav“, ale Opravář vyčerpal pokusy (opravar-2) — rozhodne Chat`);
  for (const c of candidates.filter((x) => x.druh === 'opravar' && Number.isInteger(x.target))) add('oprava-stoji', c.target, String(c.keyPart ?? '?').slice(0, 8), `PR #${c.target} čeká na Opraváře`);
  for (const pr of prs) {
    const l = names(pr);
    const blocking = blockingOf(pr, labels);
    if (blocking.length) add('blokovane', pr.number, sha8(pr), `PR #${pr.number} je blokované (${blocking.join(', ')})`);
    else if (l.includes(labels.ready)) add('ready-nesloucene', pr.number, sha8(pr), `PR #${pr.number} má ready-to-ship, ale není sloučené`);
    else if (Array.isArray(pr.comments) && hasChatOk(pr, actors)) add('chat-ok-bez-stitku', pr.number, sha8(pr), `PR #${pr.number} má chat-ok, ale ne ready-to-ship`);
  }
  // NONSTOP-1 (#1294): poslední komentář `## DEN — STOP → <vlastník>` = Hlídka předala rozhodnutí člověku; klíč na komentář → jedna zpráva.
  // POUCENI(#1361): jen u issue se štítkem návrhu — 16. 11. bylo #1341 zpět `pripraveno`, ale starý STOP komentář držel poplach 2,5 h.
  for (const i of issues.filter((x) => !labels.navrh || names(x).includes(labels.navrh))) {
    const last = (i.comments ?? []).at(-1);
    if (isActor(last?.user?.login, actors) && startsWithMark(last.body, stopMarks(actors))) add('stop-ceka-na-vlastnika', i.number, String(last.id ?? ms(last.created_at)), `#${i.number} DEN — STOP čeká na vaše rozhodnutí${snap?.repo ? `: https://github.com/${snap.repo}/issues/${i.number}` : ''}`);
  }
  const queued = issues.filter((i) => names(i).includes(labels.pripraveno)).length;
  if (queued < minQueue) add('fronta-mala', null, '', `ve frontě je jen ${queued} issue (minimum ${minQueue})`);
  return out;
}

/** Stav ze watch.json: `first` = { klíč: ISO čas }, `notified` = pole klíčů; ostatní zahodit. */
export function normalizeStall(raw) {
  const first = {};
  for (const [k, v] of Object.entries(raw?.first && typeof raw.first === 'object' ? raw.first : {}).slice(0, MAX_KEYS)) if (typeof k === 'string' && Number.isFinite(ms(v))) first[k] = v;
  const keys = (a) => (Array.isArray(a) ? a : []).filter((k) => typeof k === 'string').slice(0, MAX_KEYS);
  return { first, notified: keys(raw?.notified), escalated: keys(raw?.escalated) };
}

const limitOf = (kind, limits) => (Number.isFinite(limits?.[kind]) && limits[kind] > 0 ? limits[kind] : DEFAULT_LIMITS[kind]);
const rowText = (s, first, limits, timeZone = DEFAULT_TIME_ZONE) => `⏸️ Stojí: ${s.text} — od ${pragueStamp(first, timeZone)} (limit ${limitOf(s.kind, limits)} min)`;
/** Zpráva: jedna na tick, nejvýš MAX_ROWS řádků (poslední může být „… a N dalších“). */
export const stallMessage = (due, first, limits, timeZone = DEFAULT_TIME_ZONE) => {
  const rows = due.slice(0, due.length > MAX_ROWS ? MAX_ROWS - 1 : MAX_ROWS).map((s) => rowText(s, first[s.key], limits, timeZone));
  if (due.length > MAX_ROWS) rows.push(`⏸️ … a ${due.length - rows.length} dalších stání`);
  return rows.join('\n');
};

/**
 * Krok hlídače v ticku. `send(text, silent)` = notify kanál (null = jen vyhodnotit, např. `stav`, nic se nezapisuje); `save(state)` = okamžité uložení stavu.
 * `listedOnly` (T258) = oznámená jsou jen vypsaná stání, zbytek z „… a N dalších“ jde příští tick.
 * Selhání uložení = nepošle se; selhání notify kanálu = zkusí se příští tick (bez duplicity). @returns {{ state, lines, active }} `active` = řádky stání nad limitem.
 */
export async function stallWatchStep({ stalls, now, state: raw, limits = {}, send = null, save = null, routing = null, timeZone = DEFAULT_TIME_ZONE, listedOnly = false }) {
  const st = normalizeStall(raw);
  const lines = [];
  const keys = new Set(stalls.map((s) => s.key));
  const first = {};
  for (const s of stalls) first[s.key] = send ? (st.first[s.key] ?? now.toISOString()) : (st.first[s.key] ?? null);
  const notified = new Set(st.notified.filter((k) => keys.has(k)));
  const escalated = new Set(st.escalated.filter((k) => keys.has(k)));
  const snapshot = () => ({ first: Object.fromEntries(Object.entries(first).filter(([, v]) => v)), notified: [...notified], ...(escalated.size ? { escalated: [...escalated] } : {}) });
  const quietRoute = routing?.stateIssueOnly === true; // TG-MENE-2 (#1484): stav „oznámeno“ se ukládá dál, do notify kanálu jen eskalace
  const over = stalls.filter((s) => first[s.key] && now.getTime() - ms(first[s.key]) >= limitOf(s.kind, limits) * MIN_MS);
  const short = (err) => String(err?.message ?? err).replace(/\s+/g, ' ').slice(0, 60);
  const due = over.filter((s) => !notified.has(s.key));
  if (send && quietRoute) {
    for (const s of due) notified.add(s.key);
    // POUCENI(#1484): eskalace stejně at-most-once jako zpráva (uložit PŘED odesláním); jen čísla `#N`, nikdy titulky.
    const limit = (routing.escalateAfterMin ?? WAITING_ON_YOU_HOURS * 60) * MIN_MS;
    const esc = over.filter((s) => !NO_ESCALATE_KINDS.includes(s.kind) && Number.isInteger(s.target) && !escalated.has(s.key) && now.getTime() - ms(first[s.key]) >= limit);
    let ok = true;
    for (const s of esc) escalated.add(s.key);
    if (save && (due.length || esc.length || Object.keys(first).join() !== Object.keys(st.first).join())) { try { save(snapshot()); } catch (err) { ok = false; for (const s of esc) escalated.delete(s.key); lines.push(`hlídač stání: stav nejde uložit (${short(err)}) — zkusí se příště`); } }
    if (ok && esc.length) {
      try { await send(escalationMessage(esc.map((s) => s.target), routing.escalateAfterMin), false); } catch (err) {
        for (const s of esc) escalated.delete(s.key);
        if (save) { try { save(snapshot()); } catch { /* raději ztratit než opakovat */ } }
        lines.push(`hlídač stání: notify eskalace selhal (${short(err)}) — zkusí se příště`);
      }
    }
  } else if (send && due.length) {
    const text = stallMessage(due, first, limits, timeZone);
    const told = listedOnly && due.length > MAX_ROWS ? due.slice(0, MAX_ROWS - 1) : due;
    for (const s of told) notified.add(s.key);
    let saved = true;
    // POUCENI(#1220): „oznámeno“ se uloží PŘED odesláním (at-most-once, vzor #1099); stav nejde uložit = neposílat.
    if (save) { try { save(snapshot()); } catch (err) { saved = false; for (const s of told) notified.delete(s.key); lines.push(`hlídač stání: stav nejde uložit (${short(err)}) — zkusí se příště`); } }
    if (saved) {
      try { await send(text, quiet(now, timeZone)); } catch (err) {
        for (const s of told) notified.delete(s.key);
        if (save) { try { save(snapshot()); } catch { /* raději ztratit zprávu než ji opakovat */ } }
        lines.push(`hlídač stání: notify selhal (${short(err)}) — zkusí se příště`);
      }
    }
  } else if (send && save && (Object.keys(first).join() !== Object.keys(st.first).join() || notified.size !== st.notified.length || escalated.size !== st.escalated.length)) {
    try { save(snapshot()); } catch { /* stav se uloží příští tick */ }
  }
  return { state: snapshot(), lines, active: over.map((s) => rowText(s, first[s.key], limits, timeZone).replace('⏸️ Stojí:', '⏸️ stojí:')) };
}

/**
 * Napojení v ticku Dispečera (nahrazuje `startWatchTick`): hlídač START (jen cíle, které mají teď `prompt:bezi`, bod 89) + hlídač stání + hlídač sloučení (#1438).
 * `notify` = { ok, send(text, { silent, alert }) } (adaptér notify), `live` = tick (ne `stav`). `cfg.stallWatch.enabled === false` / `cfg.mergeWatch.enabled === false` = žádná zpráva a žádný stav daného hlídače.
 * @returns {Promise<{ state: object, missing: object[], lines: string[], stallLines: string[] }>}  `state` se rozprostře do watch.json
 */
export async function watchesTick(args) {
  const { client, now, watchFile, read, write, cfg, notify, live } = args;
  // PULPIT-TICHO-1A (#1709): každý hlídač posílá přes politiku zvonění (adaptér rozhodne); do notify kanálu jen druhy z `watchAlert`.
  const sendAs = (alertOf) => (live && notify?.ok && typeof notify.send === 'function' ? (text, silent, alert = alertOf(text)) => notify.send(text, { silent, alert }) : null);
  const send = sendAs(watchAlert.merge);
  const r0 = await startStallTick({ ...args, send: sendAs(watchAlert.stall) });
  const r = await canaryTick({ ...args, send: sendAs(watchAlert.canary) }, r0);
  // ALARM-SLOUCENI-MIMO-KAPITANA (#1438): hlídač sloučení za hlídačem stání; chyba = řádek, tick nepadá (vzor POUCENI(#1270)).
  const mc = cfg?.mergeWatch;
  if (!mc || mc.enabled === false) return r;
  let prev; try { prev = read(watchFile)?.mergeWatch; } catch { prev = undefined; }
  try {
    const save = send ? (st) => write(watchFile, { ...read(watchFile), mergeWatch: st }) : null;
    const m = await mergeWatchStep({ gh: client, now, state: prev, cfg: mc, send, save, timeZone: args.timeZone });
    return { ...r, state: { ...r.state, ...(m.state ? { mergeWatch: m.state } : {}) }, lines: [...r.lines, ...m.lines] };
  } catch (err) {
    return { ...r, state: { ...r.state, ...(prev ? { mergeWatch: prev } : {}) }, lines: [...r.lines, `hlídač sloučení: chyba (${redact(err)}) — přeskočeno`] };
  }
}

// HLIDAC-TOKU-3A (#1559): hlídač kanárka — jen data snímku (fakta kanárka načte loadLabelFacts), do zprávy jen čísla PR, minuty a pevné stavy.
export const CANARY_STALL_MIN = 120;
const CANARY_KEYS = 50;
/** Přes den = 07:00–19:59 v pásmu projektu. */
export const canaryDaytime = (now, timeZone = DEFAULT_TIME_ZONE) => { const h = hourInZone(now, timeZone); return h >= 7 && h < 20; };
/** Stav otevřeného kanárka (pevné názvy). */
export function canaryState(pr, labels) {
  const l = names(pr);
  for (const [k, t] of [['blocked', 'brána (ship-blocked)'], ['needsHuman', 'needs-human'], ['needsRebase', 'needs-rebase'], ['ready', 'ready, čeká na kapitána']]) if (labels?.[k] && l.includes(labels[k])) return t;
  return pr?.draft ? 'draft, čeká na podpis' : 'kapitán (mimo draft)';
}
/** Alarmy: podvržený kanárek (problém přesného diffu nad načtenými fakty) a kanárek otevřený ≥ CANARY_STALL_MIN přes den. @returns {{ key, text }[]} */
export function canaryAlarms({ prs = [], now, repo, labels, labelRules = DEFAULT_LABEL_RULES, timeZone = DEFAULT_TIME_ZONE }) {
  const out = [];
  for (const pr of prs.filter((p) => isCanary(p, labelRules))) {
    const bad = canaryProblems(pr, { repo, rules: labelRules });
    // Chyba čtení faktů = jen bez podpisu (fail closed); „podvržen“ až nad načteným diffem.
    if (bad.length && pr.canary && !pr.canary.error) out.push({ key: `podvrh:${pr.number}:${sha8(pr)}`, text: `🚨 Kanárek podvržen: PR #${pr.number} má štítek ${labelRules.canary.label}, ale ${bad[0]} — podpis Dispečerem nedostane` });
    const age = Math.floor((now.getTime() - ms(pr.created_at)) / MIN_MS);
    if (Number.isFinite(age) && age >= CANARY_STALL_MIN && canaryDaytime(now, timeZone)) out.push({ key: `stoji:${pr.number}`, text: `🐤 Kanárek stojí ${age} min v ${canaryState(pr, labels)} (PR #${pr.number})` });
  }
  return out;
}
/** Krok hlídače kanárka; at-most-once jako POUCENI(#1220): stav PŘED odesláním, bez uložení se neposílá. `send` null = jen vyhodnotit. */
export async function canaryWatchStep({ snap, now, state: raw, labels, send = null, save = null, labelRules = DEFAULT_LABEL_RULES, timeZone = DEFAULT_TIME_ZONE }) {
  const st = { notified: (Array.isArray(raw?.notified) ? raw.notified : []).filter((k) => typeof k === 'string').slice(-CANARY_KEYS) };
  const alarms = canaryAlarms({ prs: snap?.prs ?? [], now, repo: snap?.repo, labels, labelRules, timeZone });
  const due = alarms.filter((a) => !st.notified.includes(a.key));
  const lines = alarms.map((a) => `kanárek: ${a.text}`);
  if (!send || due.length === 0) return { state: st, lines };
  const next = { notified: [...st.notified, ...due.map((a) => a.key)].slice(-CANARY_KEYS) };
  if (save) { try { save(next); } catch { return { state: st, lines: [...lines, 'kanárek: stav nejde uložit — zkusí se příště'] }; } }
  try { await send(due.map((a) => a.text).join('\n'), false); } catch { lines.push('kanárek: notify selhal — zpráva se neopakuje (at-most-once)'); }
  return { state: next, lines };
}

/** HLIDAC-TOKU-3A (#1559): hlídač kanárka (`cfg.canaryWatch`, stav `canaryWatch` ve watch.json); chyba = řádek, tick nepadá. */
async function canaryTick({ now, watchFile, read, write, snap, cfg, train, repair, send, labelRules, timeZone }, r) {
  const cc = cfg?.canaryWatch;
  if (!cc || cc.enabled === false) return r;
  let prev; try { prev = read(watchFile)?.canaryWatch; } catch { prev = undefined; }
  try {
    const labels = { ready: train?.labels?.ready, blocked: train?.labels?.blocked, needsHuman: repair?.labels?.needsHuman, needsRebase: repair?.labels?.needsRebase };
    const save = send ? (st) => write(watchFile, { ...read(watchFile), canaryWatch: st }) : null;
    const c = await canaryWatchStep({ snap, now, state: prev, labels, send, save, labelRules, timeZone });
    return { ...r, state: { ...r.state, canaryWatch: c.state }, lines: [...r.lines, ...c.lines] };
  } catch (err) {
    return { ...r, state: { ...r.state, ...(prev ? { canaryWatch: prev } : {}) }, lines: [...r.lines, `hlídač kanárka: chyba (${redact(err)}) — přeskočeno`] };
  }
}

/**
 * POUCENI(#1896): `flowWatch.live: true` = notify kanál o stání posílá jen hlídač toku (flow-report.mjs); detekce a stav stall-watch běží dál
 * (řádky v #1210, vstup pro tok), odesílač je jen ztlumený. `live: false` = dnešní chování. Test: stall-watch.test.mjs (HLIDAC-TOKU-4).
 */
export const flowLive = (cfg) => cfg?.flowWatch?.live === true && cfg.flowWatch.enabled !== false;
const muted = async () => ({ muted: true });
/** T258: the part of the stall state that belongs to the person rows (`mine`) or to the rest; the two parts are evaluated and saved separately. */
const statePart = (raw, mine) => {
  const st = normalizeStall(raw);
  const own = (k) => k.startsWith(`${PERSON_KIND}:`) === mine;
  return { first: Object.fromEntries(Object.entries(st.first).filter(([k]) => own(k))), notified: st.notified.filter(own), escalated: st.escalated.filter(own) };
};
const joinState = (a, b) => { const escalated = [...(a.escalated ?? []), ...(b.escalated ?? [])]; return { first: { ...a.first, ...b.first }, notified: [...a.notified, ...b.notified], ...(escalated.length ? { escalated } : {}) }; };

/** T258: a notify adapter returns its failure (`{ sent: false, error }`) instead of throwing. A webhook that reached at least one of its targets did tell somebody: repeating would send the message again and again. */
const mustArrive = (send) => async (text, silent) => {
  const r = await send(text, silent, 'ceka-na-vlastnika');
  if (r?.error && !(r.delivered > 0)) throw new Error(redact(r.error));
};

const redact = (err) => redactSecrets(String(err?.message ?? err), { marker: '[redacted]' }).slice(0, 120);

async function startStallTick({ client, entries, now, watchFile, read, write, snap, tick, cfg, wq, train, repair, send, live, actors = [], labelRules = DEFAULT_LABEL_RULES, timeZone = DEFAULT_TIME_ZONE }) {
  const routing = resolveRouting(wq);
  const bezi = new Set((snap?.issues ?? []).filter((i) => names(i).includes(wq.labels.state.bezi)).map((i) => i.number));
  const sw = await startWatchTick({ client, entries, now, watchFile, send, read, write, active: bezi, issues: snap?.issues ?? null, bezi: wq.labels.state.bezi, pripraveno: wq.labels.state.pripraveno, routing, actors, timeZone });
  const sc = cfg.stallWatch;
  const off = !sc || sc.enabled === false;
  const report = (rows) => { if (tick) tick.person = rows; }; // T258: the flow watch reads the same `tick` after us and leaves out only what is reported here
  report(new Map());
  if (off && !flowLive(cfg)) return { state: { startWatch: sw.state }, missing: sw.missing, lines: sw.lines, stallLines: [...sw.unclaimedLines] };
  // POUCENI(#1270): chyba hlídače stání = řádek, tick nepadá (vzor start-watch); stav stání zůstane z minulého ticku.
  let prevState; try { prevState = read(watchFile)?.stallWatch; } catch { prevState = undefined; }
  try {
    const labels = { ready: train.labels.ready, blocked: train.labels.blocked, needsHuman: repair.labels.needsHuman, needsRebase: repair.labels.needsRebase, pripraveno: wq.labels.state.pripraveno, bezi: wq.labels.state.bezi, navrh: wq.labels.state.navrh };
    const person = personRows({ snap, tick, labels, actors, labelRules, state: prevState });
    report(person);
    const stalls = detectStalls({ snap, tick, entries, labels, cap: wq.limits.maxParallelSessions, minQueue: sc?.minQueue, actors, labelRules });
    const save = send ? (st) => write(watchFile, { ...read(watchFile), stallWatch: st }) : null;
    const texts = Object.fromEntries((snap?.prs ?? []).filter((p) => person.has(p.number)).map((p) => [personKey(p), person.get(p.number)]));
    const whole = (a, b) => ({ ...joinState(a, b), ...(person.size ? { person: texts } : {}) });
    const step = (mine, how) => stallWatchStep({ stalls: stalls.filter((s) => (s.kind === PERSON_KIND) === mine && (mine || !off)), now, state: statePart(prevState, mine), limits: sc?.limits, timeZone, ...how });
    const r = await step(false, { send: send && flowLive(cfg) ? muted : send, save: save && ((st) => save(whole(st, statePart(prevState, true)))), routing });
    const p = await step(true, { send: send && mustArrive(send), save: save && ((st) => save(whole(r.state, st))), listedOnly: true }); // T258: never muted, the flow watch keeps silent about these
    if (live && !send) report(new Map()); // no channel = nothing is reported here
    return { state: { startWatch: sw.state, ...(off && !Object.keys(p.state.first).length ? {} : { stallWatch: whole(r.state, p.state) }) }, missing: sw.missing, lines: [...sw.lines, ...r.lines, ...p.lines], stallLines: [...sw.unclaimedLines, ...p.active, ...r.active] };
  } catch (err) {
    report(new Map());
    return { state: { startWatch: sw.state, ...(prevState ? { stallWatch: prevState } : {}) }, missing: sw.missing, lines: [...sw.lines, `hlídač stání: chyba (${redact(err)}) — přeskočeno`], stallLines: [...sw.unclaimedLines] };
  }
}
