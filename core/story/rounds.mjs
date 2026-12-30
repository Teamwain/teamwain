// core/story/rounds.mjs — T131 (#1287): rounds of review of one change. PURE. A verdict is said in a comment, in a formal review of GitHub, or in both: the same verdict about the same head is one round.
import { accepts } from '#core/protocol/tokens.mjs';
import { hasMark, isTeam, textOf } from './who.mjs';

const ms = (iso) => Date.parse(iso ?? '');
/** Verdict -> its headings and its formal state. The notes of the Dispatcher under the same heading (a label, waiting for a commit) are no round. */
const VERDICTS = Object.freeze({ ok: { marks: ['review.ok', 'review.approved'].flatMap((id) => accepts(id)), state: 'APPROVED' }, fix: { marks: accepts('review.fix'), state: 'CHANGES_REQUESTED' }, needsChat: { marks: accepts('review.needsChat') } });
/** The head a comment names itself (marks of the Reviewer and of Chat). */
const NAMED = /<!-- (?:recenzent|chat-ok):([0-9a-f]{40}) -->/;

/** Rounds of one verdict; `heads` = the commits were needed to tell them apart, `unsure` = even they do not say it (rewritten history). */
function roundsWith({ marks, state }, { comments, reviews, commits }, ctx) {
  const said = comments.filter((c) => hasMark(c, marks, ctx)), formal = reviews.filter((r) => state && r.state === state && isTeam(r, ctx));
  const heads = new Set(formal.map((r, n) => r.commit_id ?? n)); // more reviewers of one head are one round
  if (!said.length || !heads.size) return { rounds: said.length + heads.size, heads: false, unsure: false };
  const shas = new Set(commits.map((c) => c.sha));
  const about = said.map((c) => { const named = NAMED.exec(textOf(c))?.[1]; return { named, sha: named ?? commits.findLast((x) => ms(x.commit?.committer?.date) <= ms(c.created_at))?.sha }; });
  const alone = [...heads].filter((h) => !about.some((a) => a.sha === h));
  return { rounds: said.length + alone.length, heads: true, unsure: alone.some((h) => about.some((a) => !a.named && (!a.sha || !shas.has(h)))) };
}

/** @returns {{ all: object, fix: object }} rounds of every verdict, and only those that sent the change back; both `{ rounds, heads, unsure }` over all the changes */
export function reviewRounds(changes, ctx) {
  const over = (verdicts) => changes.flatMap((c) => verdicts.map((v) => roundsWith(v, c, ctx)))
    .reduce((a, b) => ({ rounds: a.rounds + b.rounds, heads: a.heads || b.heads, unsure: a.unsure || b.unsure }), { rounds: 0, heads: false, unsure: false });
  return { all: over(Object.values(VERDICTS)), fix: over([VERDICTS.fix]) };
}
