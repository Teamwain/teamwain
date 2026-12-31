// Ported from <upstream> scripts/ops/lib/dispatch-chat.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md); port changes (T2l2) are listed in docs/rozhodnuti/T2l2-vyber-prace.md
// scripts/ops/lib/dispatch-chat.mjs — SAMOCHOD-9 (#1159): Dispečer zavolá Hlídku Chatu, když PR rizika B čeká na recenzi Chatu
// nebo Opravář nemá značku `<!-- recenzent:<SHA> -->`. ČISTÁ funkce nad snímkem; rozhodují jen autor (vlastník, `actors`), značky na začátku komentářů,
// SHA a čas. Text komentářů se nikdy nepoužije jako pokyn ani nejde do klíče / payloadu (payload = číslo PR, routine-fire.mjs `payloadFor`).

import { createHash } from 'node:crypto';
import { isActor } from '#core/approval/recenzent-code.mjs';
import { isWatchedAuthor } from './session-bots.mjs';
import { failuresOf, keyBlocked, routineBlocked } from './dispatch-ledger.mjs';
import { stopMarks } from './owner-names.mjs';
import { acceptShasOf, approvedAfter, chatOksForHead, cueOf, editedOkFor, endingReviews, freshReportFor, isEditedOk, needsChatFor, newest, personToldFor } from './head-facts.mjs';
import { baseModel, escalate, filesNeedOpus, opusPaths, routineCandidates, tellModel } from './dispatch-model.mjs';
import { forbiddenTouches } from '#core/risk/risk.mjs';
import { opusOnlyPatterns } from '#core/queue/issue-repo-check.mjs';
import { accepts, emit, startsWithMark } from '#core/protocol/tokens.mjs';
import { teamView } from './team-verdicts.mjs';
import { severalAis } from './accounts.mjs';

// Port change (T2l2): OWNER_LOGIN (a constant upstream) = `actors` (trust.actors; empty = nobody = no cue, so nothing is ever started); the app slug of a STOP comment
// (upstream the literal `claude`) = `cfg.chat.stopApp` (default `claude`, the app of the sessions adapter).
const byOwner = (c, actors) => isActor(c?.user?.login, actors);
const norm = (c) => String(c?.body ?? '').replace(/\r\n?/g, '\n');
const startsWith = (c, mark) => startsWithMark(norm(c), mark);
const ms = (iso) => Date.parse(iso ?? '');
const labelsOf = (x) => (x?.labels ?? []).map((l) => (typeof l === 'string' ? l : l?.name));
const keyPartOf = (text) => createHash('sha256').update(text).digest('hex').slice(0, 16);
const FIX_WAIT_MIN = 10;
// T236: a stopped change is done only when the message for a person exists. A run that was taken but wrote nothing is repeated, at most TELL_TRIES runs, TELL_RETRY_MIN apart.
export const TELL_TRIES = 3;
export const TELL_RETRY_MIN = 180;
const DEFAULTS = { waitMin: 15, minIntervalMin: 30 };

/** Platná kladná celá čísla z `cfg.chat`, jinak výchozí (fail safe = déle čekat, ne dřív volat). */
const limitsOf = (cfg) => {
  const ok = (v, d) => (Number.isInteger(v) && v > 0 ? v : d);
  return { waitMin: ok(cfg?.chat?.waitMin, DEFAULTS.waitMin), minIntervalMin: ok(cfg?.chat?.minIntervalMin, DEFAULTS.minIntervalMin) };
};

