// Ported from <upstream> scripts/ops/lib/dispatch-work.mjs @ adc4f4b7d587f9ad49330146a7f6c59332001cf9 (UPSTREAM.md), split by candidate kind (350 lines per file); port changes (T2l2) are listed in docs/rozhodnuti/T2l2-vyber-prace.md
// Port change (T2l2): the owner (OWNER_LOGIN upstream) = `actors` (trust.actors, `ctx.actors`; else the project's trust.actors; empty = nobody = nothing starts); every project path / label is read from the work queue / dispatch data.
import { forbiddenTouches, opusOnlyPatterns } from '#core/queue/day-claim.mjs';
import { needsChatResolved, parseMeta } from '#core/queue/prompt-issue.mjs';
import { loadExtendConfig, parseRefs } from '#core/train/touches-scope.mjs';
import { outsideNote } from './dispatch-review-scope.mjs';
import { acceptShasOf, newest } from './head-facts.mjs';
import { actorsOf, byOwner, byReporter, defaultGateRisk, docsOnlyFiles, ignoredPr, isSessionPr, labelsOf, sessionBotsOf, startsWith } from './work-shared.mjs';
import { accepts, markPattern } from '#core/protocol/tokens.mjs';

const OUTSIDE_TOUCHES_LINE = new RegExp(`^(?:-\\s*)?(?:${markPattern('word.outsideTouches')})`, 'm'); // T7r: `mimo-touches:` / `outside-touches:`

/**
 * MODEL-USPORA-1: štítek `opravar-1` = 2. pokus (Opus) jen když poslední živý běh Opraváře na PR neuspěl. 1. pokus `uspech` (jde o nové kolo recenze) → Sonnet.
 * POUCENI(#1446): chybí ledger / žádný běh / jiný výsledek než `uspech` = dnešní chování (Opus). Test: model-uspora.test.mjs.
 */
export function secondAttemptOf(labelled, entries, target) {
  if (!labelled || !Array.isArray(entries)) return labelled;
  const last = entries.filter((e) => e.mode === 'live' && e.druh === 'opravar' && e.target === target).at(-1);
  return last?.vysledek === 'uspech' ? false : true;
}

/**
 * Opravář: ship-blocked, nebo poslední `## RECENZE — oprav` od vlastníka pro aktuální hlavu bez pozdějšího REPORTu Opraváře. Bez needs-human a opravar-2.
 * OPRAVAR-K-CHATU-1: needs-chat blokuje jako needs-human, dokud Chat nerozšíří touches a neobnoví RECENZI (`needsChatResolved`, prompt-issue.mjs).
 * #1097/#1127: `pr.files` (#1117: nebo `touches` issue z Refs) zasahuje opusOnlyTouches (IAM, schvalování, pravidla, server …) → `forbidden: true`
 * → baseModel Opus, gateByStage jen Opus. Workflowy a zbytek Teamwain opravuje Sonnet (#1127); výjimku pro workflowy dál hlídá opravar.md
 * (a)–(f) + workflow-diff-guard.mjs. Chybí seznam (wq) → `forbidden: true` (fail closed).
 */
