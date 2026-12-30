// core/connections/closed.mjs — T100g (#1121): a task waits for a confirmation in an idea where nobody can be asked: somebody closed it, or moved it to another repository. The person is told once, in the task. PURE.
import { isActor } from '#core/approval/recenzent-code.mjs';
import { t } from '#core/i18n/index.mjs';

/** Second line of the sentence, by its reason; the reason is also the key of the text (locales/<lang>/connections.json). */
export const NOTE_MARKS = Object.freeze({ closed: '<!-- teamwain-connections-closed v1 -->', moved: '<!-- teamwain-connections-moved v1 -->' });
/** `heading` = `nightShift.noteHeading`: a comment that starts with it does not make the review of the task old (core/queue/night-claim.mjs reviewProblems). */
/** `plan` = the idea needs a confirmed plan (T102 #1197): then the sentence is about the plan, not about files the idea may not even have. */
export const noteText = (reason, idea, { heading, lang, plan = false }) => `${heading} — ${t('connections.closed.title', {}, lang)}\n${NOTE_MARKS[reason]}\n\n${t(`connections.${plan ? 'plan.' : ''}${reason}`, { n: idea }, lang)}`;
/** Did the factory (a trusted login or a bot) write it already? A stranger cannot silence it. */
export const wasTold = (reason, comments, actors) => (comments ?? []).some((c) => (isActor(c?.user?.login, actors) || c?.user?.type === 'Bot') && String(c.body ?? '').replace(/\r\n?/g, '\n').split('\n')[1] === NOTE_MARKS[reason]);

/** The repository an issue lives in ("owner/name", lower case), '' = the answer does not say. */
const homeOf = (issue) => /\/repos\/([^/]+\/[^/]+)$/.exec(issue?.repository_url ?? '')?.[1].toLowerCase() ?? '';
/** GitHub answers for a moved issue with the one in the other repository. `repo` = the name we asked for; `fullName` = async, its name today (a renamed repository is still the same one), asked only when the two differ. */
export async function isMoved(issue, repo, fullName) {
  const home = homeOf(issue);
  return home !== '' && home !== String(repo).toLowerCase() && home !== String(await fullName()).toLowerCase();
}
