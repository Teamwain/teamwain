// Ported from <upstream> scripts/ops/lib/dispatch-work.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md), split by candidate kind (350 lines per file); port changes (T2l2) are listed in docs/rozhodnuti/T2l2-vyber-prace.md
// Port change (T2l2): the owner (OWNER_LOGIN upstream) = `actors` (trust.actors, `ctx.actors`; else the project's trust.actors; empty = nobody = nothing starts); every project path / label is read from the work queue / dispatch data.
import { parseRefs } from '#core/train/touches-scope.mjs';
import { vetoMode } from '#core/approval/veto-paths.mjs';
import { reportAnswersFix, chatDecisionAnswers, DECISION_MARK } from '#core/approval/recenzent-retry.mjs';
import { acceptShasOf, chatOksForHead, cueOf, freshReportFor, newest, reportAfter, reviewsForHead } from './head-facts.mjs';
import { DROP_MARKS, labelProblems } from './dispatch-label.mjs';
import { SHA40, actorsOf, byOwner, defaultGateRisk, docsOnlyFiles, docsPending, hasChatOk, ignoredPr, labelsOf, reviewFacts, sessionBotsOf, startsWith } from './work-shared.mjs';
import { accepts } from '#core/protocol/tokens.mjs';

/**
 * Recenzent (podmínky od 4. 11., fakta pro hlavu #1004): jen draft, bez ship-blocked / ready-to-ship / needs-human, Refs #N.
 * Hlava = `acceptShas` (H a commity za merge masteru), čerstvost = `headDate` reálné hlavy. B jen s platným chat-ok (pojistka #938).
 * VETO-B2-3 (#1008): `veto` = `pr.vetoPlanOk === true` (plán vetoEligibility ze snímku) a `ctx.codeAllowed(N)`. Režim `tap`: B dál jen s chat-ok,
 * kandidát s `veto` dostane `kod: true` (stínový podpis). Režim `veto` (`riskB.mode`): B s `veto` je kandidát i bez chat-ok (`kod: true`),
 * B bez `veto` jen s chat-ok. Kód jen u nové recenze (ne vrácení štítku, ne kontrola review-sha).
 * Klíč `<H>:<podnět>`: podnět = nejnovější z REPORTu použitého pro rozhodnutí a platného chat-ok (bez ohledu na riziko, #1027); `statusOnly` = `<H>:status`.
 * „Vrať štítek“: poslední recenze hlavy je `## RECENZE — schváleno…`, PR bez štítků péče a po recenzi přibyl REPORT od vlastníka.
 * Nedraft PR s Refs bez ready-to-ship / ship-blocked = poznámka `nedraft-bez-pece` (jen vidět, nic se nespouští).
 * #1068: `labelLive` (štítkový krok Dispečera zapisuje) a PR splní labelProblems → Recenzent se nespouští (štítek dá skript, poznámka `stitek-dispecerem`).
 * `codePending(N, sha)`: pro hlavu čeká vydaný kód (`issued`) → nový běh B ani druhý kód (poznámka `ceka-na-kod`). Režim `veto`: „Vrať štítek“
 * po `## RECENZE — schváleno (B, veto)` pro hlavu (i řetěz) nečeká na chat-ok, když `pr.vetoPlanOk`.
 */
const docsFact = (pr, risk, gateRisk) => (risk === 'A' && docsOnlyFiles(pr.files, gateRisk) ? { docsOnly: true } : {});

