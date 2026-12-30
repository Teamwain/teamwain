// core/approval/second-review.mjs — T240 (#1534): may the second AI be asked about this change, and whose answer counts. Pure: no network, no clock, nothing is written.
// 🔴 The answer is DATA. It approves nothing, it is only passed on as at most MAX_FINDINGS short texts; "approved" in it means nothing here or anywhere else.
// The caller (core/approval/bin/second-review.mjs) runs `before` first: when that decides, GitHub is not asked at all.
import { isActor } from '#core/approval/recenzent-code.mjs';
import { addonState, RUNS } from '#core/addons/gate.mjs';
import { UNKNOWN_AI, aiOfProject } from '#core/init/ai-text.mjs';
import { OTHER_WRITERS, SERVICES, WORKFLOW_BOT, secondReviewSettings } from './second-review-accounts.mjs';

export const ADDON = 'second-ai-review';
export const MAX_FINDINGS = 5;
export const MAX_TEXT = 1500;
const MAX_PATH = 300;

export const markOf = (head) => `<!-- teamwain-second-review v1 head=${head} -->`;
/**
 * The states; the guide of the Reviewer (STEP 2b) has a rule for each one. Every reason why the second look did not happen has its own state, so the review never says something that is not true (T253 #1564):
 * `without` = asked and the time ran out | `unasked` = the question could not be put (GitHub, settings, arguments; `reason` says which) | `same` = the second AI wrote the change | `author` = nobody knows which AI wrote it.
 */
export const STATES = Object.freeze(['off', 'ask', 'wait', 'use', 'without', 'unasked', 'same', 'author']);
/** The one shape of the answer (T241 reads it): every field is always there. */
export const answer = (state, reason, more = {}) => ({ state, provider: '', name: '', say: '', mark: '', until: '', findings: [], more: 0, reason, ...more });
/** What the answers of one change share. */
const about = (s, head) => ({ provider: s.provider, name: s.name, say: s.say, mark: markOf(head) });

/**
 * What the settings alone decide. @param {object} o `{ config, head, risk, addons }` (`addons` = the catalog, tests)
 * @returns {{ done: object } | { settings: object }}
 */
export function before({ config, head, risk, addons }) {
  if (addonState(config, ADDON, addons) !== RUNS) return { done: answer('off', 'the add-on is switched off') };
  const settings = secondReviewSettings(config);
  if (settings.problem) return { done: answer('unasked', `the settings review.second cannot be used (${settings.problem}), see teamwain doctor`) };
  if (settings.scope === 'risk-b' && risk !== 'B') return { done: answer('off', 'only changes with risk B are in the scope', about(settings, head)) };
  return { settings };
}

const loginOf = (x) => x?.user?.login;
const ms = (iso) => Date.parse(iso ?? '');
const linesOf = (body) => String(body ?? '').replace(/\r\n?/g, '\n').split('\n').filter((l) => l.trim() !== '');

/**
 * Which AI wrote the change (null = not known). The Copilot agent has its own account; a project with one AI = that AI, whatever the description says;
 * with several, or when the data of the Dispatcher could not be read (`dispatchMissing`: there may be more AIs than the settings show), the description decides: the first words of our workflow,
 * or the signature at the end from an actor. Two different AIs in it = not known. It only says who wrote the change, never that anyone may do something.
 */
export function writerOf(pr, config, dispatch, dispatchMissing = false) {
  const services = [...Object.values(SERVICES), ...Object.values(OTHER_WRITERS)];
  const only = (found) => (found.length === 1 ? found[0].ai : null);
  const byLogin = services.find((s) => s.authors?.includes(loginOf(pr)));
  if (byLogin) return byLogin.ai;
  const main = aiOfProject(config, dispatch);
  if (main !== UNKNOWN_AI && !dispatchMissing) return main;
  const lines = linesOf(pr?.body).map((l) => l.trim());
  if (loginOf(pr) === WORKFLOW_BOT) return only(services.filter((s) => lines.some((l) => s.session?.test(l))));
  if (!isActor(loginOf(pr), config.trust?.actors)) return null;
  return only(services.filter((s) => lines.slice(-3).some((l) => s.signed.test(l))));
}

/**
 * When we asked about this head: the first request counts, so a repeated one never makes the waiting longer. NaN = nobody asked.
 * The ONE place that knows a request (T252, #1563): the command, the Dispatcher and the overview must never disagree about it. After the two lines only a footer under `---` may follow.
 */
function askedAt(comments, settings, mark, actors) {
  const times = comments.filter((c) => {
    if (!isActor(loginOf(c), actors) || (c.updated_at ?? c.created_at) !== c.created_at) return false;
    const [say, second, footer] = linesOf(c.body); // a quoted mark (`> …`, in a code block, in the middle of a text) is not a request
    return (settings.say ? say === settings.say : say !== undefined) && second === mark && (footer === undefined || footer.trim() === '---');
  }).map((c) => ms(c.created_at)).filter(Number.isFinite);
  return times.length ? Math.min(...times) : NaN;
}

