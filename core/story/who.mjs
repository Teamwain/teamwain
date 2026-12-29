// core/story/who.mjs — T131 (#1287): who really wrote something on GitHub. An AI writes under the login of a person, so the login alone says nothing.
// Only facts decide: the type of the account, the app GitHub names (`performed_via_github_app`) and the marks and signatures the factory leaves. What they do not settle is `uncertain`, never "nobody".
import { viaOverview } from '#core/approval/overview-app.mjs';
import { isActor } from '#core/approval/recenzent-code.mjs';
import { isThanks, readReply } from '#core/connections/format.mjs';
import { asPersonal } from '#core/connections/wizard-app.mjs';
import { isNo, isYes } from '#core/dispatch/approve-reply.mjs';
import { AGENT_MARKS, factsOf } from '#core/dispatch/factory-metrics.mjs';
import { isSignedByAi } from '#core/init/ai-text.mjs';
import { startsWithMark } from '#core/protocol/tokens.mjs';

export const textOf = (x) => String(x?.body ?? '').replace(/\r\n?/g, '\n');
/** Without quoted lines: a person who answers under a quotation of the AI is still a person. */
const ownWords = (x) => textOf(x).split('\n').filter((l) => !/^ {0,3}>/.test(l)).join('\n').trim();
/** Text of the factory or of an AI: every hidden mark opens the comment, a signature or a protocol heading stands in it. */
const isMachineText = (x) => ownWords(x).startsWith('<!--') || AGENT_MARKS.some((m) => ownWords(x).includes(m)) || isSignedByAi(ownWords(x));

const TEAM = ['OWNER', 'MEMBER', 'COLLABORATOR'];
/** May this account speak for the project at all? A stranger's words are neither an intervention nor a mark of the factory. */
export const isTeam = (x, { actors }) => isActor(x?.user?.login, actors) || x?.user?.type === 'Bot' || TEAM.includes(x?.author_association);

/**
 * Who wrote a comment or a review. @param {object} x GitHub API object @param {{ actors: string[], approvalAppId?: number|null }} ctx
 * @returns {'person'|'machine'|'uncertain'|'stranger'}
 */
export function authorOf(x, { actors, approvalAppId = null }) {
  if (!isTeam(x, { actors })) return 'stranger';
  if (x.user?.type === 'Bot' || isMachineText(x)) return 'machine';
  if (!isActor(x.user?.login, actors) || x.user?.type !== 'User') return 'uncertain';
  if (viaOverview(x, approvalAppId) && isYes(x.body)) return 'person';
  return asPersonal(x, readReply(textOf(x), 0).print).performed_via_github_app === null ? 'person' : 'uncertain'; // a missing field is not "no app"
}

/** What a person's comment is: `yes` | `returns` | `answers`, null = only thanks. `asked` = the parsed question about the plan or the files it stands under (or null). */
export function kindOf(comment, asked) {
  const body = textOf(comment);
  if (isThanks(body)) return null;
  if (asked) return readReply(body, asked.questions.length, { plan: Boolean(asked.plan), advice: Boolean(asked.plan?.advice) }).yes ? 'yes' : 'returns';
  return isYes(body) ? 'yes' : isNo(body) ? 'returns' : 'answers';
}

/**
 * Commits of one change made under the login of a person without a trace of an AI. They are repairs by hand only when the other commits do carry the trace: where the AI leaves none, nobody can tell.
 * @returns {{ fixes: number, uncertain: number }}
 */
export function handCommits(commits, { actors }) {
  const own = commits.filter((c) => (c.parents ?? []).length < 2 && c.author?.type === 'User' && isActor(c.author.login, actors));
  const plain = own.filter((c) => factsOf({ pr: {}, commits: [c], actors }).ownerCommits === 1).length;
  const traced = plain < own.length || commits.some((c) => c.author?.type === 'Bot');
  return traced ? { fixes: plain, uncertain: 0 } : { fixes: 0, uncertain: plain };
}

/** A comment of the factory with this mark at its start (a stranger can copy a mark, so the account counts too). */
export const hasMark = (c, mark, ctx) => isTeam(c, ctx) && startsWithMark(textOf(c), mark);