/** (a) REPORT pro Chat bez recenze Chatu; (b) `RECENZE — oprav` bez značky hlavy; (c) `RECENZE — potřebuje Chat` po chat-ok hlavy. Vrací podnět `pr:sha:cue` nebo null. Bez chat-ok (riziko A): `stoppedCue`. */
function cueFor(pr, { repair, now, waitMin, actors, sessionBots, several }) {
  const sha = pr.head?.sha;
  const shas = acceptShasOf(pr);
  if (shas.length === 0) return null;
  const rr = repair.recenzent;
  const comments = (pr.comments ?? []).filter((c) => byOwner(c, actors));
  // T267 (#1604): an OK that somebody edited is no review. Its id is a part of the key: the same cue may have been heard already, before the OK was edited.
  // Without a valid chat-ok the edited one counts also when it is older than the cue: `potřebuje Chat` may have been heard while that OK was still valid.
  const edited = (since) => { const c = editedOkFor(pr, actors) ?? newest(comments.filter((x) => isEditedOk(x) && ms(x.created_at) > ms(since.created_at))); return c ? `:edit${cueOf(c)}` : ''; };
  // (b) poslední „oprav“ novější než hlava, bez značky recenzent:<SHA hlavy>, starší než 10 min; ne, když má hlava novější platné schválení (T267)
  const fix = comments.filter((c) => startsWith(c, rr.fixMark) && ms(c.created_at) > ms(pr.headDate)).at(-1);
  if (fix && !approvedAfter(pr, fix, actors)) {
    const marked = shas.some((s) => norm(fix).includes(`<!-- recenzent:${s} -->`));
    if (!marked && now.getTime() - ms(fix.created_at) > FIX_WAIT_MIN * 60_000) return `${pr.number}:${sha}:fix${fix.id ?? ms(fix.created_at)}${edited(fix)}`;
  }
  // (c) HLIDKA-ROZSAH-1: „potřebuje Chat“ (značka recenzent:<SHA hlavy>) novější než poslední chat-ok hlavy, starší než FIX_WAIT_MIN; riziko A i B
  const nc = needsChatFor(pr, actors, rr.needsChatMark ?? [], { several });
  // Mladší = null, ne část (a): jinak by tutéž změnu ohlásily dva různé klíče (T267)
  if (nc?.kind === 'afterOk') return now.getTime() - ms(nc.review.created_at) > FIX_WAIT_MIN * 60_000 ? `${pr.number}:${sha}:nc${cueOf(nc.review)}${edited(nc.review)}` : null;
  // (a) riziko B, REPORT čeká ≥ waitMin, bez chat-ok hlavy a bez recenze po REPORTu
  if (pr.risk === 'A') return null;
  const report = freshReportFor(pr, rr.reportMark, actors, sessionBots);
  if (!report || chatOksForHead(pr, actors).length > 0) return null;
  if (endingReviews(pr, actors, { several }).some((c) => ms(c.created_at) > ms(report.created_at))) return null;
  if (now.getTime() - ms(report.created_at) < waitMin * 60_000) return null;
  return `${pr.number}:${sha}:rep${report.id ?? ms(report.created_at)}${edited(report)}`;
}

/**
 * T233 (#1505): the cue (c) of a risk A change WITHOUT a chat-ok (`needsChatFor` = `stopped`): no person has been told on this head yet (T236) and no label says that it is
 * somebody else's turn. Returns `{ n, cue, created, review }` or null. Its own key (not the common one of `cues`): a stopped change may stand for days, and in a common key every other
 * PR that comes or goes would wake the watch again for the same comment.
 */
function stoppedCue(pr, { repair, labels, now, actors, several }) {
  const found = needsChatFor(pr, actors, repair.recenzent.needsChatMark ?? [], { several });
  if (found?.kind !== 'stopped' || personToldFor(pr, actors)) return null;
  const last = found.review;
  const l = labelsOf(pr);
  if ([labels?.ready, labels?.blocked, repair.labels.needsRebase].some((x) => x && l.includes(x))) return null;
  if (!(now.getTime() - ms(last.created_at) > FIX_WAIT_MIN * 60_000)) return null;
  return { n: pr.number, cue: `${pr.number}:${pr.head.sha}:nc${cueOf(last)}`, created: ms(last.created_at), review: last };
}

/**
 * MODEL-USPORA-1: PR je citlivé (Hlídka = Opus), dokud Recenzent B nesmí Sonnet (`reviewOpus === false`) a soubory nejsou v opusPaths ani opusOnlyTouches.
 * POUCENI(#1446): chybějící údaj (reviewOpus, files, seznamy cest, výjimka) = citlivé — nejasné vždy k dnešnímu Opusu. Test: model-uspora.test.mjs.
 */
export function prSensitive(pr, { cfg, wq }) {
  try {
    const patterns = opusOnlyPatterns(wq);
    if (!pr || pr.reviewOpus !== false || !Array.isArray(pr.files) || !Array.isArray(patterns)) return true;
    return filesNeedOpus(pr.files, opusPaths(cfg, wq)) || forbiddenTouches(pr.files, patterns).length > 0;
  } catch { return true; }
}

const STOP_MARK = accepts('heading.dayStop'); // every accepted language

/**
 * NONSTOP-1 (#1294): podnět `stop` — issue `prompt:navrh`, jehož poslední STOP (`## DEN — STOP`, ne `→ <vlastník>`) napsala session Claude (app `claude`) pod účtem vlastníka,
 * je starší než waitMin a je posledním komentářem vlastníka. Vrací `{ n, id, created }` nebo null.
 * POUCENI(#1294): `performed_via_github_app.slug === 'claude'` odliší STOP session od textu psaného přes PAT (ten je data, ne podnět);
 * klíč `stop:<N>:<id komentáře>` = jeden STOP spustí Hlídku nejvýš jednou. Test: scripts/ops/__tests__/dispatch-chat.test.mjs.
 */
