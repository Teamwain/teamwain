// Ported from <upstream> scripts/ops/lib/factory-state.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md); port changes (T2l3) are listed in docs/rozhodnuti/T2l3-hlidace.md
// Port change (T2l3): the owner (OWNER_LOGIN upstream) = `actors` (trust.actors; empty = nobody); the data of the project (release-train labels, pr-repair, work queue) come from the project loaders instead of `deploy/*.json`; the time zone of the times is `timeZone`
// (default DEFAULT_TIME_ZONE); `defaultBranch` replaces the hard-wired `master`; the header model is read from the fixed list of tiers + the models of the project (`dispatch.models`). Everything else 1:1.
// scripts/ops/lib/factory-state.mjs — DLUH-1B-STAV-START (#1092, bod 39): stav Teamwain jedním příkazem (0 tokenů, jen čtení GitHubu).
// `buildState(snapshot)` je ČISTÁ funkce nad snímkem (testy bez sítě); `loadFactorySnapshot(gh)` jen čte (GET) a snímek skládá.
// 🔴 Do výstupu nikdy text komentářů — jen typ, autor, čas a SHA. Z PR jde ven oříznutý titulek a štítky. Časy se převádí na Prahu (poučení 35).
// Fakta o hlavě bere z head-facts.mjs (chatOksForHead, reviewsForHead, freshReportFor, newest) — nekopíruje je.

import { isActor } from '#core/approval/recenzent-code.mjs';
import { loadProjectFile, projectRoot } from '#core/config/index.mjs';
import { loadReleaseLabels, loadWorkQueue, mimoTouchesOf } from '#core/queue/prompt-issue.mjs';
import { loadRisk } from '#core/risk/risk.mjs';
import { resolveRealHead } from '#core/train/real-head.mjs';
import { parseRefs } from '#core/train/touches-scope.mjs';
import { DEFAULT_TIME_ZONE } from '#core/train/window.mjs';
import { chatOksForHead, freshReportFor, needsChatFor, newest, personToldBefore, personToldFor, reviewsForHead } from './head-facts.mjs';
import { riskOf } from './dispatcher-snapshot.mjs';
import { byReporter } from './session-bots.mjs';
import { DEFAULT_MODELS, TIERS, canonicalModel } from './model-tier.mjs';
import { START_MARK } from './start-watch.mjs';
import { criticalLine, criticalTop, tasksFromIssues, unblockScores } from './unblock-score.mjs';
import { labelsOf } from './work-shared.mjs';
import { accepts, emit, includesWord, markPattern, startsWithMark } from '#core/protocol/tokens.mjs';

const OUTSIDE_TOUCHES_LINE = new RegExp(`^(?:-\\s*)?(?:${markPattern('word.outsideTouches')})`, 'm'); // T7r: `mimo-touches:` / `outside-touches:`

const body = (c) => String(c?.body ?? '').replace(/\r\n?/g, '\n');
const startsWith = (c, mark) => startsWithMark(body(c), mark);
const byOwner = (c, actors) => isActor(c?.user?.login, actors);
const ms = (iso) => Date.parse(iso ?? '');
const MAX_LINES = 60;
const MAX_TITLE = 60;

