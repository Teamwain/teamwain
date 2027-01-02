// core/connections/state.mjs — T100g (#1121): how far an idea with more files is: nobody asked yet, waiting for the person, "it is different", confirmed. PURE functions over the idea and its comments (GitHub API objects).
// Only facts of the API decide who confirmed (core/dispatch/approve-reply.mjs isPersonal): a trusted person, not a bot, not an AI session writing under the owner's login, never an edited comment; the answer pressed in the setup wizard counts too (wizard-app.mjs).
import { WEB_PROFILES } from '#core/security/web-only.mjs';
import { isActor } from '#core/approval/recenzent-code.mjs';
import { IDEA_ASK_MARK, IDEA_DONE_MARK } from '#core/human/constants.mjs';
import { startsWithMark } from '#core/protocol/tokens.mjs';
import { t } from '#core/i18n/index.mjs';
import { isPersonal } from '#core/dispatch/approve-reply.mjs';
import { CLAUDE_SIGNATURE, isSignedByAi } from '#core/init/ai-text.mjs';
import { isWhole, planContext } from './plan.mjs';
import { asPersonal } from './wizard-app.mjs';
import { LIMITS, clean, isConnections, isThanks, linkLine, parseQuestion, printOf, readReply, withoutPrint } from './format.mjs';