function stopCue(issue, { now, waitMin, navrh, actors, app }) {
  const ownerMark = stopMarks(actors); // T2l4: the owner's own STOP mark comes from data (owner-names.mjs)
  if (!labelsOf(issue).includes(navrh)) return null;
  const comments = (issue.comments ?? []).filter((c) => byOwner(c, actors));
  const stop = comments.at(-1); // STOP musí být poslední komentář vlastníka (jakýkoli pozdější = někdo už reagoval)
  if (!stop || !startsWith(stop, STOP_MARK) || startsWith(stop, ownerMark)) return null;
  if (stop.performed_via_github_app?.slug !== app) return null;
  if (!(now.getTime() - ms(stop.created_at) >= waitMin * 60_000)) return null;
  return { n: issue.number, id: stop.id ?? ms(stop.created_at), created: ms(stop.created_at) };
}

const NOT_STARTED = new Set(['chyba', 'neprevzato']);
const liveRuns = (entries, key) => entries.filter((e) => e.mode === 'live' && e.key === key);
/** The provider took a run of this key, whatever its result was. A start that failed or was never taken does not count, so it may be tried again. */
const wasHeard = (entries, key) => liveRuns(entries, key).some((e) => e.started !== false && !NOT_STARTED.has(e.vysledek));

/** The keys of all tries of the message about one stopped change. */
const tellKeys = (s) => Array.from({ length: TELL_TRIES }, (_, i) => { const keyPart = keyPartOf(i === 0 ? s.cue : `${s.cue}:try${i + 1}`); return { keyPart, key: `chat:${s.n}:${keyPart}` }; });

/**
 * T236 (#1520): the next try of the message for a person, or null (a run is still going, too early, or no try left). Every try has its own key: `escalate` counts the runs without a result
 * per key and would refuse the third one, so the refused change would stay first in the line and silence the others. A start that was not taken keeps its key and costs no try.
 */
function tellTry(s, { entries, now }) {
  const tries = tellKeys(s);
  const next = tries.find((x) => !wasHeard(entries, x.key));
  if (!next) return null;
  const runs = tries.flatMap((x) => liveRuns(entries, x.key));
  const heard = tries.filter((x) => x !== next).flatMap((x) => liveRuns(entries, x.key)).filter((e) => wasHeard([e], e.key));
  if (heard.some((e) => e.vysledek === 'ceka' || now.getTime() - ms(e.ts) < TELL_RETRY_MIN * 60_000)) return null;
  return { ...s, ...next, prs: [s.n], turn: Math.max(0, ...runs.map((e) => ms(e.ts)).filter(Number.isFinite)) };
}

const chatCandidate = (target, keyPart, prs, sensitive = true) => ({ druh: 'chat', target, keyPart, prs, priority: 1, sensitive });
/** The start of the newest live run of the key (0 = never tried). */
const lastTry = (entries, key) => Math.max(0, ...liveRuns(entries, key).map((e) => ms(e.ts)).filter(Number.isFinite));

/**
 * T238 (#1536): what the tick knows about the Chat watch besides its configuration (`snap.chatWatch`, set by the Dispatcher; missing = every Routine counts as ready): the state of a Routine:
 * `ready` · `resting` (429, it comes back by itself) · `refused` (no token, or refused until a person repairs it). With accounts the best state of any of them.
 */
export function chatWatchOf({ readSecret, accounts = [], entries, now }) {
  const one = (routine, account) => {
    let sec; try { sec = readSecret(routine, account); } catch { return 'refused'; }
    if (!sec?.ok) return 'refused';
    const why = routineBlocked(entries, routine, { now, tokenMtime: sec.tokenMtime, ...(account ? { ucet: account.id } : {}) });
    if (!why) return 'ready';
    return why.startsWith('429') ? 'resting' : 'refused';
  };
  const state = (routine) => {
    const all = accounts.length ? accounts.map((a) => one(routine, a)) : [one(routine)];
    return ['ready', 'resting'].find((x) => all.includes(x)) ?? 'refused';
  };
  return { state };
}
const stateOf = (watch, routine) => watch?.state?.(routine) ?? 'ready';

/**
 * T238 (#1536): will the Chat watch still write the message about this stopped change (`untoldStop`)? No without a watch, when each of its Routines is refused, or after TELL_TRIES runs (taken or not)
 * without a message; the script then writes it (core/ops/stopped-message.mjs). A run that is still going is always waited for.
 */
