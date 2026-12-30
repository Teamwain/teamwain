// Ported from <upstream> scripts/ops/dispatcher.mjs @ f10df66ff0732660f2eca10cd23e7910af356701 (UPSTREAM.md) - one tick over a ready snapshot (runTick), the state text (stavText) and the token-watch assessment (watchOf).
// Split off the loop (T2l5, 350 lines per file); docs/rozhodnuti/T2l5-smycka-server.md. Port change: the data of the project (PR repair data, train labels, actors, model tiers) are parameters, the weekly usage
// file is `tokenWatch.usageFile` (usage-file.mjs), the Routine is started through the sessions adapter (the caller builds `fire`, the model names come from `cfg.models`). The order of the guards is 1:1:
// dedupe of the key -> escalation / Routine -> concurrency cap -> (live) token and Routine block -> one call without a retry.
import { actorsOf } from './work-shared.mjs';
import { DEFAULT_MODELS } from './model-tier.mjs';
import { baseModel, escalate, pickRoutine, reviewRisk, routineCandidates } from './dispatch-model.mjs';
import { sharedKindOf } from '#core/setup/routines.mjs';
import { escalationOf, flightText, inFlight, keyBlocked, outcomeFromSnapshot, resolveResults, resolveUnclaimed, routineBlocked, slotFor, writersOf } from './dispatch-ledger.mjs';
import { labelSummary } from './dispatch-label.mjs';
import { selectWork } from './dispatch-work.mjs';
import { fileExistsOf } from './master-files.mjs';
import { assess, gateByStage } from './token-watch.mjs';
import { readControl } from './dispatch-control.mjs';
import { readUsageFile } from './usage-file.mjs';
import { accountsOf, accountsForWork, chooseAccount, nobodyReviews, pinnedRole } from './accounts.mjs';
import { perPersonCap, personLoad, requesterOf } from './per-person.mjs';
import { t } from '#core/i18n/index.mjs';
import { isStarted } from './started.mjs';
import { loadProjectConfig, stateLineName } from '#core/config/index.mjs';

/** T258: the work of a candidate for the choice of an account; `writers` only when it judges a change (the message `tell` of the Chat watch decides nothing). */
function workOf(c, prs, { entries, snap, main }) {
  const judges = prs.length > 0 && (c.druh === 'recenzent' || (c.druh === 'chat' && c.tell !== true));
  return { druh: c.druh, risk: reviewRisk(c), main, ...(judges ? { writers: prs.flatMap((n) => writersOf(entries, (snap.prs ?? []).find((p) => p.number === n))) } : {}) };
}
const prsOf = (c) => (c.druh === 'chat' ? c.prs ?? [] : [c.target]);

const labelsOf = (x) => (x?.labels ?? []).map((l) => (typeof l === 'string' ? l : l?.name));

/**
 * One tick over a ready snapshot (the tests supply everything). Returns { entries, lines, fired }. `fire(sec, n, { kod })` only in live.
 * `persist(entry)` writes the ledger row RIGHT after every `fire` (append + fsync) - an exception later in the tick does not lose the start (#944).
 * `serial(account)` (T29b) = the `serialPlan(running)` of the sessions adapter of that account (or nothing): `allowed: false` = do not fire, the reason goes to the lines (an adapter whose login serves ONE stream, e.g. Codex with auth.json in a secret).
 * `main` (T258) = `adapters.sessions` of the project: with accounts it says which AI is the main one.
 * `train` = train config (labels), `repair` = PR repair data, `models` = tiers of the project (dispatch.models).
 */