/** The number of files the wizard handed over: right behind its own first line, so nothing in the text of a file can pretend to be it (wizard/js/predat.js writes it). */
const HANDED = /^<!-- teamwain-handover v1 [\w-]+ -->\n+<!-- teamwain-files v1 (\d{1,3}) -->\n/;
/** A file attached on GitHub. */
const ATTACHED = /https:\/\/github\.com\/(?:user-attachments\/(?:files|assets)|[\w.-]+\/[\w.-]+\/(?:files|assets)\/\d+)\/[\w./%-]+/g;
const textOf = (x) => String(x?.body ?? '').replace(/\r\n?/g, '\n');
/** Without quoted blocks: the text of a file is in one, an address in it is no attachment. An unclosed block runs to the end, as on GitHub. */
const unquoted = (s) => s.replace(/^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^ {0,3}\1[`~]*[ \t]*$|(?![\s\S]))/gm, '');
const attachments = (s) => unquoted(s).match(ATTACHED) ?? [];
const isMark = (c, mark) => startsWithMark(textOf(c), mark);
/** The signature of Claude Code counts anywhere in the text, whatever address its link has. */
const CLAUDE_START = CLAUDE_SIGNATURE.slice(0, CLAUDE_SIGNATURE.indexOf('('));
/** Written by the factory, whoever's login and whichever AI it used (its signatures: core/init/ai-text.mjs). */
const byFactory = (c) => textOf(c).startsWith('<!-- teamwain-') || textOf(c).includes(CLAUDE_START) || isSignedByAi(textOf(c));

/** Files that belong to the idea: handed over by the wizard, attached to the idea, or attached by a trusted person before the idea was done. */
export function countFiles(idea, comments, actors) {
  const trusted = (comments ?? []).filter((c) => isActor(c?.user?.login, actors)), done = trusted.findIndex((c) => isMark(c, IDEA_DONE_MARK));
  const said = (done < 0 ? trusted : trusted.slice(0, done)).filter((c) => c.user.type !== 'Bot' && !byFactory(c));
  return Number(HANDED.exec(textOf(idea))?.[1] ?? 0) + new Set([idea, ...said].flatMap((x) => attachments(textOf(x)))).size;
}

/** The newest question about the files, asked by a trusted account. */
export const questionOf = (comments, actors) => (comments ?? []).findLast((c) => isActor(c?.user?.login, actors) && isConnections(textOf(c))) ?? null;
/** May this comment answer a question about the files at all? */
export const isReply = (c, actors) => isPersonal(asPersonal(c, readReply(textOf(c), 0).print), actors) && !byFactory(c) && !isThanks(textOf(c));

/**
 * @returns {{ state: 'none'|'ask'|'waiting'|'changed'|'confirmed', settled: boolean, files: number, links: object[], questions: { text: string, example: string, answer: string }[], change: string, stale: boolean, print: string, url: string|null }}
 * `plan` (option) = this idea needs a confirmed plan (T102 #1197, `needsPlan` in hold.mjs), so without one the state is `ask`; in the answer it is the plan the person saw.
 * `none` = at most one file, nothing to confirm · `ask` = more files and nobody asked (or another question buried it before an answer) · `waiting` = no answer that counts · `changed` = "it is different", `change` = the words of the person · `confirmed`.
 * `settled` (only with `confirmed`) = the role wrote its "done" after the answer, so the answers are in the tasks: only then may they be built. A "done" written without a confirmation closes nothing, the person can still answer after it.
 * `stale` (only with `changed`) = the person said yes to an older question: the valid one has to be asked again.
 */
export function connectionState(idea, comments, actors, { plan = false } = {}) {
  const files = countFiles(idea, comments, actors), ask = questionOf(comments, actors);
  const result = (state, more) => ({ state, settled: false, files, links: [], questions: [], change: '', stale: false, print: '', url: null, ...more });
  if (!ask) return result(files > 1 || plan ? 'ask' : 'none');
  const asking = parseQuestion(textOf(ask)), { links, questions } = asking, print = printOf(asking), open = questions.map((q) => ({ ...q, answer: '' })), whole = asking.plan ? { plan: asking.plan } : {};
  if (plan && !isWhole(asking.plan)) return result('ask'); // a question about the files alone, or a plan with something left out
  const advice = Boolean(asking.plan) && comments.slice(0, comments.indexOf(ask) + 1).some((c) => isActor(c?.user?.login, actors) && parseQuestion(textOf(c))?.plan?.advice); // said once: a plan written again after it has none, and still an answer may choose the other thing
  const read = (c) => readReply(textOf(c), questions.length, { plan: Boolean(asking.plan), advice }), foreign = (c) => ![null, print].includes(read(c).print); // copied for another question
  const fits = (c) => c !== undefined && read(c).yes && !foreign(c);
  const asked = Date.parse(ask.updated_at ?? ask.created_at); // a question that was changed has to be confirmed again
  const later = comments.slice(comments.indexOf(ask) + 1), byRole = (c, mark) => isActor(c?.user?.login, actors) && isMark(c, mark), replies = [];
  for (const c of later) {
    // Another question of the role: what is said after it answers that one.
    if (byRole(c, IDEA_ASK_MARK)) { if (!replies.length) return result('ask'); break; }
    if (byRole(c, IDEA_DONE_MARK) && fits(replies.at(-1))) break; // the tasks are made from this answer
    if (isReply(c, actors) && !(Date.parse(c.created_at) < asked)) replies.push(c);
  }
  if (!replies.length) return result('waiting', { links, questions: open, print, ...whole });
  const older = (c) => foreign(c) && readReply(textOf(c), LIMITS.questions, { plan: true, advice }).yes; // its "yes" says nothing about this one; its "it is different" is still a sentence of the person
  const last = replies.at(-1);
  if (!fits(last)) return result('changed', { ...whole, links, questions: open, print, change: clean(replies.filter((c) => !older(c)).map((c) => withoutPrint(textOf(c))).join(' / '), LIMITS.change), stale: older(last), url: last.html_url ?? null });
  const { answers } = read(last), settled = later.slice(later.indexOf(last) + 1).some((c) => byRole(c, IDEA_DONE_MARK));
  return result('confirmed', { ...whole, settled, links, questions: questions.map((q, i) => ({ ...q, answer: answers[i] || (asking.plan ? q.example : '') })), print, url: last.html_url ?? null }); // the "yes" to a plan accepts its proposals too
}

/** The state without which no task of the idea may start. */
export const mayBuild = ({ state, settled }) => state === 'none' || (state === 'confirmed' && settled);

/** What goes word for word into every task made from a confirmed idea: `context` = how the files belong together, `criteria` = what the finished app is checked by. An open question stays open. */
export function taskText({ state, links, questions, url, plan }, lang, { profile } = {}) {
  if (state !== 'confirmed') return { context: '', criteria: '' };
  const T = (key, vars) => t(`connections.task.${key}`, vars, lang);
  const known = questions.filter((q) => q.answer), open = questions.filter((q) => !q.answer);
  const context = [
    `### ${plan ? t('connections.plan.task.title', {}, lang) : T('title')}`, '', T('data', { url: url ?? '-' }), '', ...(plan ? [...planContext(plan, lang), ''] : []), ...links.map(linkLine),
    ...known.map((q) => `- ${q.text} **${T('answer')}** ${q.answer}`),
    ...(open.length ? ['', `**${T('open')}**`, '', ...open.map((q) => `- ${q.text}`)] : []),
  ];
  const by = () => T(`check.look.${WEB_PROFILES.includes(profile) ? 'picture' : 'person'}`); // a photo only of a web app; anything else, or not known, a person tries
  const seen = plan?.look && !plan.look.given ? [`- [ ] ${T('check.look', { primary: plan.look.primary, by: by() })}`] : []; // the approved main colour has to be visible
  return { context: context.join('\n'), criteria: [...seen, ...links.map((l) => `- [ ] ${T('check', { from: l.from, to: l.to, why: l.why })}`), ...known.map((q) => `- [ ] ${T('check.answer', { question: q.text, answer: q.answer })}`)].join('\n') };
}