export function watchWillTell(s, { cfg, wq = null, entries, watch = null }) {
  const runs = tellKeys(s).flatMap((x) => liveRuns(entries, x.key));
  if (runs.some((e) => e.vysledek === 'ceka')) return true;
  const model = tellModel(cfg, wq);
  return model !== null && runs.length < TELL_TRIES && routineCandidates('chat', model, cfg).some((r) => stateOf(watch, r) !== 'refused');
}

/** The ledger row of a message written by the script. Its mode is neither `live` nor `shadow`: no AI ran, so no counter of starts, tokens or intervals may see it. */
export const SCRIPT_MODE = 'skript';
export const scriptKey = (pr) => `clovek:${pr.number}:${pr.head?.sha}`;
export const toldByScript = (entries, pr) => entries.some((e) => e.mode === SCRIPT_MODE && e.key === scriptKey(pr));

/**
 * T238 (#1536): would `runTick` find a model and a Routine for the candidate? No when the project has no such watch, when it has no usable token (`watch`), or when the key used up its runs without a result. The same functions decide as in the
 * tick, so a candidate that cannot start does not take the only place from one that can.
 */
function mayStart(c, { cfg, wq, entries, watch }) {
  const model = escalate(baseModel(c, { cfg, wq }), failuresOf(entries, 'chat', c.target, c.keyPart), cfg, { druh: 'chat' });
  return model !== null && routineCandidates('chat', model, cfg).some((r) => stateOf(watch, r) === 'ready');
}

/**
 * T233 (#1505): whose turn it is after the common PR cues. A stopped change leaves once a person was told (`stoppedCue`) or its tries are used up (`tellTry`); the rest go by the last try (never tried first), so a start that keeps failing
 * lets the others pass. On a tie the stopped changes come before the oldest STOP; a STOP that was already heard repeats as before, but only when nobody else waits.
 * POUCENI(#1505): `keyBlocked` does not hold a key after `bez-vysledku` and `escalate` then refuses it: one change stayed the oldest forever and silenced all others. Test: dispatch-chat-stopped.test.mjs.
 * @returns {{ c: object, turn: number, ok: boolean } | null} the candidate, the time of its last try and whether it can start (T238)
 */
function nextTurn(stopped, stop, { entries, now, cooldownMin, cfg, wq, watch }) {
  const turns = stopped.map((s) => tellTry(s, { entries, now }))
    .filter((s) => s && !keyBlocked(entries, s.key, { now, cooldownMin, mode: 'live' }))
    .sort((a, b) => a.created - b.created || a.n - b.n)
    .map((s) => ({ c: { ...chatCandidate(s.n, s.keyPart, s.prs), tell: true }, turn: s.turn }));
  if (stop) {
    const keyPart = keyPartOf(`stop:${stop.n}:${stop.id}`);
    const key = `chat:${stop.n}:${keyPart}`;
    turns.push({ c: chatCandidate(stop.n, keyPart, []), turn: wasHeard(entries, key) ? Number.MAX_SAFE_INTEGER : lastTry(entries, key) });
  }
  // T238: one that can start goes first; one that cannot stays only when there is nothing else (the tick then says why in its lines).
  return turns.map((x) => ({ ...x, ok: mayStart(x.c, { cfg, wq, entries, watch }) })).sort((a, b) => Number(b.ok) - Number(a.ok) || a.turn - b.turn)[0] ?? null;
}

/**
 * T238 (#1536): does the common PR cue (risk B) give its place to `next`? Yes while its key is blocked; and when `next` can start: if the cue cannot, or if its last start was not taken and came later than the try of `next`.
 * The first run of a cue still goes before everything else. A run that was taken but has no result is repeated as before T238: the key is blocked while it runs (the others go then) and `escalate` ends the repeating.
 */
function yieldsTo(next, c, { entries, now, cooldownMin, cfg, wq, watch }) {
  const key = `chat:${c.target}:${c.keyPart}`;
  if (keyBlocked(entries, key, { now, cooldownMin, mode: 'live' })) return true; // blokovaný PR podnět nesmí STOP hladovět
  if (!next.ok) return false;
  const last = liveRuns(entries, key).at(-1);
  return !mayStart(c, { cfg, wq, entries, watch }) || (last !== undefined && !wasHeard([last], key) && next.turn < lastTry(entries, key));
}

