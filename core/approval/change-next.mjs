// core/approval/change-next.mjs — CH30: what happens to a finished change in a project of the wizard, where no Chat reads the reviews: a review of risk B that found something returns the change like one of risk A, a clean one asks the person, and
// words of the person under the change return it too. PURE decisions; core/connections/bin/change-next.mjs reads GitHub and prints, the hourly task posts what is printed. A return is the same comment the button of the wizard writes (wizard/js/change.js returnBody),
// so the Fixer, its limit of two repairs and the page that says "being repaired" are those of today. Nothing here approves anything: risk B always needs the person.
import { AI_MODE_CHAT_TASK } from '#core/dispatch/ai-mode.mjs';
import { ignoredPr, labelsOf } from '#core/dispatch/work-shared.mjs';
import { parseRefs } from '#core/train/touches-scope.mjs';
import { TEAMWAIN_APP_ID } from '#core/connections/wizard-app.mjs';
import { isSignedByAi } from '#core/init/ai-text.mjs';
import { t } from '#core/i18n/index.mjs';
import { TOKEN_IDS, accepts, emit, startsWithMark } from '#core/protocol/tokens.mjs';
import { approvalAppId } from './overview-app.mjs';
import { isActor } from './recenzent-code.mjs';
import { kindOfWords } from './wish-words.mjs';

/** Does a person merge the changes here, not a train with a Chat? `train` = a merged change already carried the label "ready" (or it is not known). */
export const personMerges = (config, train) => config?.ai?.mode === AI_MODE_CHAT_TASK && (approvalAppId(config.trust) !== null || train === false);

/**
 * How a review of risk B without the mark of a Chat ends. `findings` = everything that has to be repaired before an approval (every ❌, and whatever the review would only advise to repair first).
 * @returns {'chat'|'fix'|'person'} `chat` = a project with a Chat of its own: as always
 */
export function outcomeB({ config, train, findings }) {
  if (!personMerges(config, train)) return 'chat';
  return findings === 0 ? 'person' : 'fix'; // an odd number is no clean review
}

/** Hidden mark of what this file writes: every comment of a person up to this number was taken over. */
const TAKEN = /<!-- teamwain-person-return v1 c=(\d{1,16}) -->/;
/** The same for our question "do you want something else?" (N2): it is asked once about the same comments, and at most twice under one change. */
const ASKED = /<!-- teamwain-person-ask v1 c=(\d{1,16}) -->/, askedMark = (id) => `<!-- teamwain-person-ask v1 c=${id} -->`, ASKS_MAX = 2;
const takenMark = (id) => `<!-- teamwain-person-return v1 c=${id} -->`;
/** The most characters of one comment, and of all of them together: a comment on GitHub ends at 65 536. */
const WISH_MAX = 2000, WISHES_MAX = 20_000;
const textOf = (c) => String(c?.body ?? '').replace(/\r\n?/g, '\n').trim();
const begins = (c, id) => accepts(id).some((m) => startsWithMark(textOf(c), m));
/** Every heading the factory knows: such a comment has a reader of its own. */
const HEADINGS = TOKEN_IDS.filter((id) => /^(?:heading|review)\./.test(id)).flatMap((id) => accepts(id));
/** A command for a robot ("/rebase", "@dependabot rebase") is no wish; our own names in front of one are. */
const COMMAND = /^(?:\/\w|@(?!claude\b|teamwain\b))/i;

/** What do these words of a trusted person want from the change (wish-words.mjs: return, nothing, doubt)? Written by their own hand, or through our own app; an AI writes under the same login, but through its app or with its signature. An edited comment counts: it only leads to a repair inside `touches`. */
const wordsOf = (c, actors) => {
  const body = textOf(c), app = c?.performed_via_github_app;
  if (!isActor(c?.user?.login, actors) || c.user.type !== 'User' || app === undefined || (app !== null && app.id !== TEAMWAIN_APP_ID)) return 'nothing';
  if (!body || COMMAND.test(body) || body.startsWith('<!--') || TAKEN.test(body) || ASKED.test(body) || isSignedByAi(body) || HEADINGS.some((m) => startsWithMark(body, m))) return 'nothing';
  return kindOfWords(body);
};
export const isWish = (c, actors) => wordsOf(c, actors) === 'return';
/**
 * What nobody took over yet, oldest first. `wishes` = [] unless one of them is a clear request; then the unclear ones go with it, also those we asked about ("Oprav: what I wrote above"). `unsure` = the last unclear comment to ask about, null = none:
 * asked already, or twice under this change (then the wizard still waits for the approval, as always).
 */
export function newWords(comments, actors) {
  const marks = (rule) => comments.filter((c) => isActor(c?.user?.login, actors)).map((c) => Number(rule.exec(textOf(c))?.[1] ?? 0)).filter(Boolean), taken = Math.max(0, ...marks(TAKEN)), asked = marks(ASKED);
  const open = comments.filter((c) => c.id > taken).map((c) => ({ c, kind: wordsOf(c, actors) })).filter((x) => x.kind !== 'nothing'), last = open.at(-1)?.c ?? null;
  if (open.some((x) => x.kind === 'return')) return { wishes: open.map((x) => x.c), unsure: null };
  return { wishes: [], unsure: last && last.id > Math.max(0, ...asked) && asked.length < ASKS_MAX ? last : null };
}

