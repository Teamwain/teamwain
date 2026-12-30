// Ported from <upstream> scripts/ops/lib/start-watch.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md); port changes (T2l1a) are listed in docs/rozhodnuti/T2l1a-spousteni.md
// scripts/ops/lib/start-watch.mjs — DLUH-1B-STAV-START (#1092, bod 40): Dispečer hlídá, že spuštěná session opravdu začala.
// Pravidlo Teamwain: první krok session = komentář `## START — Issue #N …` od důvěryhodného autora (`trust.actors`; poučení 26). Po úspěšném `/fire` (live, HTTP 200)
// bez takového komentáře do 30 min jde JEDNA zpráva do notify kanálu (tiše 22:00–07:00). Ručně spuštěné sessions (bez záznamu `fire`) se nehlídají.
// 🔴 Jen čtení GitHubu (readOnlyGh). Z GitHubu se bere jen autor, začátek komentáře a čas — text se nikdy nepoužije jako pokyn
// a do zprávy jde jen číslo, jméno Routine a čas Praha. Stav „už oznámeno“ drží tick v `watch.json` (píše ho jen tick, ledger se nemění).
//
// POUCENI(#1092): hlídají se jen záznamy Implementátora (Routine „Issue #N Cloud“) — Routines Recenzenta / Opraváře / Dorovnání START
// nepíšou, hlídání by u nich dalo falešné poplachy. Test: core/dispatch/__tests__/start-watch.test.mjs.

// Port change (T2l1a): OWNER_LOGIN (a constant in upstream head-facts.mjs) = `actors` (trust.actors; empty = nobody = every fire looks START-less, so the alarm is noisy, never silent);
// the time zone of the messages / the night quiet = `timeZone` (default DEFAULT_TIME_ZONE as in core/train/window.mjs).
import { isActor, quiet } from '#core/approval/recenzent-code.mjs';
import { readOnlyGh } from '#core/approval/recenzent-signer.mjs';
import { DEFAULT_TIME_ZONE } from '#core/train/window.mjs';
import { emit, startsWithMark } from '#core/protocol/tokens.mjs';
import { isStarted } from './started.mjs';

export const START_MARK = emit('heading.start'); // same text in every language
export const WATCH_DRUHY = Object.freeze(['implementator']);
export const WATCH_WINDOW_MS = 86_400_000;
export const UNCLAIMED_MINUTES = 20;
export const UNCLAIMED_RETRY_WINDOW_MS = 86_400_000; // DLUH-173: nový pokus 1× za 24 h na klíč
const MIN_MS = 60_000;
const MAX_NOTE = 10;

const ms = (iso) => Date.parse(iso ?? '');
/** Klíč záznamu `fire`: čas spuštění + klíč evidence (jeden řádek evidence = jedno spuštění). */
export const fireId = (e) => `${e?.ts}|${e?.key ?? ''}`;
const startsWith = (c, mark) => startsWithMark(c?.body, mark);

/** Záznam `fire` k hlídání: živé spuštění, které API přijalo (adapter reported a started session), druh z WATCH_DRUHY, čitelný čas, ne z budoucnosti, do 24 h. */
export function isWatchedFire(e, now) {
  if (!e || e.mode !== 'live' || !isStarted(e) || !WATCH_DRUHY.includes(e.druh)) return false;
  const age = now.getTime() - ms(e.ts);
  return Number.isFinite(age) && age >= 0 && age < WATCH_WINDOW_MS && Number.isInteger(e.target) && e.target > 0;
}

/** Komentář `## START` od jednoho z `actors` novější než `firedAt` (jiný autor ani starší START se nepočítá). */
export const hasStartAfter = (comments, firedAt, actors) => (comments ?? []).some((c) => isActor(c?.user?.login, actors) && startsWith(c, START_MARK) && ms(c.created_at) > ms(firedAt));