export function recenzentCandidates(snap, { repair, labels, train, codeAllowed, codePending, labelLive = false, gateRisk = defaultGateRisk(), actors: given, sessionBots: givenBots, labelRules } = {}) {
  const actors = actorsOf({ actors: given });
  const sessionBots = sessionBotsOf({ sessionBots: givenBots }); // T5a2: counts ONLY in reportAfter / freshReportFor below
  const mode = vetoMode(train);
  const out = [], notes = [], rr = repair.recenzent, mark = rr.reportMark;
  for (const pr of snap.prs ?? []) {
    const l = labelsOf(pr);
    if (ignoredPr(pr, repair, snap.repo)) continue;
    if (!pr.draft) {
      if (parseRefs(pr.body).length > 0 && ![labels.blocked, labels.ready].some((x) => l.includes(x))) notes.push({ kind: 'nedraft-bez-pece', target: pr.number, text: `PR #${pr.number}: nedraft bez ready-to-ship / ship-blocked — nikdo se o něj nestará` });
      continue;
    }
    if ([labels.blocked, labels.ready, repair.labels.needsHuman, repair.labels.needsChat].some((x) => x && l.includes(x))) continue;
    if (parseRefs(pr.body).length === 0 || !SHA40.test(pr.head?.sha ?? '')) continue;
    // POUCENI(#1068): úsporný průchod po chat-ok je deterministický → štítek dá Dispečer (0 tokenů, i ve 🔴); Recenzent B by ho jen zopakoval.
    // Jen když štítkový krok opravdu zapisuje — ve stínu (PAT bez práva na štítky) zůstává Recenzent B beze změny. Test: dispatch-label.test.mjs.
    // Až po riziku: labelProblems bere jen `pr.risk === 'B'` — u A zůstává Recenzent A beze změny.
    const risk = pr.risk === 'A' ? 'A' : 'B';
    if (labelLive === true && labelProblems(pr, { repair, labels, repo: snap.repo, actors, rules: labelRules }).length === 0) { notes.push({ kind: 'stitek-dispecerem', target: pr.number, text: `PR #${pr.number}: štítek dá Dispečer (chat-ok ${pr.head.sha.slice(0, 8)})` }); continue; }
    if (typeof codePending === 'function' && codePending(pr.number, pr.head.sha) === true) { notes.push({ kind: 'ceka-na-kod', target: pr.number, text: `PR #${pr.number}: čeká vydaný kód Recenzenta B pro hlavu` }); continue; }
    const last = reviewsForHead(pr, actors).at(-1);
    // POUCENI(#1027): chat-ok jde do podnětu bez ohledu na riziko — u A by klíč `<H>:<REPORT>` po chat-ok zůstal „už uspělo“ navždy.
    const chatOk = newest(chatOksForHead(pr, actors));
    const veto = risk === 'B' && pr.vetoPlanOk === true && typeof codeAllowed === 'function' && codeAllowed(pr.number) === true;
    const needChat = risk === 'B' && !(mode === 'veto' && veto);
    const waitChat = () => notes.push({ kind: 'ceka-na-chat', target: pr.number, text: `PR #${pr.number}: riziko B — čeká na značku Chatu chat-ok:${pr.head.sha.slice(0, 8)}` });
    // Vrať štítek (#1004 bod 6): schválená hlava, štítek pryč bez nové hlavy, po recenzi REPORT (Dorovnání / Opravář). Bez REPORTu ne.
    if (last && startsWith(last, accepts('review.approved'))) {
      const relabel = !l.includes(repair.labels.needsRebase) ? reportAfter(pr, mark, last, actors, sessionBots) : null;
      if (!relabel) continue;
      // #1068 (ŘEZ 2 bod 2): schváleno podle (b′) v režimu veto → po Dorovnání bez chat-ok (odvozená hlava = reviewsForHead nad acceptShas).
      const vetoApproved = mode === 'veto' && pr.vetoPlanOk === true && startsWith(last, accepts('review.approvedVeto'));
      if (risk === 'B' && !chatOk && !vetoApproved) { waitChat(); continue; }
      if (docsPending(pr, notes)) continue;
      out.push({ druh: 'recenzent', target: pr.number, risk, relabel: true, chatOk: Boolean(chatOk), hotfix: l.includes(labels.hotfix ?? 'hotfix'), ...reviewFacts(pr, risk, `${pr.head.sha}:${cueOf(relabel)}`, actors), ...docsFact(pr, risk, gateRisk), priority: 2 });
      continue;
    }
    const report = freshReportFor(pr, mark, actors, sessionBots), decision = newest((pr.comments ?? []).filter((c) => byOwner(c, actors) && startsWith(c, DECISION_MARK))); let decisionTurn = false; // POUCENI(#1565): Rozhodnutí Chatu, test recenzent-po-reportu
    // POUCENI(#1097): REPORT bez přesného nadpisu `## REPORT pro Chat` (10. 11. #1086, #1090) freshReportFor nenajde → Recenzent B 3 h stál
    // a nikdo to neviděl. Jen poznámka do `stav`, kandidát nevzniká. Test: opravar-forbidden.test.mjs.
    if (!report) { if (hasChatOk(pr, actors)) notes.push({ kind: 'bez-reportu', target: pr.number, text: `PR #${pr.number}: chat-ok je, chybí ${mark} novější než hlava` }); continue; }
    // #1068: sundání štítku Dispečerem vrací štítek Dispečer sám (dispatch-label.mjs) — Recenzent na něj nejde.
    const statusOnly = last && startsWith(last, accepts('review.waitSha')) && !startsWith(last, DROP_MARKS) && (pr.statuses ?? []).includes(rr.reviewShaContext);
    // Tah Chatu bez podmínky pořadí vůči recenzi: poslední recenze chce Chat a platný chat-ok existuje; jednou na podnět hlídá klíč.
    const chatTurn = last && hasChatOk(pr, actors) && ((startsWith(last, rr.riskBMark) && risk === 'B') || (rr.needsChatMark && startsWith(last, rr.needsChatMark))) || reportAnswersFix({ last, report, fixMark: rr.fixMark, actors }) || (decisionTurn = chatDecisionAnswers({ last, decision, needsChatMark: rr.needsChatMark, actors }));
    if (last && !statusOnly && !chatTurn) { if (risk === 'B' && !chatOk && startsWith(last, rr.riskBMark)) waitChat(); continue; }
    if (needChat && !statusOnly && !chatOk) { waitChat(); continue; }
    const cue = statusOnly ? 'status' : cueOf(decisionTurn ? decision : newest([report, chatOk]));
    const kod = veto && !statusOnly ? { kod: true, sha: pr.head.sha, chatOk: Boolean(chatOk) } : {};
    if (docsPending(pr, notes)) continue;
    out.push({ druh: 'recenzent', target: pr.number, risk, chatOk: Boolean(chatOk), hotfix: l.includes(labels.hotfix ?? 'hotfix'), ...reviewFacts(pr, risk, `${pr.head.sha}:${cue}`, actors), ...docsFact(pr, risk, gateRisk), priority: 2, ...kod });
  }
  return { candidates: out, notes };
}