/** Control characters, marks that turn the direction of a text and invisible ones go away; the rest stays as written. */
const clean = (text) => String(text ?? '').replace(/\r\n?/g, '\n').replace(/(?![\n\t])[\p{Cc}\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF\u{E0000}-\u{E007F}]/gu, '').trim();
const cut = (text, max) => (text.length <= max ? text : `${text.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, '')}…`);
const finding = (x, text) => ({ url: cut(clean(x.html_url), MAX_PATH), path: cut(clean(x.path).replace(/\s+/g, ' '), MAX_PATH), line: x.line ?? x.original_line ?? 0, text: cut(clean(text), MAX_TEXT) });

const ITEM = /^\d{1,2}[.)] /;
/** One text may carry a numbered list of findings: each item is one, what stands before the list belongs to the first. */
function itemsOf(body) {
  const parts = clean(body).split(/\n(?=\d{1,2}[.)] )/);
  if (parts.length > 1 && !ITEM.test(parts[0])) parts.splice(0, 2, `${parts[0]}\n${parts[1]}`);
  return parts.filter(Boolean);
}
/** The text of a review that has comments on lines only introduces them: no finding. A numbered list in it still counts, without the words before it. */
const listOf = (body) => clean(body).split(/\n(?=\d{1,2}[.)] )/).filter((t) => ITEM.test(t));

/** The answers of the allowed account to this head: `{ time, items: [[source, text]] }`. A review names its version, so with one the ordinary comments ("the limit is used up") do not count. */
function answersOf({ reviews, reviewComments, comments }, settings, head, asked) {
  const out = [];
  for (const r of reviews) {
    if (loginOf(r) !== settings.account || r.commit_id !== head || r.state === 'DISMISSED' || !Number.isFinite(ms(r.submitted_at))) continue; // one a person has dismissed is no answer any more
    // The comments are chosen by the review they belong to; a reply in a thread makes a review of its own, which is no answer.
    const inline = reviewComments.filter((c) => c.pull_request_review_id === r.id && !c.in_reply_to_id);
    if (!inline.length && !clean(r.body) && r.state === 'COMMENTED') continue;
    out.push({ time: ms(r.submitted_at), items: [...inline.map((c) => [c, c.body]), ...(inline.length ? listOf : itemsOf)(r.body).map((t) => [r, t])] });
  }
  if (out.length) return out;
  for (const c of comments) {
    // An ordinary comment does not say which version it is about, so only one written after our request for this head counts; one of the same second may be older.
    if (loginOf(c) !== settings.account || !(ms(c.created_at) > asked) || !clean(c.body)) continue;
    out.push({ time: ms(c.created_at), items: itemsOf(c.body).map((t) => [c, t]) });
  }
  return out;
}

/**
 * T252 (#1563): how far the question about this head is: `none` (nobody asked), `wait`, `answered`, `missed` (the time ran out without an answer). Only the state and the times, never a text.
 * @param {object} o lists as the REST API returns them; `settings` = `{ waitMinutes, account, say }`; without `account` no answer is known, without `say` any first line counts
 * @returns {{ state: 'none'|'wait'|'answered'|'missed', since: number, until: number }} times in ms (NaN = nobody asked)
 */
export function progressOf({ comments, reviews, reviewComments, settings, head, actors, now }) {
  const lists = { comments: comments ?? [], reviews: reviews ?? [], reviewComments: reviewComments ?? [] };
  const since = askedAt(lists.comments, settings, markOf(head), actors);
  const until = since + settings.waitMinutes * 60_000;
  if (Number.isNaN(since)) return { state: 'none', since, until };
  if (settings.account && answersOf(lists, settings, head, since).length) return { state: 'answered', since, until };
  return { state: now.getTime() < until ? 'wait' : 'missed', since, until };
}

/**
 * The decision once GitHub has answered.
 * @param {object} o `{ config, dispatch, dispatchMissing, settings, head, now: Date, pr, reviews, reviewComments, comments }` (as the REST API returns them)
 */
export function decide({ config, dispatch, dispatchMissing, settings, head, now, pr, reviews, reviewComments, comments }) {
  const base = about(settings, head);
  if (loginOf(pr) === settings.account) return answer('same', 'the change was written by the account of the second AI', base);
  const writer = writerOf(pr, config, dispatch, dispatchMissing);
  if (!writer) return answer('author', 'it is not known which AI wrote the change, so the second AI could be checking its own work', base);
  if (writer === settings.ai) return answer('same', `the change was written by the same maker as the second AI (${settings.name})`, base);
  const asked = askedAt(comments, settings, base.mark, config.trust?.actors);
  const answers = answersOf({ reviews, reviewComments, comments }, settings, head, asked).sort((a, b) => b.time - a.time);
  if (answers.length) {
    const items = answers.flatMap((a) => a.items), findings = items.slice(0, MAX_FINDINGS).map(([x, text]) => finding(x, text));
    // All of them, the newest first: an empty approval that came later must not hide what an earlier one found in the same version.
    return answer('use', 'the second AI answered about this version', { ...base, findings, more: items.length - findings.length });
  }
  if (Number.isNaN(asked)) return answer('ask', 'nobody asked about this version yet', base);
  const until = asked + settings.waitMinutes * 60_000;
  if (now.getTime() < until) return answer('wait', 'asked, no answer yet', { ...base, until: new Date(until).toISOString() });
  return answer('without', `no answer within ${settings.waitMinutes} minutes`, base);
}