/** Komentáře cíle ze snímku (issue i PR); `undefined` = snímek komentáře nenačetl → nelze rozhodnout (žádný poplach). */
const commentsOf = (target, issues, prs) => {
  const hit = [...(issues ?? []), ...(prs ?? [])].find((x) => x?.number === target && Array.isArray(x.comments));
  return hit?.comments;
};

/**
 * Čistá funkce nad snímkem: které záznamy `fire` mají START a které ne.
 * @param {{ entries: object[], issues: object[], prs: object[], now: Date, minutes?: number, skip?: Set<string>|string[] }} o  `skip` = id už vyřízených (START viděn)
 * @returns {{ missing: {id,target,firedAt,routine}[], seen: string[] }}  `missing` = bez START a uplynulo ≥ `minutes`
 */
export function evaluateStarts({ entries, issues, prs, now, minutes = 30, skip = [], actors = [] }) {
  const skipped = new Set(skip);
  const missing = [];
  const seen = [];
  for (const e of entries ?? []) {
    if (!isWatchedFire(e, now) || skipped.has(fireId(e))) continue;
    const comments = commentsOf(e.target, issues, prs);
    if (!comments) continue;
    if (hasStartAfter(comments, e.ts, actors)) { seen.push(fireId(e)); continue; }
    if (now.getTime() - ms(e.ts) >= minutes * MIN_MS) missing.push({ id: fireId(e), target: e.target, firedAt: e.ts, routine: e.routine });
  }
  return { missing, seen };
}

const labelNames = (i) => (i?.labels ?? []).map((l) => (typeof l === 'string' ? l : l?.name));

/**
 * DLUH-159: spuštěná session (`fire`, `ceka`), která si do `minutes` nevzala štítek `bezi` — cíl má ve snímku pořád `pripraveno` a `bezi` nemá.
 * POUCENI(#1277): claim selhal = bez `prompt:bezi` → hlídač START ho zahodí jako `gone`; `pripraveno` je nutné, jinak by hlásil i issue po dokončení (`prompt:review`).
 * @returns {{ id, target, firedAt, routine }[]}
 */
export function unclaimedStarts({ entries, issues, now, minutes = UNCLAIMED_MINUTES, bezi, pripraveno }) {
  if (!bezi || !pripraveno || !Array.isArray(issues)) return [];
  return (entries ?? []).filter((e) => isUnclaimedFire(e, { issues, now, minutes, bezi, pripraveno }))
    .map((e) => ({ id: fireId(e), target: e.target, firedAt: e.ts, routine: e.routine, retry: otherUnclaimedCount(entries, e, now) === 0 }));
}

/**
 * DLUH-173: sdílený predikát nepřevzatého spuštění (jediné místo — hlídač START i uvolnění místa v evidenci se nerozejdou).
 * Živé `fire` Implementátora (HTTP 200, do 24 h), výsledek `ceka` (nebo už uzavřené `neprevzato`), starší než `minutes`;
 * cíl ve snímku má `pripraveno` a nemá `bezi` (POUCENI(#1277) výše).
 */
export function isUnclaimedFire(e, { issues, now, minutes = UNCLAIMED_MINUTES, bezi, pripraveno }) {
  if (!bezi || !pripraveno || !Array.isArray(issues)) return false;
  if (!isWatchedFire(e, now) || !['ceka', 'neprevzato'].includes(e.vysledek) || now.getTime() - ms(e.ts) < minutes * MIN_MS) return false;
  const issue = issues.find((i) => i?.number === e.target);
  return Boolean(issue) && !labelNames(issue).includes(bezi) && labelNames(issue).includes(pripraveno);
}

/** Počet uzavřených `neprevzato` téhož klíče za posledních 24 h (živý režim); `except` = záznam, který se nepočítá (sám sebe). */
export function unclaimedCount(entries, key, now, except = null) {
  return (entries ?? []).filter((x) => x !== except && x.mode === 'live' && x.key === key && x.vysledek === 'neprevzato'
    && now.getTime() - ms(x.vysledekTs ?? x.ts) < UNCLAIMED_RETRY_WINDOW_MS).length;
}
const otherUnclaimedCount = (entries, e, now) => unclaimedCount(entries, e.key, now, e);