/** Čas v pásmu projektu `D. M. HH:MM` z ISO řetězce nebo epoch ms (API vrací UTC, poučení 35 — zimní i letní čas řeší Intl). */
export function prague(t, timeZone = DEFAULT_TIME_ZONE) {
  const d = new Date(typeof t === 'number' ? t : ms(t));
  if (Number.isNaN(d.getTime())) return '—';
  const p = Object.fromEntries(new Intl.DateTimeFormat('cs-CZ', { timeZone, day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.day}. ${p.month}. ${p.hour}:${p.minute}`;
}

/** Souhrn check-runs po jménech: success / failure / pending / action_required. */
export function summarizeChecks(runs) {
  const out = { success: [], failure: [], pending: [], action_required: [] };
  for (const r of runs ?? []) {
    const name = String(r?.name ?? '?').slice(0, 60);
    if (r?.status !== 'completed') out.pending.push(name);
    else if (['success', 'neutral', 'skipped'].includes(r.conclusion)) out.success.push(name);
    else if (r.conclusion === 'action_required') out.action_required.push(name);
    else out.failure.push(name);
  }
  return out;
}

/**
 * Běhy workflowů hlavy PR (`actions/runs?head_sha=`) → tvar check-runs pro `summarizeChecks` (DLUH-STAV-403-CHECKRUNS #1236).
 * Fine-grained PAT nemá právo Checks (`/check-runs` = 403), právo Actions: read ano. Stejné jméno → jen nejnovější běh (`created_at`).
 */
export function runsToChecks(runs) {
  const latest = new Map();
  for (const r of runs ?? []) {
    const name = String(r?.name ?? '?');
    const prev = latest.get(name);
    if (!prev || ms(r?.created_at) > ms(prev.created_at)) latest.set(name, r);
  }
  return [...latest.values()].map((r) => ({ name: r.name, status: r.status, conclusion: r.conclusion }));
}

/** Verdikt recenze z pevného výčtu (ne text): první řádek komentáře `## RECENZE — <slovo>`. */
function verdictOf(c) {
  const head = body(c).split('\n')[0];
  if (includesWord(head, accepts('word.fix'))) return 'oprav';
  if (includesWord(head, accepts('word.approved'))) return 'schvaleno';
  if (/—\s*OK\b/.test(head)) return 'ok';
  if (includesWord(head, [...accepts('word.riskB'), ...accepts('word.needsChat')])) return 'ceka-na-chat';
  return 'jiny';
}

const stamp = (c) => (c ? { author: c.user?.login ?? '?', at: c.created_at, id: c.id ?? null } : null);

/** Release-train statusy hlavy: stav + `t=` (epoch s) z popisu (jen číslo, ne text popisu). */
function trainStatuses(statuses) {
  return (statuses ?? []).filter((s) => String(s?.context ?? '').startsWith('release-train/')).map((s) => {
    const t = /\bt=(\d{9,11})\b/.exec(String(s.description ?? ''))?.[1];
    return { context: s.context, state: s.state, t: t ? Number(t) : null };
  });
}

/** Fakta jednoho PR z jeho snímku (komentáře PR, komentáře Refs issue, check-runs, statusy). */
export function prFacts(pr, { labels, reportMark, exists, actors = [], sessionBots = [] }) {
  const comments = pr.comments ?? [];
  const all = [...comments, ...(pr.issueComments ?? [])];
  const headObj = { number: pr.number, head: { sha: pr.headSha }, comments, headDate: pr.headDate, acceptShas: pr.acceptShas, issueReports: pr.issueComments ?? [], user: pr.author, updated_at: pr.updatedAt, body: pr.body, risk: pr.risk, severalAis: pr.severalAis };
  const report = freshReportFor(headObj, reportMark, actors, sessionBots);
  const anyReport = newest(all.filter((c) => byReporter(c, actors, sessionBots) && startsWith(c, reportMark))); // T5a2: a session bot counts ONLY as the report
  const reviews = reviewsForHead(headObj, actors);
  const lastReview = newest(reviews);
  const staleReview = newest(comments.filter((c) => byOwner(c, actors) && startsWith(c, accepts('heading.review')) && !reviews.includes(c)));
  const chatOk = chatOksForHead(headObj, actors);
  const anyChatOk = newest(comments.filter((c) => byOwner(c, actors) && startsWith(c, accepts('review.ok')) && body(c).includes('<!-- chat-ok:')));
  const l = pr.labels ?? [];
  // OPRAVAR-K-CHATU-1: z REPORTu Opraváře jen cesty `mimo-touches:` (regex + existence, mimoTouchesOf) — žádný jiný text komentáře.
  const opravar = newest(comments.filter((c) => byOwner(c, actors) && startsWith(c, accepts('heading.reportOpravar')) && OUTSIDE_TOUCHES_LINE.test(body(c))));
  return {
    // #1099: titulek, jména check-runs a štítky jsou text z GitHubu — čtenář JSON (Chat) je bere jen jako data.
    untrusted: ['title', 'checks', 'labels'],
    number: pr.number, title: String(pr.title ?? '').slice(0, MAX_TITLE), draft: Boolean(pr.draft), labels: l, head: pr.headSha,
    refs: parseRefs(pr.body), start: stamp(newest(all.filter((c) => byOwner(c, actors) && startsWith(c, START_MARK)))),
    report: stamp(anyReport ?? report), reportFresh: Boolean(report), // T5a2: a REPORT in the body of a session-bot PR is no comment, so `report` falls back to the fresh one
    review: lastReview ? { ...stamp(lastReview), verdict: verdictOf(lastReview), forHead: true } : (staleReview ? { ...stamp(staleReview), verdict: verdictOf(staleReview), forHead: false } : null),
    stopped: needsChatFor(headObj, actors)?.kind === 'stopped', personTold: Boolean(personToldFor(headObj, actors)), personToldBefore: personToldBefore(headObj, actors), // T236
    chatOk: chatOk.length > 0, chatOkStale: chatOk.length === 0 && Boolean(anyChatOk),
    // checkRuns === null = čtení běhů tohoto PR selhalo → kontroly „neznámé“ (snímek jinak projde).
    checks: summarizeChecks(pr.checkRuns), checksUnknown: pr.checkRuns == null, trainStatuses: trainStatuses(pr.statuses),
    lastCommentAt: newest(all)?.created_at ?? null, ready: l.includes(labels.ready), blocked: l.includes(labels.blocked),
    mimoTouches: opravar ? mimoTouchesOf(opravar.body, ...(exists ? [exists] : [])).slice(0, 5) : [],
  };
}

const STOPPED_TEXT = 'čeká na člověka: nic není ověřené'; // T236 (#1520)

/** Jedna věta „další krok“ podle pravidel Teamwain (rozhodují štítky, značky a časy — ne text komentářů). */
export function nextStep(f, { repair = {}, timeZone = DEFAULT_TIME_ZONE } = {}) {
  const l = f.labels;
  const human = repair.needsHuman ?? 'needs-human';
  if (l.includes(human)) {
    if (f.personToldBefore) return `štítek ${human} patří ke staré verzi změny — sundejte ho, jinak novou verzi nikdo nezkontroluje`;
    return f.stopped && f.personTold ? STOPPED_TEXT : 'čeká na člověka (needs-human)'; // the label of the watch, not of a suspicion
  }
  if (l.includes(repair.needsChat ?? 'needs-chat')) return `čeká na Chat (rozšířit touches ${f.refs.map((n) => `#${n}`).join(' ') || '#?'}: ${(f.mimoTouches ?? []).join(', ') || 'soubory v REPORTu Opraváře'})`;
  if (f.blocked) return 'ship-blocked — čeká Opravář / oprava';
  if (l.includes(repair.needsRebase ?? 'needs-rebase')) return 'needs-rebase — čeká Dorovnání';
  if (f.ready) {
    const wait = f.trainStatuses.find((s) => /approval$/.test(s.context) && s.state === 'pending');
    if (wait) return `klepnutí čeká od ${wait.t ? prague(wait.t * 1000, timeZone) : '(čas neznámý)'}`;
    return 'ready-to-ship — čeká na kapitána (okno)';
  }
  if (!f.draft) return 'není draft ani ready-to-ship — nikdo se o něj nestará';
  if (f.refs.length === 0) return 'chybí `Refs #N` v popisu PR';
  if (f.stopped) return STOPPED_TEXT;
  if (f.chatOk) return 'chat-ok OK, chybí ready-to-ship';
  if (!f.reportFresh) return f.report ? 'REPORT je starší než hlava — čeká na nový REPORT' : (f.start ? 'START bez REPORTu — session běží' : 'čeká na START a REPORT');
  if (!f.review || !f.review.forHead) return f.chatOkStale ? 'chat-ok jen na starou hlavu, REPORT novější než hlava, chybí RECENZE' : 'REPORT novější než hlava, chybí RECENZE';
  if (f.review.verdict === 'oprav') return 'RECENZE — oprav, čeká Opravář';
  return f.chatOkStale ? 'RECENZE OK, chat-ok je jen na starou hlavu — chybí nový chat-ok' : 'RECENZE OK, chybí chat-ok (riziko B) nebo ready-to-ship';
}

const MODEL_RE = /^model:[ \t]*([A-Za-z0-9][A-Za-z0-9._:-]*)/im;
/** Model z hlavičky jen z pevného výčtu: úrovně + modely projektu (text hlavičky se jinak nepoužije); úroveň se převede na model projektu. */
export function headerModel(meta, models = DEFAULT_MODELS) {
  const raw = MODEL_RE.exec(meta)?.[1];
  const known = new Set([...TIERS, ...Object.values(models), 'haiku', 'sonnet', 'opus']);
  return raw && known.has(raw.toLowerCase()) ? canonicalModel(raw.toLowerCase(), models) : null;
}
/** Fronta: issue podle štítků `prompt:*` — číslo, štítek, model z hlavičky (pevný výčet), poslední START / REPORT. */
export function queueFacts(issue, { stateLabels, reportMark, actors = [], sessionBots = [], models = DEFAULT_MODELS }) {
  const label = labelsOf(issue).find((x) => stateLabels.includes(x)) ?? null;
  const meta = /<!--\s*prompt-meta[\s\S]*?-->/.exec(String(issue.body ?? ''))?.[0] ?? '';
  const cs = issue.comments ?? [];
  return {
    number: issue.number, label, model: headerModel(meta, models), priority: /^priority:\s*(\d+)\b/im.exec(meta)?.[1] ? Number(/^priority:\s*(\d+)\b/im.exec(meta)[1]) : null,
    start: stamp(newest(cs.filter((c) => byOwner(c, actors) && startsWith(c, START_MARK)))), report: stamp(newest(cs.filter((c) => byReporter(c, actors, sessionBots) && startsWith(c, reportMark)))),
  };
}

/** Čistá funkce: snímek → stav (JSON-ready). Snímek: { now, prs: [...], issues: [...], runs: [...] }. */
export function buildState(snap, { root = projectRoot(), labels = loadReleaseLabels(root), repair = loadProjectFile('prRepair', root), wq = loadWorkQueue(root), stateLabels = Object.values(wq.labels.state), exists, actors = [], sessionBots = [], timeZone = DEFAULT_TIME_ZONE, models = wq.modelTiers ?? DEFAULT_MODELS } = {}) {
  const reportMark = repair.recenzent?.reportMark ?? emit('heading.report');
  const prs = (snap.prs ?? []).map((p) => { const f = prFacts(p, { labels, reportMark, exists, actors, sessionBots }); return { ...f, next: nextStep(f, { repair: repair.labels, timeZone }) }; });
  const queue = (snap.issues ?? []).map((i) => queueFacts(i, { stateLabels, reportMark, actors, sessionBots, models })).filter((q) => q.label);
  const failedRuns = (snap.runs ?? []).filter((r) => ['failure', 'cancelled'].includes(r.conclusion)).slice(0, 20)
    .map((r) => ({ name: String(r.name ?? '?').slice(0, 60), at: r.created_at, conclusion: r.conclusion, url: r.html_url }));
  // DIRIGENT-1 (#1552): kritická cesta — PR, jejichž sloučení odblokuje nejvíc zadání (jen čísla, cesty a hlavičky prompt-meta).
  const critical = criticalTop(unblockScores((snap.prs ?? []).map((p) => ({ number: p.number, refs: parseRefs(p.body), files: p.files ?? null })), tasksFromIssues(snap.issues, wq)));
  return { now: new Date(snap.now).toISOString(), prs, queue, failedRuns, critical };
}

const sumLine = (c, unknown) => (unknown ? 'neznámé' : [['success', c.success.length ? String(c.success.length) : null], ['failure', c.failure.join(', ')], ['pending', c.pending.join(', ')], ['action_required', c.action_required.join(', ')]]
  .filter(([, v]) => v).map(([k, v]) => `${k} ${v}`).join(' · ') || 'žádné');

/** Krátký text (≤ 60 řádků), časy v pásmu projektu, bez textů komentářů. */
export function renderText(state, { timeZone = DEFAULT_TIME_ZONE } = {}) {
  const P = (t) => prague(t, timeZone);
  const at = (s) => (s ? `${P(s.at)} (${s.author})` : 'ne');
  const out = [`Teamwain ${P(state.now)} ${timeZone} — otevřená PR: ${state.prs.length}, fronta: ${state.queue.length}`];
  if (criticalLine(state.critical)) out.push(criticalLine(state.critical));
  for (const p of state.prs) {
    out.push(`PR #${p.number}${p.draft ? ' draft' : ''} „${p.title}“ [${p.labels.join(', ') || '—'}] Refs ${p.refs.map((n) => `#${n}`).join(' ') || '—'}`);
    out.push(`  hlava ${p.head} · START ${at(p.start)} · REPORT ${at(p.report)}${p.report ? (p.reportFresh ? ' novější než hlava' : ' starší než hlava') : ''}`);
    out.push(`  RECENZE ${p.review ? `${p.review.verdict} ${P(p.review.at)}, značka recenzent: ${p.review.forHead ? 'hlava' : 'JINÁ hlava'}` : 'ne'} · chat-ok pro hlavu: ${p.chatOk ? 'ano' : 'ne'} · poslední komentář ${P(p.lastCommentAt)}`);
    out.push(`  CI: ${sumLine(p.checks, p.checksUnknown)}${p.trainStatuses.map((s) => ` · ${s.context} ${s.state}${s.t ? ` t=${P(s.t * 1000)}` : ''}`).join('')}`);
    out.push(`  → ${p.next}`);
  }
  if (state.queue.length) out.push('Fronta:');
  for (const q of state.queue) out.push(`  #${q.number} ${q.label} ${q.model ?? '?'} · START ${at(q.start)} · REPORT ${at(q.report)}`);
  out.push(state.failedRuns.length ? 'Master — neúspěšné běhy (z posledních 20):' : 'Master: posledních 20 běhů bez failure / cancelled');
  for (const r of state.failedRuns) out.push(`  ${r.conclusion} ${r.name} ${P(r.at)} ${r.url ?? ''}`.trimEnd());
  return out.length > MAX_LINES ? [...out.slice(0, MAX_LINES - 1), `… (+${out.length - MAX_LINES + 1} řádků, použijte --json)`].join('\n') : out.join('\n');
}

/** Načtení snímku z GitHubu — jen GET (klient může být obalený readOnlyGh). `only` = jen tato čísla PR. */
export async function loadFactorySnapshot(gh, { now = new Date(), only = [], actors = [], stateLabels = Object.values(loadWorkQueue().labels.state), defaultBranch, several = false } = {}) {
  const prs = [];
  for (const p of await gh.paginate('/pulls?state=open')) {
    if (only.length && !only.includes(p.number)) continue;
    const sha = p.head?.sha;
    const comments = await gh.paginate(`/issues/${p.number}/comments`);
    const pr = { number: p.number, head: { sha }, comments, severalAis: several }; // T270: as in the snapshot of the Dispatcher
    const real = await resolveRealHead(gh, pr, { defaultBranch, headCommit: await gh.call('GET', `/commits/${sha}`) });
    const issueComments = [];
    for (const n of parseRefs(p.body)) issueComments.push(...await gh.paginate(`/issues/${n}/comments`));
    // Kontroly z `actions/runs?head_sha` (ne `check-runs` — 403 pro fine-grained PAT); chyba jednoho PR = kontroly neznámé, snímek nepadá.
    let checkRuns = null;
    try { checkRuns = runsToChecks((await gh.call('GET', `/actions/runs?head_sha=${sha}&per_page=50`))?.workflow_runs ?? []); } catch { checkRuns = null; }
    const status = await gh.call('GET', `/commits/${sha}/status`);
    // DIRIGENT-1: soubory PR pro skóre odblokování (stejné právo jako /pulls); chyba = null → jen touches Refs issue, snímek nepadá.
    let files = null;
    try { files = (await gh.paginate(`/pulls/${p.number}/files`)).flatMap((f) => [f.filename, f.previous_filename]).filter(Boolean); } catch { files = null; }
    // T236: the risk (as the Dispatcher computes it) only where it decides the text: a change stopped on "needs Chat" waits for a person at risk A. Unreadable = B = the text of before.
    let risk = null;
    if (files && needsChatFor({ ...pr, headDate: real.date, acceptShas: real.shas, risk: 'A' }, actors)?.kind === 'stopped') {
      try { risk = (await riskOf(gh, p, files, loadRisk(), loadProjectFile('releaseTrain'))).level; } catch { risk = null; }
    }
    prs.push({ number: p.number, risk, severalAis: several, title: p.title, body: p.body ?? '', draft: Boolean(p.draft), labels: labelsOf(p), author: p.user?.login, updatedAt: p.updated_at, headSha: sha, headDate: real.date, acceptShas: real.shas, comments, issueComments, checkRuns, statuses: status?.statuses ?? [], files });
  }
  const issues = (await gh.paginate('/issues?state=open&labels=prompt')).filter((i) => !i.pull_request);
  for (const i of issues) i.comments = labelsOf(i).some((l) => stateLabels.slice(1, 4).includes(l)) ? await gh.paginate(`/issues/${i.number}/comments`) : [];
  const runs = (await gh.call('GET', `/actions/runs?branch=${encodeURIComponent(defaultBranch)}&per_page=20`))?.workflow_runs ?? [];
  return { now, prs, issues, runs };
}