/** A block nothing inside can close, our marks in it broken up (as returnBody of the wizard does). */
function quoted(text) {
  const safe = text.replaceAll('<!--', '<!- -'), bar = '`'.repeat(Math.max(2, ...(safe.match(/`+/g) ?? []).map((run) => run.length)) + 1);
  return `${bar}text\n${safe}\n${bar}`;
}

/** Every comment is cut on its own, and only what really is in the text counts as taken over: the rest has its turn after this repair. */
function quotes(wishes, note) {
  const out = []; let last = 0, size = 0;
  for (const c of wishes) {
    const text = textOf(c), block = quoted(text.slice(0, WISH_MAX)) + (text.length > WISH_MAX ? `\n\n${note}` : '');
    if (size && size + block.length > WISHES_MAX) break;
    out.push(block); size += block.length; last = c.id;
  }
  return { text: out.join('\n\n'), last };
}
/** Does this change have a finding as a RESULT: a cell of a table that begins with ❌, or a line or an item of a list that begins with it? Not a count ("0 ❌", "❌ 0"), a legend, nor the heading of a table. */
export const hasFinding = (text) => text.split('\n').some((l, i, all) => /^\s*(?:(?:[-*+]|\d+[.)])\s+(?:\[[ x]\]\s*)?)?\**❌(?!\**:?\s*(?:0\b|=))/.test(l) || (/^\s*\|(?:[^|]*\|)*?\s*\**❌(?!\**:?\s*0\b)/.test(l) && !/^\s*\|[\s|:-]+$/.test(all[i + 1] ?? '')));

/**
 * Does anybody take words under this change over? Not when it is closed, on its way out or in the hands of a person, nor when the Fixer never takes it: opened by somebody else, for no task (`Refs #N`), a practice one, an ignored number.
 * `pr` = the pull request, or the same as an issue. The one rule for nextOf and for the run that waits (core/connections/wait.mjs): what gets no answer is no reason to walk the queue again.
 */
export const takesWords = ({ pr, actors, labels, ignore = {} }) => pr?.state === 'open' && ![labels.ready, labels.needsHuman, labels.needsChat].some((l) => l && labelsOf(pr).includes(l))
  && isActor(pr.user?.login, actors) && parseRefs(pr.body).length > 0 && !ignoredPr({ ...pr, head: { repoFull: '' } }, { ignore }, '');

/**
 * Is there something in this open change that nobody would ever read? `pr` = the pull request, `comments` = all of them, oldest first, `labels` = { ready, needsHuman, needsChat, opravar2 },
 * `ignore` = the changes the Fixer never takes (`ignore` of the settings of the repairs). Only a change opened by a trusted account for a task (`Refs #N`) is returned: nobody repairs another one, and here the sessions open changes as the owner.
 * Only `c=` of an earlier takeover makes a comment old, not a newer review: whoever wrote while the review was at work must not be overheard.
 * @returns {string | null} the comment to post, null = nothing (also: a repair is under way, it goes first)
 */
export function nextOf({ pr, comments, actors, labels, lang, ignore = {} }) {
  const on = labelsOf(pr), head = pr?.head?.sha, ours = comments.filter((c) => isActor(c?.user?.login, actors));
  if (!takesWords({ pr, actors, labels, ignore }) || !/^[0-9a-f]{40}$/.test(head ?? '') || !pr.head.repo?.full_name || pr.head.repo.full_name !== pr.base?.repo?.full_name) return null;
  const reviews = ours.filter((c) => begins(c, 'heading.review') && textOf(c).includes(`<!-- recenzent:${head} -->`)), last = reviews.at(-1);
  if (last && begins(last, 'review.fix') && !ours.slice(ours.indexOf(last) + 1).some((c) => begins(c, 'heading.reportOpravar'))) return null;
  const { wishes, unsure } = newWords(comments, actors), T = (k) => t(k, {}, lang);
  const fix = (...lines) => [emit('review.fix', lang), '', ...lines, '', `<!-- recenzent:${head} -->`].join('\n');
  if (wishes.length) {
    if (on.includes(labels.opravar2)) return `${T('approval.personReturn.over')}\n\n${takenMark(wishes.at(-1).id)}`;
    const { text, last: upTo } = quotes(wishes, T('approval.personReturn.short'));
    return fix(T('approval.personReturn.heard'), '', `1. ❌ ${T('approval.personReturn.said')}`, '', text, '', T('approval.personReturn.data'), '', takenMark(upTo));
  }
  const left = last && begins(last, 'review.riskB') && hasFinding(textOf(last)) && !on.includes(labels.opravar2);
  if (unsure && !left && !on.includes(labels.opravar2)) return `${T('approval.personReturn.unsure')}\n\n${askedMark(unsure.id)}`; // no heading: neither the review nor the approval changes
  // a review written before CH30: it left findings to a Chat this project does not have
  return left ? fix(`1. ❌ ${T('approval.personReturn.left')}`) : null;
}