export async function runTick({ snap, entries, cfg, wq, mode, now, paths, readSecret, fire, releaseLabels, stage = '🟢', persist = () => {}, train, repair, codes = null, labelLive = false, caps = null, actors, sessionBots = [], models = cfg.models ?? DEFAULT_MODELS, lang = 'cs', serial = null, main = accountsOf(cfg).length ? loadProjectConfig().adapters?.sessions : null }) {
  const lines = [];
  const ctx = { cfg, wq, repair, labels: train.labels, releaseLabels, train, codeAllowed: (n) => codes?.allowed(n) === true, codePending: (n, sha) => codes?.pending?.(n, sha) === true, labelLive, caps, actors, sessionBots, models };
  entries = resolveUnclaimed(resolveResults(entries, snap, { now, inFlightTimeoutMin: cfg.tick.inFlightTimeoutMin, outcome: (e, s) => outcomeFromSnapshot(e, s, { actors: actorsOf({ actors }), sessionBots }) }), snap, { now, bezi: wq.labels.state.bezi, pripraveno: wq.labels.state.pripraveno }); // DLUH-173
  if (mode === 'live') try { codes?.releaseAfterWait?.(entries); } catch { lines.push('kód Recenzenta B po ⏳ nejde uvolnit'); } // #2166
  const { candidates: found, notes } = selectWork(snap, { ...ctx, entries, fileExists: fileExistsOf(snap) });
  // T258: a change only its own writer could review is no work for an AI: it never starts and the reason stands first in the state, for a person.
  const candidates = found.filter((c) => {
    const prs = prsOf(c); // with several AIs always one change (T270, dispatch-chat.mjs), so the note names only the change it is true for
    if (!nobodyReviews(cfg, workOf(c, prs, { entries, snap, main }))) return true;
    for (const n of prs) if (!notes.some((x) => x.kind === 'recenze-clovek' && x.target === n)) notes.unshift({ kind: 'recenze-clovek', target: n, text: t('dispatch.account.nobodyReviews', { n }, lang) });
    return false;
  });
  if (snap.masterFilesError) lines.push(`pozn.: ${snap.masterFilesError}`); // #1593
  const bezi = (snap.issues ?? []).filter((i) => labelsOf(i).includes(wq.labels.state.bezi)).map((i) => i.number);
  let fired = 0;
  // T8i: accounts (`dispatch.accounts`) and the cap per requester (`limits.perPerson.concurrent`); none configured = the code below behaves as before.
  const accounts = accountsOf(cfg);
  const pendingAcc = {}; // shadow starts per account of this tick (they are not `ceka` rows)
  const personCap = perPersonCap(wq);
  const authorOf = (n) => requesterOf((snap.issues ?? []).find((i) => i.number === n));
  const load = personCap ? personLoad(entries, bezi, authorOf) : new Map();
  const firedBy = {}; // shadow: starts per kind (#1139)
  for (const c of candidates) {
    if (fired >= cfg.tick.maxFiresPerTick) { lines.push(`strop ${cfg.tick.maxFiresPerTick} spuštění na tick — zbytek příště`); break; }
    const blockedKey = keyBlocked(entries, c.key, { now, cooldownMin: cfg.tick.cooldownMin, mode });
    if (blockedKey) continue;
    // #1004: failures of the same head only (SHA from the key; for the Implementer the hash of the body) - a new head resets the counter.
    const { count: failures, infra } = escalationOf(entries, c.druh, c.target, String(c.keyPart ?? '').split(':')[0]); // MODEL-USPORA-1: escalation only after `neuspech`
    const base = (c.model = baseModel(c, { paths, wq, cfg })); // #1017: the model into `stav`
    const escalated = base && !infra ? escalate(base, failures, cfg, { druh: c.druh }) : null;
    if (!escalated) { lines.push(infra ? `${c.key}: 3× bez výsledku — infra? needs-human / Chat` : `${c.key}: ${failures} neúspěch(ů)${c.druh === 'recenzent' ? ' téže hlavy — čeká na novou hlavu / Chat' : ' nebo neznámý model — needs-human / Chat'}`); continue; }
    // Token watch (T4): 🟡 the large model only for security and the Implementer only priority 1, 🔴 only security / hotfix, ⛔ and the pause nothing.
    const model = gateByStage(c, { model: escalated, base, stage, paths, models });
    if (!model) { lines.push(`${c.key}: stupeň ${stage} — nespouští se`); continue; }
    const cands = routineCandidates(c.druh, model, cfg, { risk: reviewRisk(c) }).filter((k) => cfg.routines[k].model === model || gateByStage(c, { model: cfg.routines[k].model, base, stage, paths, models }));
    let routine = cands[0]; // a substitute of another model passes the same stage gate
    if (!routine) { lines.push(`${c.key}: ${c.druh === 'recenzent' && reviewRisk(c) === 'B' && model === models.medium ? `stupeň ${stage} — čeká na 🟢 nebo Recenzenta B ${models.medium}` : `Routine ${c.druh}/${model} není nebo je vypnutá`}`); continue; }
    const slot = slotFor(c.druh, cfg, wq, caps); // #1139: cap by kind; a full cap of one kind = continue (the next candidate of another kind), the common cap = break
    if (inFlight(entries, bezi, { druh: slot.filter }) + (mode === 'shadow' ? firedBy[slot.key] ?? 0 : 0) >= slot.cap) { lines.push(`strop souběhu ${slot.cap} (${slot.label}) — ${c.key} počká`); if (slot.filter) continue; break; }
    // T8i: a requester who already has `limits.perPerson.concurrent` Implementer sessions running waits; `continue` (never `break`) lets the tasks of the others go on.
    if (personCap && c.druh === 'implementator' && c.zadavatel && (load.get(c.zadavatel) ?? 0) >= personCap) { lines.push(t('dispatch.person.full', { key: c.key, who: c.zadavatel, n: load.get(c.zadavatel), cap: personCap }, lang)); continue; }
    const base_ = { ts: now.toISOString(), mode, stupen: stage, druh: c.druh, routine, model: cfg.routines[routine].model, target: c.target, key: c.key, ...(c.zadavatel ? { zadavatel: c.zadavatel } : {}) };
    const started = () => { if (personCap && c.druh === 'implementator' && c.zadavatel) load.set(c.zadavatel, (load.get(c.zadavatel) ?? 0) + 1); };
    let acc = null; // the account of this start (null = the single account of today)
    const wk = workOf(c, prsOf(c), { entries, snap, main }); // T258: risk B is built only by the main AI, nobody reviews what they wrote
    const pool = accountsForWork(cfg, wk); // T59e / T76b: Recenzent B, Implementátor, Opravář may be pinned to roles.<role>.account
    const pin = pinnedRole(cfg, wk); const pinTxt = pin ? ` [${pin.role} → ${pin.id}]` : ''; // the waiting line names the role and the account id
    if (mode !== 'live') {
      if (accounts.length) {
        const ch = chooseAccount(pool, { entries, now, tw: cfg.tokenWatch, pending: (id) => pendingAcc[id] ?? 0, attempt: () => true, lang });
        if (!ch.account) { lines.push(`${c.key}${pinTxt}: ${ch.lines.join('; ')}`); continue; }
        acc = ch.account; pendingAcc[acc.id] = (pendingAcc[acc.id] ?? 0) + 1;
      }
      entries.push({ ...base_, ...(acc ? { ucet: acc.id } : {}), vysledek: 'stin' }); fired += 1; started(); firedBy[slot.key] = (firedBy[slot.key] ?? 0) + 1; lines.push(`stín: ${routine} ← #${c.target}${acc ? ` (${t('dispatch.account.picked', { id: acc.id }, lang)})` : ''}`); continue;
    }
    let pick; let sec;
    if (accounts.length) {
      // the first account (configured order) with room and a usable Routine; an account whose Routine is blocked (429, bad credentials) is skipped like a full one
      const ch = chooseAccount(pool, { entries, now, tw: cfg.tokenWatch, lang, attempt: (a) => {
        const p = pickRoutine(cands, (r) => readSecret(r, a));
        if (!p.routine) { lines.push(...p.lines.map((l) => `${a.id}: ${l}`)); return null; }
        const blocked = routineBlocked(entries, p.routine, { now, tokenMtime: p.sec.tokenMtime, ucet: a.id });
        if (blocked) { lines.push(`${a.id}/${p.routine}: ${blocked}`); return null; }
        return p;
      } });
      if (!ch.account) { lines.push(`${c.key}${pinTxt}: ${ch.lines.join('; ')}`); continue; }
      acc = ch.account; pick = ch.result; lines.push(...ch.lines);
      sec = pick.sec; routine = pick.routine; Object.assign(base_, { routine, model: cfg.routines[routine].model, ucet: acc.id });
    } else {
      pick = pickRoutine(cands, readSecret); lines.push(...pick.lines);
      if (!pick.routine) continue;
      sec = pick.sec;
      routine = pick.routine; Object.assign(base_, { routine, model: cfg.routines[routine].model });
      const rb = routineBlocked(entries, routine, { now, tokenMtime: sec.tokenMtime });
      if (rb) { lines.push(`${routine}: ${rb}`); continue; }
    }
    // T29b: one login = one serial stream (Codex, auth.json in a secret). Counted per account from what is in flight (live `ceka` rows + `prompt:bezi` issues); BEFORE a reviewer code is issued, so a wait leaves no unsent code.
    const plan = serial?.(acc)?.(inFlight(entries.filter((e) => (e.ucet ?? null) === (acc?.id ?? null)), bezi));
    if (plan && plan.allowed === false) { lines.push(`${c.key}: ${plan.key ? t(`setup.${plan.key}`, {}, lang) : String(plan.reason ?? '').slice(0, 160)}`); continue; }
    // VETO-B2-3: the code only for the Routine recenzent-b in live; it cannot be issued -> without a code only with chat-ok, otherwise nothing (fail closed).
    let kod = null;
    if (c.kod) {
      try { if (routine === 'recenzent-b' && codes) kod = codes.issue(c.target, c.sha); } catch { kod = null; }
      if (!kod && !c.chatOk) { lines.push(`${c.key}: kód Recenzenta B nejde vydat — nespouští se`); continue; }
    }
    const shareKind = sharedKindOf(cfg, routine); // T28b: a shared Routine is told which role this run is (first line of the run text); any other Routine gets exactly the old payload
    const r = await fire(routine, sec, c.target, { ...(kod ? { kod } : {}), ...(acc ? { account: acc } : {}), ...(shareKind ? { role: shareKind } : {}) });
    if (kod && !isStarted(r)) { try { codes.markUnsent(c.target, c.sha); } catch { lines.push(`${c.key}: stav kódu nejde uložit`); } }
    const entry = { ...base_, ...r, tokenMtime: sec.tokenMtime, ...(kod ? { sKodem: true } : {}) };
    entries.push(entry);
    persist(entry); fired += 1; started();
    lines.push(`live: ${routine} ← #${c.target} → HTTP ${r.http} (${r.vysledek})${acc ? ` (${t('dispatch.account.picked', { id: acc.id }, lang)})` : ''}`);
  }
  for (const n of notes) lines.push(`pozn.: ${n.text}`);
  if (snap.captain?.error) lines.push(`pozn.: ${snap.captain.error}`);
  return { entries, lines, fired, candidates, notes };
}