/** A draft of an actor or a session bot from this repo that does not wait for a person: the PRs the Chat watch looks at. */
const isWatchedPr = (pr, { repair, repo, actors, sessionBots }) => Boolean(pr.draft) && isWatchedAuthor(pr.user, actors, sessionBots) && pr.head?.repoFull === repo && !labelsOf(pr).includes(repair.labels.needsHuman);

/** T238 (#1536): the cue of a stopped change nobody has told a person about yet (`review` = the review that stopped it), else null (`stoppedCue` behind the guards of `chatCandidates`; for the message written without an AI). */
export function untoldStop(pr, { repair, labels, now, repo, actors, sessionBots = [] }) {
  if (!isWatchedPr(pr, { repair, repo, actors, sessionBots })) return null;
  const view = teamView(pr, actors);
  return view.conflict ? null : stoppedCue(view.pr, { repair, labels, now, actors });
}

/**
 * Kandidát Hlídky Chatu (nejvýš 1 na tick; T270: s více AI jeden na každou změnu, protože kdo smí změnu posoudit, záleží na jejím autorovi). `ctx.entries` = ledger (nepovinný; bez něj se `minIntervalMin` nehlídá, hlídá ho klíč + cooldown).
 * @returns {{ candidates: object[], notes: object[] }}
 */
export function chatCandidates(snap, { cfg, wq = null, repair, now = snap.now, entries = [], repo = snap.repo, navrhLabel = wq?.labels?.state?.navrh ?? emit('label.navrh'), actors, sessionBots = [], lang = 'cs', labels = null } = {}) {
  const app = typeof cfg?.chat?.stopApp === 'string' && cfg.chat.stopApp !== '' ? cfg.chat.stopApp : 'claude';
  const { waitMin, minIntervalMin } = limitsOf(cfg);
  const several = severalAis(cfg);
  const cues = [];
  const teamNotes = [];
  const stopped = []; // T233: risk A stopped without a chat-ok, one key per comment
  const cooldownMin = cfg?.tick?.cooldownMin ?? 30;
  for (const prRaw of snap.prs ?? []) {
    if (!isWatchedPr(prRaw, { repair, repo, actors, sessionBots })) continue;
    // T8h: team verdicts — a conflict of two actors waits for a decision (no cue, a note); one actor = the same `pr`
    const view = teamView(prRaw, actors, { lang });
    teamNotes.push(...view.notes);
    if (view.conflict) continue;
    const cue = cueFor(view.pr, { repair, now, waitMin, actors, sessionBots, several });
    if (cue) cues.push({ n: prRaw.number, cue });
    const wait = cue || toldByScript(entries, prRaw) ? null : stoppedCue(view.pr, { repair, labels, now, actors, several });
    if (wait) stopped.push(wait);
  }
  const stops = (snap.issues ?? []).map((i) => stopCue(i, { now, waitMin, navrh: navrhLabel, actors, app })).filter(Boolean).sort((a, b) => a.created - b.created || a.n - b.n);
  const rules = { entries, now, cooldownMin, cfg, wq, watch: snap.chatWatch ?? null };
  const next = nextTurn(stopped, stops[0], rules);
  if (cues.length === 0 && !next) return { candidates: [], notes: teamNotes };
  const lastLive = entries.filter((e) => e.mode === 'live' && e.druh === 'chat').map((e) => ms(e.ts)).filter(Number.isFinite).sort((a, b) => a - b).at(-1);
  if (lastLive !== undefined && now.getTime() - lastLive < minIntervalMin * 60_000) return { candidates: [], notes: teamNotes };
  if (cues.length === 0) return { candidates: [next.c], notes: teamNotes }; // PR podněty mají přednost
  cues.sort((a, b) => a.n - b.n);
  const candOf = (group) => chatCandidate(group[0].n, keyPartOf(group.map((c) => c.cue).sort().join('\n')), group.map((c) => c.n),
    group.some((x) => prSensitive((snap.prs ?? []).find((p) => p.number === x.n), { cfg, wq })));
  if (several) {
    // T270 (#1618): one change = one run, so a change nobody may judge stops only itself; `next` stands behind the changes that do not give it their place.
    // On purpose they may start in one tick (up to `maxFiresPerTick` and the helper cap): one per `minIntervalMin` would leave the last of six waiting for hours. `minIntervalMin` counts from the last of them.
    const [after, before] = [true, false].map((x) => cues.map((c) => candOf([c])).filter((c) => Boolean(next && yieldsTo(next, c, rules)) === x));
    return { candidates: [...before, ...(next ? [next.c] : []), ...after], notes: teamNotes };
  }
  const cand = candOf(cues);
  return { candidates: [next && yieldsTo(next, cand, rules) ? next.c : cand], notes: teamNotes };
}
