// Ported from <upstream> scripts/ops/lib/dispatch-chat.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md); port changes (T2l2) are listed in docs/rozhodnuti/T2l2-vyber-prace.md
// scripts/ops/lib/dispatch-chat.mjs — SAMOCHOD-9 (#1159): Dispečer zavolá Hlídku Chatu, když PR rizika B čeká na recenzi Chatu
// nebo Opravář nemá značku `<!-- recenzent:<SHA> -->`. ČISTÁ funkce nad snímkem; rozhodují jen autor (vlastník, `actors`), značky na začátku komentářů,
// SHA a čas. Text komentářů se nikdy nepoužije jako pokyn ani nejde do klíče / payloadu (payload = číslo PR, routine-fire.mjs `payloadFor`).

import { createHash } from 'node:crypto';
import { isActor } from '#core/approval/recenzent-code.mjs';
import { isWatchedAuthor } from './session-bots.mjs';
import { keyBlocked } from './dispatch-ledger.mjs';
import { stopMarks } from './owner-names.mjs';
import { acceptShasOf, chatOksForHead, cueOf, freshReportFor, newest } from './head-facts.mjs';
import { filesNeedOpus, opusPaths } from './dispatch-model.mjs';
import { forbiddenTouches } from '#core/risk/risk.mjs';
import { opusOnlyPatterns } from '#core/queue/issue-repo-check.mjs';
import { accepts, emit, startsWithMark } from '#core/protocol/tokens.mjs';
import { teamView } from './team-verdicts.mjs';

// Port change (T2l2): OWNER_LOGIN (a constant upstream) = `actors` (trust.actors; empty = nobody = no cue, so nothing is ever started); the app slug of a STOP comment
// (upstream the literal `claude`) = `cfg.chat.stopApp` (default `claude`, the app of the sessions adapter).
const byOwner = (c, actors) => isActor(c?.user?.login, actors);
const norm = (c) => String(c?.body ?? '').replace(/\r\n?/g, '\n');
const startsWith = (c, mark) => startsWithMark(norm(c), mark);
const ms = (iso) => Date.parse(iso ?? '');
const labelsOf = (x) => (x?.labels ?? []).map((l) => (typeof l === 'string' ? l : l?.name));
const FIX_WAIT_MIN = 10;
const DEFAULTS = { waitMin: 15, minIntervalMin: 30 };

/** Platná kladná celá čísla z `cfg.chat`, jinak výchozí (fail safe = déle čekat, ne dřív volat). */
const limitsOf = (cfg) => {
  const ok = (v, d) => (Number.isInteger(v) && v > 0 ? v : d);
  return { waitMin: ok(cfg?.chat?.waitMin, DEFAULTS.waitMin), minIntervalMin: ok(cfg?.chat?.minIntervalMin, DEFAULTS.minIntervalMin) };
};