const cleanRoutine = (r) => String(r ?? '?').replace(/[^\w-]/g, '').slice(0, 40);
export const unclaimedMessage = (m, minutes = UNCLAIMED_MINUTES, timeZone = DEFAULT_TIME_ZONE) => `🚦 #${m.target}: Routine ${cleanRoutine(m.routine)} spuštěna ${pragueStamp(m.firedAt, timeZone)}, štítek ${emit('label.bezi')} nepřevzat do ${minutes} min — session asi skončila před claim; zkontrolujte „Issue #${m.target} Cloud“${m.retry ? ' — Dispečer to zkusí 1× znovu' : ''}`;

/** `missingStarts` ze zadání: jen seznam `[{ target, firedAt, routine }]` (+ `id` pro dedupe). */
export const missingStarts = (o) => evaluateStarts(o).missing;

/** Čas Praha `D. M. HH:MM` (API vrací UTC, poučení 35). */
export function pragueStamp(iso, timeZone = DEFAULT_TIME_ZONE) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('cs-CZ', { timeZone, day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date(iso)).map((p) => [p.type, p.value]));
  return `${parts.day}. ${parts.month}. ${parts.hour}:${parts.minute}`;
}

/** Zpráva do notify kanálu: jen číslo, jméno Routine a čas Praha — nic z GitHubu. */
export const startMessage = (m, minutes = 30, timeZone = DEFAULT_TIME_ZONE) => `⏳ #${m.target}: Routine ${cleanRoutine(m.routine)} spuštěna ${pragueStamp(m.firedAt, timeZone)}, START nepřišel do ${minutes} min — zkontrolujte session „Issue #${m.target} Cloud“`;

/** Stav hlídače ze souboru watch.json: jen pole id (řetězce), ostatní zahodit. */
export function normalizeState(raw) {
  const ids = (a) => (Array.isArray(a) ? a.filter((x) => typeof x === 'string').slice(0, 500) : []);
  return { notified: ids(raw?.notified), seen: ids(raw?.seen), unclaimed: ids(raw?.unclaimed), escalated: ids(raw?.escalated) };
}

const DEFAULT_ESCALATE_MIN = 360;
/**
 * TG-MENE-2 (#1484): kam jdou hlášení stání / START. `deploy/work-queue.json` › `notifyRouting.watches`: `"state-issue"` = jen stavové issue #1210 (+ eskalace),
 * cokoli jiného nebo chybějící = `"notify"` (dnešní chování, fail safe).
 * @returns {{ stateIssueOnly: boolean, escalateAfterMin: number }}
 */
export function resolveRouting(wq) {
  const r = wq?.notifyRouting;
  const min = Number.isFinite(r?.escalateAfterMin) && r.escalateAfterMin > 0 ? r.escalateAfterMin : DEFAULT_ESCALATE_MIN;
  return { stateIssueOnly: r?.watches === 'state-issue', escalateAfterMin: min };
}

/** TG-MENE-2: stupně, jejichž změna nejde do notify kanálu (jen #1210) při `state-issue`; 🔴 / ⛔ vždy do notify kanálu. */
export const stageIsQuiet = (wq, stage) => resolveRouting(wq).stateIssueOnly && (stage === '🟢' || stage === '🟡');

/** Eskalační zpráva: jen čísla `#N` (žádný titulek ani text z GitHubu). */
export function escalationMessage(targets, escalateAfterMin = DEFAULT_ESCALATE_MIN) {
  const nums = [...new Set((targets ?? []).filter(Number.isInteger))].slice(0, 10);
  const h = Math.round((escalateAfterMin / 60) * 10) / 10;
  return `🔴 Teamwain stojí > ${h} h${nums.length ? `: ${nums.map((n) => `#${n}`).join(', ')}` : ''} → otevřete projekt na GitHubu a podívejte se, na co se tam čeká`;
}

