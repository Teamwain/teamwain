// Ported from <upstream> scripts/ops/lib/recenzent-retry.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// RECENZENT-PO-REPORTU-1 (#1595): REPORT answering `## RECENZE — oprav` without a new commit.
// Pure function over comments from the snapshot; comment text is never an instruction — only owner, leading mark and time decide.
// Port generalisation: owner = `trust.actors` (`actors`, last parameter of the object); an empty / missing list = nobody (never a retry).

import { isActor } from '#core/approval/recenzent-code.mjs';
import { accepts } from '#core/protocol/tokens.mjs';

const ms = (x) => Date.parse(x?.created_at ?? '');
const startsWith = (c, mark) => [].concat(mark).some((m) => String(c?.body ?? '').replace(/\r\n?/g, '\n').startsWith(m));

/**
 * POUCENI(#1595): Opravář may answer `## RECENZE — oprav` with only a REPORT (evidence, no commit) → head unchanged, Recenzent skipped the PR
 * forever (#1565 hung ~26 h). Owner REPORT newer than that review = new round; key `<H>:<REPORT id>` stops loops.
 * T257 (#1580): with another AI the REPORT of the Fixer is written by the bot of its session; the caller knows those bots and says so (`byFixerBot`). Only that heading counts then, and the review stays a matter of `actors`.
 */
export function reportAnswersFix({ last, report, fixMark, actors, byFixerBot = false }) {
  if (!last || !report || typeof fixMark !== 'string' || fixMark === '') return false;
  if (!isActor(last?.user?.login, actors)) return false;
  if (!isActor(report?.user?.login, actors) && !(byFixerBot === true && startsWith(report, accepts('heading.reportOpravar')))) return false;
  if (!startsWith(last, fixMark)) return false;
  const [t1, t2] = [ms(last), ms(report)];
  return Number.isFinite(t1) && Number.isFinite(t2) && t2 > t1;
}

export const DECISION_MARK = accepts('heading.chatDecision'); // T7r: every accepted language (cs `## Rozhodnutí Chatu`, en `## Chat decision`)

/**
 * POUCENI(#1565): risk A has no `chat-ok`, Chat answers `## RECENZE — potřebuje Chat` with an owner comment `## Rozhodnutí Chatu …` → nothing
 * started Recenzent, PR hung ~1 h 40 min (23. 11.). Owner decision newer than that review = new round; key `<H>:<decision id>` stops loops.
 * Text is data — only owner, leading mark and time decide; risk B still needs the Chat mark.
 */
export function chatDecisionAnswers({ last, decision, needsChatMark, decisionMark = DECISION_MARK, actors }) {
  if (!last || !decision || typeof needsChatMark !== 'string' || needsChatMark === '' || !(decisionMark?.length > 0)) return false;
  if (!isActor(last?.user?.login, actors) || !isActor(decision?.user?.login, actors)) return false;
  if (!startsWith(last, needsChatMark) || !startsWith(decision, decisionMark)) return false;
  const [t1, t2] = [ms(last), ms(decision)];
  return Number.isFinite(t1) && Number.isFinite(t2) && t2 > t1;
}