export function opravarCandidates(snap, { repair, labels, wq, gateRisk = defaultGateRisk(), entries = null, fileExists, actors: given, sessionBots } = {}) {
  const actors = actorsOf({ actors: given }), bots = sessionBotsOf({ sessionBots }); // T257: the REPORT of the Fixer may come from the bot of a session (Codex, agent-cli); the review never
  const forbiddenList = opusOnlyPatterns(wq);
  const issueByNumber = new Map((snap.issues ?? []).map((i) => [i.number, i]));
  const out = [], notes = [], ext = loadExtendConfig();
  for (const pr of snap.prs ?? []) {
    const l = labelsOf(pr); if (ignoredPr(pr, repair, snap.repo) || l.includes(repair.labels.needsHuman)) continue;
    const lastFix = (pr.comments ?? []).filter((c) => byOwner(c, actors) && startsWith(c, repair.recenzent.fixMark)).at(-1);
    const fixForHead = lastFix && acceptShasOf(pr).some((sha) => String(lastFix.body).includes(`<!-- recenzent:${sha} -->`))
      && !(pr.comments ?? []).some((c) => byReporter(c, actors, bots) && startsWith(c, accepts('heading.reportOpravar')) && Date.parse(c.created_at) > Date.parse(lastFix.created_at));
    // T257 (#1580): the workflow of such a session refuses an edited review, so it is not started for nothing; a new comment starts it.
    if (fixForHead && lastFix.updated_at && lastFix.updated_at !== lastFix.created_at && isSessionPr(pr, actors, bots)) { notes.push({ kind: 'recenze-upravena', target: pr.number, text: `PR #${pr.number}: recenze s výtkami byla upravena, napište ji jako nový komentář` }); continue; }
    // POUCENI(#1583): cap stays; fresh owner `RECENZE — oprav` on opravar-2 → note `opravar-vycerpano` (not in SAFE_NOTE_KINDS). Test: dispecer-ticho.test.mjs.
    if (l.includes(repair.labels.opravarAttempts.at(-1))) { if (fixForHead) notes.push({ kind: 'opravar-vycerpano', target: pr.number, text: `PR #${pr.number}: nové „RECENZE — oprav“, ale Opravář vyčerpal pokusy (${repair.labels.opravarAttempts.at(-1)}) — rozhodne Chat` }); continue; }
    const refIssues = parseRefs(pr.body).map((n) => issueByNumber.get(n)).filter(Boolean), refTouches = refIssues.flatMap((i) => parseMeta(i.body, wq).meta?.touches ?? []);
    const opravarReport = newest((pr.comments ?? []).filter((c) => byReporter(c, actors, bots) && startsWith(c, accepts('heading.reportOpravar')) && OUTSIDE_TOUCHES_LINE.test(String(c.body))));
    if (repair.labels.needsChat && l.includes(repair.labels.needsChat) && !(fixForHead && needsChatResolved({ report: opravarReport, fix: lastFix, issues: refIssues, touches: refTouches, files: pr.files ?? [], ...(fileExists ? { exists: fileExists } : {}) }))) { notes.push({ kind: 'ceka-na-chat-touches', target: pr.number, text: `PR #${pr.number}: needs-chat — rozšiřte touches #${parseRefs(pr.body)[0] ?? '?'} a obnovte RECENZI` }); continue; }
    if (!l.includes(labels.blocked) && !fixForHead) continue;
    // POUCENI(#1117): soubor, který v PR ještě není, by z `pr.files` dostal forbidden: false → proto i touches z Refs.
    // #1127: heuristika „`.github/` v recenzi ⇒ forbidden“ odpadla — workflow opravuje Sonnet. Test: opravar-forbidden.test.mjs.
    const outside = lastFix && refTouches.length > 0 ? outsideNote(pr, lastFix, refTouches, ext, fileExists, parseRefs(pr.body)[0]) : null; if (outside) { notes.push(outside); continue; }
    const forbidden = !Array.isArray(forbiddenList) || forbiddenTouches([...(pr.files ?? []), ...refTouches], forbiddenList).length > 0;
    // #1128: Haiku jen když soubory PR i touches z Refs (bez `+`) jsou všechny docs — glob v touches = code (fail closed).
    const docsOnly = !forbidden && (pr.files ?? []).length > 0 && docsOnlyFiles([...pr.files, ...refTouches.map((t) => String(t).replace(/^\+/, ''))], gateRisk);
    out.push({ druh: 'opravar', target: pr.number, files: pr.files ?? [], risk: pr.risk === 'A' ? 'A' : 'B', forbidden, ...(docsOnly ? { docsOnly: true } : {}), secondAttempt: secondAttemptOf(l.includes(repair.labels.opravarAttempts[0]), entries, pr.number), hotfix: l.includes(labels.hotfix),
      // POUCENI(#1282): a new owner `## RECENZE — oprav` on the same head is a new trigger — key carries its numeric comment id (never text); same review = same key.
      keyPart: `${pr.head?.sha ?? '?'}:${lastFix?.id ?? 'blocked'}`, priority: 0 });
  }
  return { candidates: out, notes };
}

/** Dorovnání: needs-rebase bez needs-human. */
export function dorovnaniCandidates(snap, { repair }) {
  const out = [];
  for (const pr of snap.prs ?? []) {
    const l = labelsOf(pr);
    if (ignoredPr(pr, repair, snap.repo) || l.includes(repair.labels.needsHuman) || !l.includes(repair.labels.needsRebase)) continue;
    out.push({ druh: 'dorovnani', target: pr.number, risk: pr.risk === 'A' ? 'A' : 'B', keyPart: pr.head?.sha ?? '?', priority: 0 });
  }
  return { candidates: out, notes: [] };
}
