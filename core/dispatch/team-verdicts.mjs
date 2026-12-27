// T8h: team view of the verdicts on a PR head — two actors must not overwrite each other's verdict.
// PURE functions over the PR snapshot. Only the author (`trust.actors`), the heading mark, the SHA mark and the time decide; the text of a comment is never an instruction.
// Rules (they only TIGHTEN, nothing that is refused today passes after this module):
//   1. A project with fewer than two distinct actors, or a PR without any verdict conflict / actor assignee, behaves exactly as before (the same `pr` object is returned).
//   2. Assignee lock: when the PR is assigned to at least one actor, a positive verdict (`## RECENZE — OK`) of an actor who is NOT an assignee does not count (note `verdikt-cizi-assignee`).
//      Negative verdicts (`oprav`, `potřebuje Chat`) of any actor keep counting: ignoring them would weaken a check that holds today.
//   3. Conflict: for the same head an actor gave OK and another actor gave `oprav` / `potřebuje Chat` → the OK is neutralised and the Dispatcher waits (note `konflikt-verdiktu`),
//      it never follows the latest comment. The assignee is named in the note as the one whose decision is awaited.
import { isActor } from '#core/approval/recenzent-code.mjs';
import { accepts, startsWithMark } from '#core/protocol/tokens.mjs';
import { acceptShasOf } from './head-facts.mjs';
import { t } from '#core/i18n/index.mjs';

export const CONFLICT_NOTE = 'konflikt-verdiktu';
export const FOREIGN_NOTE = 'verdikt-cizi-assignee';
const LOGIN_SAFE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})(?:\[bot\])?$/;
/** A login goes into a note only in the GitHub shape (numbers, letters, hyphen); anything else is `?` (never text from GitHub). */
const safeLogin = (l) => (typeof l === 'string' && LOGIN_SAFE.test(l) ? l : '?');
const body = (c) => String(c?.body ?? '').replace(/\r\n?/g, '\n');
const ms = (iso) => Date.parse(iso ?? '');
const distinctActors = (actors) => new Set((Array.isArray(actors) ? actors : []).filter((a) => typeof a === 'string' && a !== ''));

/** `ok` | `neg` | null — the verdict kind of a comment by its heading (the comments of the Dispatcher itself, `schváleno`, `štítek…`, are no verdict). */
export function verdictKind(c) {
  const b = body(c);
  if (startsWithMark(b, accepts('review.ok'))) return 'ok';
  if (startsWithMark(b, accepts('review.fix')) || startsWithMark(b, accepts('review.needsChat'))) return 'neg';
  return null;
}

/** Logins of the actors assigned to the PR (assignees that are not actors, e.g. a bot, do not lock anything). */
export const actorAssignees = (pr, actors) => [...new Set((pr?.assignees ?? []).filter((l) => isActor(l, [...distinctActors(actors)])))];

/** Is the comment a verdict that counts for THIS head? OK: chat-ok mark for a SHA of acceptShas + newer than the head; negative: recenzent mark for a SHA of acceptShas. */
function countsForHead(c, pr, shas) {
  const k = verdictKind(c);
  if (k === 'ok') return shas.some((s) => body(c).includes(`<!-- chat-ok:${s} -->`)) && Number.isFinite(ms(pr.headDate)) && ms(c.created_at) > ms(pr.headDate);
  if (k === 'neg') return shas.some((s) => body(c).includes(`<!-- recenzent:${s} -->`));
  return false;
}

/**
 * The view the decisions of the Dispatcher use instead of the raw snapshot.
 * @returns {{ pr: object, conflict: boolean, notes: { kind: string, target: number, text: string }[] }}  `pr` is the same object when nothing changes.
 */
export function teamView(pr, actors, { lang = 'cs' } = {}) {
  const same = { pr, conflict: false, notes: [] };
  const team = distinctActors(actors);
  if (team.size < 2 || !pr || !Array.isArray(pr.comments)) return same;
  const shas = acceptShasOf(pr);
  if (shas.length === 0) return same;
  const list = [...team];
  const mine = pr.comments.filter((c) => isActor(c?.user?.login, list) && countsForHead(c, pr, shas));
  if (mine.length === 0) return same;
  const assignees = actorAssignees(pr, list);
  const drop = new Set();
  const notes = [];
  const n = pr.number;
  // 2. assignee lock — positive verdicts of a non-assignee do not count
  if (assignees.length > 0) {
    const foreign = mine.filter((c) => verdictKind(c) === 'ok' && !assignees.includes(c.user.login));
    for (const c of foreign) drop.add(c);
    for (const login of new Set(foreign.map((c) => c.user.login))) notes.push({ kind: FOREIGN_NOTE, target: n, text: t('dispatch.note.foreignVerdict', { n, login: safeLogin(login), assignee: safeLogin(assignees[0]) }, lang) });
  }
  // 3. conflict — OK of one actor against a negative verdict of another actor on the same head (what is already dropped does not count)
  const live = mine.filter((c) => !drop.has(c));
  const okBy = new Set(live.filter((c) => verdictKind(c) === 'ok').map((c) => c.user.login));
  const negBy = new Set(live.filter((c) => verdictKind(c) === 'neg').map((c) => c.user.login));
  const conflict = [...okBy].some((a) => [...negBy].some((b) => b !== a));
  if (conflict) {
    for (const c of live) if (verdictKind(c) === 'ok') drop.add(c);
    const who = [...new Set([...okBy, ...negBy])].map(safeLogin).sort().join(', ');
    notes.push({ kind: CONFLICT_NOTE, target: n, text: t('dispatch.note.verdictConflict', { n, logins: who, assignee: assignees.length > 0 ? safeLogin(assignees[0]) : '-' }, lang) });
  }
  if (drop.size === 0 && notes.length === 0) return same;
  return { pr: { ...pr, comments: pr.comments.filter((c) => !drop.has(c)) }, conflict, notes };
}