/** Id starší než 24 h se ze stavu zahodí (takové záznamy se už nehlídají). */
const prune = (ids, now) => ids.filter((id) => now.getTime() - ms(String(id).split('|')[0]) < WATCH_WINDOW_MS);

/**
 * Krok hlídače v ticku: pro záznamy `fire` starší než `minutes` (a nevyřízené) načte komentáře cíle (jen GET), vyhodnotí a oznámí.
 * `send(text)` = odeslání notify kanálu (null = jen vyhodnotit, např. `stav`); selhání = řádek, id se NEoznačí (zkusí se příští tick).
 * `save(state)` = okamžité uložení stavu (před každým odesláním; vyhodí-li, zpráva se nepošle).
 * Chyba čtení jednoho cíle = řádek bez textu chyby a záznam se zkusí znovu; tick nepadá.
 * @returns {Promise<{ state, missing, lines }>}  `missing` = všechny dnes chybějící START (i už oznámené) pro řádek `bez START` ve `stav`
 */
export async function startWatchStep({ client, entries, now, state: raw, minutes = 30, send = null, save = null, active = null, issues: snapIssues = null, bezi = null, pripraveno = null, routing = null, actors = [], timeZone = DEFAULT_TIME_ZONE }) {
  const state = normalizeState(raw);
  const quietRoute = routing?.stateIssueOnly === true; // TG-MENE-2: stav „oznámeno“ se ukládá dál, jen se neposílá
  const lines = [];
  const all = (entries ?? []).filter((e) => isWatchedFire(e, now) && !state.seen.includes(fireId(e)) && now.getTime() - ms(e.ts) >= minutes * MIN_MS);
  // DLUH-132 (bod 89): hlásí se jen cíl, který má TEĎ `prompt:bezi` (`active` = množina čísel ze snímku; null = bez filtru); ostatní se tiše vyřídí.
  const gone = active ? all.filter((e) => !active.has(e.target)) : [];
  const due = active ? all.filter((e) => active.has(e.target)) : all;
  const gh = readOnlyGh(client);
  const fetched = [];
  for (const target of [...new Set(due.map((e) => e.target))]) {
    try { fetched.push({ number: target, comments: await gh.paginate(`/issues/${target}/comments`) }); } catch (err) { lines.push(`hlídač START: komentáře #${target} nejdou přečíst (HTTP ${err?.status ?? '?'}) — zkusí se příště`); }
  }
  const { missing, seen } = evaluateStarts({ entries, issues: fetched, prs: [], now, minutes, skip: state.seen, actors });
  const notified = new Set(state.notified);
  for (const id of seen) notified.delete(id);
  const unclaimed = unclaimedStarts({ entries, issues: snapIssues, now, bezi, pripraveno });
  const unclaimedDone = new Set(state.unclaimed);
  const escalatedDone = new Set(state.escalated);
  const snapshot = () => ({ notified: prune([...notified], now), seen: prune([...state.seen, ...seen, ...gone.map(fireId)], now), unclaimed: prune([...unclaimedDone], now), ...(escalatedDone.size ? { escalated: prune([...escalatedDone], now) } : {}) });
  const short = (err) => String(err?.message ?? err).replace(/\s+/g, ' ').slice(0, 60);
  // TG-MENE-2: jediná zpráva do notify kanálu v režimu state-issue — START chybí / nepřevzat déle než `escalateAfterMin`; at-most-once (uložit PŘED odesláním, vzor POUCENI(#1099)).
  async function escalateStarts() {
    const limit = (routing.escalateAfterMin ?? DEFAULT_ESCALATE_MIN) * MIN_MS;
    const old = [...missing, ...unclaimed].filter((m) => now.getTime() - ms(m.firedAt) >= limit);
    const idOf = (m) => `${m.firedAt}|esc|${m.target}`; // začíná časem (prune po 24 h)
    const ids = [...new Set(old.map(idOf))].filter((id) => !escalatedDone.has(id));
    if (!ids.length) return;
    const targets = old.filter((m) => ids.includes(idOf(m))).map((m) => m.target);
    for (const id of ids) escalatedDone.add(id);
    if (save) { try { save(snapshot()); } catch (err) { for (const id of ids) escalatedDone.delete(id); lines.push(`hlídač START: stav nejde uložit (${short(err)}) — eskalace se neposílá, zkusí se příště`); return; } }
    try { await send(escalationMessage(targets, routing.escalateAfterMin), false); } catch (err) {
      for (const id of ids) escalatedDone.delete(id);
      if (save) { try { save(snapshot()); } catch { /* raději ztratit než opakovat */ } }
      lines.push(`hlídač START: notify eskalace selhal (${short(err)}) — zkusí se příště`);
    }
  }
  for (const m of missing.filter((x) => !notified.has(x.id))) {
    if (!send) continue;
    if (quietRoute) { notified.add(m.id); continue; }
    // POUCENI(#1099): „oznámeno“ se uloží PŘED odesláním (at-most-once) — pád ticku po odeslání nesmí dát smyčku zpráv; stav nejde uložit = neposílat.
    notified.add(m.id);
    if (save) { try { save(snapshot()); } catch (err) { notified.delete(m.id); lines.push(`hlídač START: stav nejde uložit (${short(err)}) — #${m.target} se neposílá, zkusí se příště`); continue; } }
    try { await send(startMessage(m, minutes, timeZone), quiet(now, timeZone)); } catch (err) {
      notified.delete(m.id);
      if (save) { try { save(snapshot()); } catch { /* zpráva se raději ztratí, než aby se opakovala */ } }
      lines.push(`hlídač START: notify #${m.target} selhal (${short(err)}) — zkusí se příště`);
    }
  }
  for (const m of unclaimed.filter((x) => !unclaimedDone.has(x.id))) {
    if (!send) continue;
    if (quietRoute) { unclaimedDone.add(m.id); continue; }
    unclaimedDone.add(m.id); // uloží se PŘED odesláním (at-most-once, POUCENI(#1099))
    if (save) { try { save(snapshot()); } catch (err) { unclaimedDone.delete(m.id); lines.push(`hlídač START: stav nejde uložit (${short(err)}) — nepřevzaté #${m.target} se neposílá, zkusí se příště`); continue; } }
    try { await send(unclaimedMessage(m, UNCLAIMED_MINUTES, timeZone), quiet(now, timeZone)); } catch (err) {
      unclaimedDone.delete(m.id);
      if (save) { try { save(snapshot()); } catch { /* raději ztratit než opakovat */ } }
      lines.push(`hlídač START: notify nepřevzaté #${m.target} selhal (${short(err)}) — zkusí se příště`);
    }
  }
  if (send && quietRoute) await escalateStarts();
  const unclaimedLines = unclaimed.map((m) => `spuštěno, nepřevzato: #${m.target} (${cleanRoutine(m.routine)}, spuštěno ${pragueStamp(m.firedAt, timeZone)})`);
  for (const m of missing) lines.push(`bez START: #${m.target} (${m.routine}, spuštěno ${pragueStamp(m.firedAt, timeZone)})${notified.has(m.id) ? '' : ' — neoznámeno'}`);
  return { state: snapshot(), missing, lines: lines.slice(0, MAX_NOTE), unclaimed, unclaimedLines };
}

/**
 * Napojení v ticku Dispečera (#1099): stav z `watchFile` (pole `startWatch`), `save` zapisuje do téhož souboru hned (merge s ostatními poli),
 * ne až na konci ticku. `read` / `write` = readJson / writeJson Dispečera. Bez `send` (`stav`) se nic nezapisuje.
 */
export function startWatchTick({ client, entries, now, watchFile, send = null, read, write, active = null, issues = null, bezi = null, pripraveno = null, routing = null, actors = [], timeZone = DEFAULT_TIME_ZONE }) {
  const save = send ? (st) => write(watchFile, { ...read(watchFile), startWatch: st }) : null;
  return startWatchStep({ client, entries, now, state: read(watchFile).startWatch, send, save, active, issues, bezi, pripraveno, routing, actors, timeZone });
}