/** Kinds of notes with `text` made of numbers, labels and SHAs (dispatch-work.mjs); the exception `recenze-mimo-touches`: paths after a regex and an existence check - the others only by kind (#944, #1092). */
const SAFE_NOTE_KINDS = new Set(['ma-pr', 'kolize-pr', 'nedraft-bez-pece', 'stitek-dispecerem', 'ceka-na-kod', 'ceka-na-chat', 'ceka-na-docs-verify', 'kapitan', 'zamek', 'recenze-mimo-touches', 'recenze-upravena', 'konflikt-verdiktu', 'verdikt-cizi-assignee', 'recenze-clovek']);
/**
 * Text of `stav` (for the journal and the bot command): mode, in flight, candidates and notes. No tokens and no text from GitHub: from a note only `text` (<= 90 chars) goes out and only for kinds of SAFE_NOTE_KINDS;
 * `nespustitelne` and others (`text` carries a part of an issue header, err.message) only by kind and number (#944). `noStart` = targets without START after `fire` (#1092).
 * The first line starts with `names.stateLine` of the project config (T94c; default `Teamwain`): a foreign dashboard may look for its own word.
 */
export function stavText({ mode, entries, candidates, notes, now, cap, helperCap, bezi = [], noStart = [], stalls = [], stropBot = false, reason = null, name = stateLineName() }) {
  const day = entries.filter((e) => e.druh !== 'stitek' && now.getTime() - Date.parse(e.ts) < 86_400_000);
  const count = (m) => day.filter((e) => e.mode === m).length;
  return [
    `${name}: režim ${mode}, ${flightText(entries, bezi, cap, helperCap, reason)}${stropBot ? ' (strop botem)' : ''}`,
    `24 h: živě ${count('live')}, stín ${count('shadow')}, neúspěch ${day.filter((e) => ['neuspech', 'bez-vysledku'].includes(e.vysledek)).length}, beze změny ${day.filter((e) => e.vysledek === 'beze-zmeny').length}`,
    labelSummary(entries, now),
    ...(candidates.length ? candidates.slice(0, 8).map((c) => `• kandidát ${c.druh} #${c.target}${c.druh === 'recenzent' && c.model ? ` (${c.model}${c.reviewDuvod ? `, ${c.reviewDuvod}` : ''})` : ''}`) : ['• žádný kandidát']),
    ...notes.slice(0, 10).map((n) => (SAFE_NOTE_KINDS.has(n.kind) && n.text ? `• ${n.kind}: ${String(n.text).slice(0, 90)}` : `• ${n.kind}${n.target ? ` #${n.target}` : ''}`)),
    ...stalls,
    ...(noStart.length ? [`bez START: ${noStart.slice(0, 10).map((m) => `#${m.target}`).join(', ')}`] : []),
  ].join('\n');
}

/** Assessment of the token watch from the ledger, the control file (bot) and the optional weekly usage file (`tokenWatch.usageFile`, written by the server probe). */
export function watchOf(cfg, entries, now, { controlFile, models = cfg.models, readUsage = readUsageFile } = {}) {
  return assess({ now, entries, control: readControl(controlFile), filePct: readUsage(cfg.tokenWatch.usageFile), tw: cfg.tokenWatch, ...(models ? { models } : {}) });
}