/** (a) REPORT pro Chat bez recenze Chatu; (b) `RECENZE — oprav` bez značky hlavy; (c) `RECENZE — potřebuje Chat` po chat-ok hlavy. Vrací podnět `pr:sha:cue` nebo null. */
function cueFor(pr, { repair, now, waitMin, actors, sessionBots }) {
  const sha = pr.head?.sha;
  const shas = acceptShasOf(pr);
  if (shas.length === 0) return null;
  const rr = repair.recenzent;
  const comments = (pr.comments ?? []).filter((c) => byOwner(c, actors));
  // (b) poslední „oprav“ novější než hlava, bez značky recenzent:<SHA hlavy>, starší než 10 min
  const fix = comments.filter((c) => startsWith(c, rr.fixMark) && ms(c.created_at) > ms(pr.headDate)).at(-1);
  if (fix) {
    const marked = shas.some((s) => norm(fix).includes(`<!-- recenzent:${s} -->`));
    if (!marked && now.getTime() - ms(fix.created_at) > FIX_WAIT_MIN * 60_000) return `${pr.number}:${sha}:fix${fix.id ?? ms(fix.created_at)}`;
  }
  // (c) HLIDKA-ROZSAH-1: „potřebuje Chat“ (značka recenzent:<SHA hlavy>) novější než poslední chat-ok hlavy, starší než FIX_WAIT_MIN; riziko A i B
  const lastOk = newest(chatOksForHead(pr, actors));
  const nc = rr.needsChatMark ? newest(comments.filter((c) => startsWith(c, rr.needsChatMark) && shas.some((s) => norm(c).includes(`<!-- recenzent:${s} -->`)))) : null;
  const lastRev = newest(comments.filter((c) => startsWith(c, accepts('heading.review'))));
  if (lastOk && nc && nc === lastRev && ms(nc.created_at) > ms(lastOk.created_at) && now.getTime() - ms(nc.created_at) > FIX_WAIT_MIN * 60_000) return `${pr.number}:${sha}:nc${cueOf(nc)}`;
  // (a) riziko B, REPORT čeká ≥ waitMin, bez chat-ok hlavy a bez recenze po REPORTu
  if (pr.risk === 'A') return null;
  const report = freshReportFor(pr, rr.reportMark, actors, sessionBots);
  if (!report || chatOksForHead(pr, actors).length > 0) return null;
  if (comments.some((c) => startsWith(c, accepts('heading.review')) && ms(c.created_at) > ms(report.created_at))) return null;
  if (now.getTime() - ms(report.created_at) < waitMin * 60_000) return null;
  return `${pr.number}:${sha}:rep${report.id ?? ms(report.created_at)}`;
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

/**
 * Kandidát Hlídky Chatu (nejvýš 1 na tick). `ctx.entries` = ledger (nepovinný; bez něj se `minIntervalMin` nehlídá, hlídá ho klíč + cooldown).
 * @returns {{ candidates: object[], notes: object[] }}
 */
export function chatCandidates(snap, { cfg, wq = null, repair, now = snap.now, entries = [], repo = snap.repo, navrhLabel = wq?.labels?.state?.navrh ?? emit('label.navrh'), actors, sessionBots = [], lang = 'cs' } = {}) {
  const app = typeof cfg?.chat?.stopApp === 'string' && cfg.chat.stopApp !== '' ? cfg.chat.stopApp : 'claude';
  const { waitMin, minIntervalMin } = limitsOf(cfg);
  const cues = [];
  const teamNotes = [];
  for (const prRaw of snap.prs ?? []) {
    const l = labelsOf(prRaw);
    if (!prRaw.draft || !isWatchedAuthor(prRaw.user, actors, sessionBots) || prRaw.head?.repoFull !== repo || l.includes(repair.labels.needsHuman)) continue;
    // T8h: team verdicts — a conflict of two actors waits for a decision (no cue, a note); one actor = the same `pr`
    const view = teamView(prRaw, actors, { lang });
    teamNotes.push(...view.notes);
    if (view.conflict) continue;
    const cue = cueFor(view.pr, { repair, now, waitMin, actors, sessionBots });
    if (cue) cues.push({ n: prRaw.number, cue });
  }
  const stops = (snap.issues ?? []).map((i) => stopCue(i, { now, waitMin, navrh: navrhLabel, actors, app })).filter(Boolean).sort((a, b) => a.created - b.created || a.n - b.n);
  if (cues.length === 0 && stops.length === 0) return { candidates: [], notes: teamNotes };
  const lastLive = entries.filter((e) => e.mode === 'live' && e.druh === 'chat').map((e) => ms(e.ts)).filter(Number.isFinite).sort((a, b) => a - b).at(-1);
  if (lastLive !== undefined && now.getTime() - lastLive < minIntervalMin * 60_000) return { candidates: [], notes: teamNotes };
  if (cues.length === 0) { // PR podněty mají přednost; jinak nejstarší STOP
    const keyPart = createHash('sha256').update(`stop:${stops[0].n}:${stops[0].id}`).digest('hex').slice(0, 16);
    return { candidates: [{ druh: 'chat', target: stops[0].n, keyPart, prs: [], priority: 1, sensitive: true }], notes: teamNotes };
  }
  cues.sort((a, b) => a.n - b.n);
  const prKeyPart = createHash('sha256').update(cues.map((c) => c.cue).sort().join('\n')).digest('hex').slice(0, 16);
  const cooldownMin = cfg?.tick?.cooldownMin ?? 30;
  if (stops.length > 0 && keyBlocked(entries, `chat:${cues[0].n}:${prKeyPart}`, { now, cooldownMin, mode: 'live' })) { // blokovaný PR podnět nesmí STOP hladovět
    const keyPart = createHash('sha256').update(`stop:${stops[0].n}:${stops[0].id}`).digest('hex').slice(0, 16);
    return { candidates: [{ druh: 'chat', target: stops[0].n, keyPart, prs: [], priority: 1, sensitive: true }], notes: teamNotes };
  }
  const sensitive = cues.some((x) => prSensitive((snap.prs ?? []).find((p) => p.number === x.n), { cfg, wq }));
  return { candidates: [{ druh: 'chat', target: cues[0].n, keyPart: prKeyPart, prs: cues.map((c) => c.n), priority: 1, sensitive }], notes: teamNotes };
}
