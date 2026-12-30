// core/story/wait.mjs — T131 (#1287): how long the work stood still because a person had to say something. PURE. Two sources, both on GitHub: a question of the factory, and the label "waiting for the person".
// Several questions at the same time are one wait. A tap in a channel outside GitHub is not seen here.
import { IDEA_ASK_MARK, IDEA_DONE_MARK, WAITING_LABEL } from '#core/human/constants.mjs';
import { RISK_GUARD_MARK } from '#core/dispatch/approve-reply.mjs';
import { accepts } from '#core/protocol/tokens.mjs';
import { authorOf, hasMark } from './who.mjs';

const ms = (iso) => Date.parse(iso ?? '');

/** Labels that let a waiting task go: ready, or waiting for its turn in the shared queue. */
export const releaseLabels = ({ wq }) => ['label.pripraveno', 'label.veFronte'].flatMap((id) => accepts(id, wq));

/** Waits of one issue as `{ from, to }`; `uncertain` = something that may be the answer was written in the meantime and nobody can tell by whom. */
function waitsOf({ issue, comments, events }, ctx, now) {
  const asked = (mark) => comments.filter((c) => hasMark(c, mark, ctx)).map((c) => ms(c.created_at)), labeled = (names) => events.filter((e) => e.event === 'labeled' && names.includes(e.label?.name)).map((e) => ms(e.created_at));
  const guard = asked(RISK_GUARD_MARK), released = labeled(releaseLabels(ctx));
  const starts = [...asked(IDEA_ASK_MARK), ...labeled([WAITING_LABEL])];
  /** The risk guard takes a task back to the draft without asking again when its question still waits, so the draft label behind the question is a wait too. */
  const guarded = [...guard, ...labeled(accepts('label.navrh', ctx.wq)).filter((at) => guard.some((g) => at > g))];
  const ends = [
    ...comments.filter((c) => authorOf(c, ctx) === 'person' || hasMark(c, IDEA_DONE_MARK, ctx)).map((c) => ms(c.created_at)),
    ...events.filter((e) => e.event === 'unlabeled' && e.label?.name === WAITING_LABEL).map((e) => ms(e.created_at)),
    ...(issue.closed_at ? [ms(issue.closed_at)] : []), now,
  ];
  const until = (from, list) => ({ from, to: Math.min(...list.filter((e) => e >= from)) });
  const waits = [...starts.map((from) => until(from, ends)), ...guarded.map((from) => until(from, [...ends, ...released]))].filter((w) => Number.isFinite(w.to));
  const doubts = comments.filter((c) => authorOf(c, ctx) === 'uncertain').map((c) => ms(c.created_at));
  return { waits, uncertain: waits.some((w) => doubts.some((d) => d > w.from && d < w.to)) };
}

/** @returns {{ ms: number, uncertain: boolean }} the time covered by at least one wait */
export function waitingTime(threads, ctx, now) {
  const all = threads.map((x) => waitsOf(x, ctx, now));
  let total = 0, end = -Infinity;
  for (const w of all.flatMap((x) => x.waits).sort((a, b) => a.from - b.from)) {
    total += Math.max(0, w.to - Math.max(w.from, end));
    end = Math.max(end, w.to);
  }
  return { ms: total, uncertain: all.some((x) => x.uncertain) };
}
