// core/connections/format.mjs — T100g (#1121): "this is how your files belong together": the one fixed shape of the question the role Zadavatel writes under an idea with more files, and its reader.
// What a person sees on GitHub is what the machine reads: there is no second, hidden copy that could say something else. Everything that came from a file is data: it is made harmless and never obeyed.
import { createHash } from 'node:crypto';
import { t } from '#core/i18n/index.mjs';
import { IDEA_ASK_MARK } from '#core/human/constants.mjs';
import { clean } from './clean.mjs';
import { parsePlan, planLines, readPlan, roomLine } from './plan.mjs';
import { ANSWER_MARK } from './wizard-app.mjs';

/** Second line of the question; the first one is the ordinary mark of a question of the Zadavatel, so the whole existing way of asking and answering works. */
export const CONNECTIONS_MARK = '<!-- teamwain-connections v1 -->';
/** T102 (#1197): the same question with the whole plan of the app above it. One comment, one "yes": the plan, the files and the open questions together (core/connections/plan.mjs). */
export const PLAN_MARK = '<!-- teamwain-plan v1 -->';
export const LIMITS = Object.freeze({ links: 15, questions: 3, name: 60, why: 200, question: 240, example: 130, answer: 500, change: 2000 });

const ARROW = '→';
export { clean };
const isList = (v) => Array.isArray(v) || v === undefined;

/** What the AI worked out, checked and made harmless. Throws a sentence for the AI when the shape is wrong. @returns {{ links: {from,to,why}[], questions: {text,example}[] }} */
export function readDraft(draft) {
  if (!draft || typeof draft !== 'object' || !isList(draft.links) || !isList(draft.questions)) throw new Error('draft: { "links": [{ "from", "to", "why" }], "questions": [{ "text", "example" }] } expected');
  const links = (draft.links ?? []).map((l) => ({ from: clean(l?.from, LIMITS.name), to: clean(l?.to, LIMITS.name), why: clean(l?.why, LIMITS.why) }));
  const questions = (draft.questions ?? []).map((q) => ({ text: clean(q?.text, LIMITS.question), example: clean(q?.example, LIMITS.example) }));
  if (links.length > LIMITS.links) throw new Error(`links: at most ${LIMITS.links}, keep the most important ones`);
  if (questions.length > LIMITS.questions) throw new Error(`questions: at most ${LIMITS.questions}, keep the most important ones`);
  if (links.some((l) => !l.from || !l.to || !l.why)) throw new Error('links: every one needs from, to and why');
  if (questions.some((q) => !q.text)) throw new Error('questions: every one needs a text');
  const plan = draft.plan === undefined ? null : readPlan(draft.plan);
  if (!plan && !links.length && !questions.length) throw new Error('nothing to confirm: no link and no question');
  if (plan && questions.some((q) => !q.example)) throw new Error('questions: in a plan every one needs your proposal in "example", the person accepts it with one "yes"');
  return { links, questions, ...(plan ? { plan } : {}) };
}

export const linkLine = (l) => `- \`${l.from}\` ${ARROW} \`${l.to}\`: ${l.why}`;

/** 8 hex of what the person sees: another question = another print. A copied answer carries it, so a "yes" to an older question never confirms a newer one. Always counted from the text itself. */
export const printOf = ({ links, questions, plan }) => createHash('sha256').update(JSON.stringify([links.map((l) => [l.from, l.to, l.why]), questions.map((q) => [q.text, q.example]), ...(plan ? [plan] : [])])).digest('hex').slice(0, 8);

/** The whole comment (without the footer of the session). @param {object} draft see readDraft @param {{ files: number, lang: string }} o */
export function renderQuestion(draft, { files, lang, link = '' }) {
  const { links, questions, plan } = readDraft(draft);
  const T = (key, vars) => t(`connections.${key}`, vars, lang), of = (key) => (plan ? `plan.${key}` : key);
  const asked = questions.map((q, i) => `${i + 1}. ${q.text}${q.example ? ` (${T(of('example'))} \`${q.example}\`)` : ''}`);
  const text = [
    IDEA_ASK_MARK, ...(plan ? [PLAN_MARK, ANSWER_MARK, T('plan.strip'), '', `**${T('plan.title')}**`, '', ...planLines(plan, lang)] : [CONNECTIONS_MARK, ANSWER_MARK, `**${T('title')}**`, '', T('lead', { n: files })]),
    ...(links.length ? ['', ...(plan ? [`**${T('plan.files')}**`, ''] : []), ...links.map(linkLine)] : []),
    ...(asked.length ? ['', `**${T(of('unclear'))}**`, '', ...asked] : []),
    ...(link ? ['', T('tap', { url: link })] : []),
    '', T(of('how'), { yes: T(of('yes')) }), ...(asked.length ? ['', T(of('how.answers'))] : []), '', T(of('how.change')),
  ].join('\n');
  return `${text}\n\n${T('print', { print: printOf(parseQuestion(text)) })}${plan ? `\n${roomLine()}` : ''}`;
}

const LINK = new RegExp(`^- \`([^\`]+)\` ${ARROW} \`([^\`]+)\`: (.+)$`);
const QUESTION = /^([1-9])\. (.+?)(?: \([^`()]*`([^`]+)`\))?$/;
const linesOf = (body) => String(body ?? '').replace(/\r\n?/g, '\n').split('\n');

/** Is this body a question a person has to confirm before anything is built (the files, or the whole plan)? Decided by its first two lines only. */
export function isConnections(body) {
  const [first, second] = linesOf(body);
  return first?.trim() === IDEA_ASK_MARK && [CONNECTIONS_MARK, PLAN_MARK].includes(second?.trim());
}
export const isPlan = (body) => isConnections(body) && linesOf(body)[1].trim() === PLAN_MARK;

/** The question back from the comment; everything is made harmless again, because anybody with the right to write may have written it. */
export function parseQuestion(body) {
  if (!isConnections(body)) return null;
  const links = [], questions = [];
  for (const line of linesOf(body)) {
    const l = LINK.exec(line), q = l ? null : QUESTION.exec(line);
    if (l) links.push({ from: clean(l[1], LIMITS.name), to: clean(l[2], LIMITS.name), why: clean(l[3], LIMITS.why) });
    else if (q && Number(q[1]) === questions.length + 1) questions.push({ text: clean(q[2], LIMITS.question), example: clean(q[3], LIMITS.example) });
  }
  return { links: links.slice(0, LIMITS.links), questions: questions.slice(0, LIMITS.questions), ...(isPlan(body) ? { plan: parsePlan(linesOf(body)) } : {}) };
}

/** Whole first lines that mean "it fits", in every language of the project comments, without accents. Anything else is "it is different". */
const YES = new Set(['sedi', 'sedi to', 'sedi postav to', 'sedi to postav to', 'sedi postavte to', 'ano', 'ano sedi', 'ano sedi to', 'ano postav to', 'ano postavte to', 'ano sedi postav to', 'ano sedi postavte to', 'ano sedi to postav to', 'it fits', 'it fits build it', 'yes', 'yes it fits', 'yes build it', 'yes it fits build it', 'passt', 'passt bau es', 'passt bauen', 'passt bauen sie es', 'ja', 'ja passt', 'ja bau es', 'ja bauen sie es', 'ja passt bau es', 'ja passt bauen sie es']);
/** T102 (#1197): the plan asks "do you agree?", so people answer that too. Only under a plan. A polite word at the end changes nothing. */
const AGREE = '(?:souhlasim|v poradku|ok|okay|yes|i agree|agree|agreed|ja|einverstanden|ich bin einverstanden|in ordnung)', BUILD = '(?:postavit|postavte|postavte to|postav to|build it|bauen|baut es)';
const PLAN_YES = new RegExp(`^(?:${AGREE}(?: (?:(?:a|and|und) )?${BUILD})?|${BUILD})$`);
const YES_FIRST = /^(?:ano|yes|ja) (?=.)/, POLITE = / (?:prosim|please|bitte|dekuji|dekuju|diky|thanks|thank you|danke)$/;
const agrees = (said) => { const s = said.replace(POLITE, ''); return YES.has(s) || PLAN_YES.test(s) || PLAN_YES.test(s.replace(YES_FIRST, '')); };
/** A thumb up and its friends say yes too. Only these: a thumb down, a doubt or anything unknown stays in the text, and then it is no yes. */
const GLAD = /(?:\u{1F44D}|\u{1F44C}|\u{1F64F}|\u{1F44F}|\u{1F642}|\u{1F60A}|[\u{1F600}-\u{1F604}]|\u{1F973}|\u{1F64C}|\u{1F4AA}|\u{1F91D}|\u{1F389}|\u{1F680}|\u2705|\u2714|\u2764)[\u{1F3FB}-\u{1F3FF}]?\u{FE0F}?/gu;
/** A comment that is nothing but thanks answers nothing: it neither confirms nor takes a confirmation back. */
const THANKS = new Set(['diky', 'diky moc', 'dekuji', 'dekuju', 'dekuji moc', 'thanks', 'thanks a lot', 'thank you', 'thank you very much', 'danke', 'danke schon', 'vielen dank']);
const plain = (s) => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[*_.,!\p{Pd}]+/gu, ' ').replace(/\s+/g, ' ').trim();
export const isThanks = (body) => THANKS.has(plain(String(body ?? '').replace(/\p{Extended_Pictographic}|[\u{1F3FB}-\u{1F3FF}]|\u{FE0F}/gu, ' ')));
/** T164 (#1365): under a plan with an advice ("this is better bought, we can build that instead") an answer with one of these words chooses the other thing, so it is no yes to this plan. A false hit costs one question. */
const OTHER = /(?<!\p{L})(?:druhe|druhou|druhy|druha|radeji|radsi|spise?|misto toho|the other|the second|rather|prefer|instead|(?:das|die) andere|(?:das|die) zweite|lieber|eher|stattdessen)(?!\p{L})/u;
const ANSWER = /^([1-9])\s*[:.)]\s*(\S.*)$/;
/** The line with the print of the question in an answer copied from the overview (ui/js/connections.js). */
const PRINT = /^\[([0-9a-f]{8})\]$/;
export const withoutPrint = (body) => linesOf(body).filter((l) => !PRINT.test(l.trim())).join('\n');

/**
 * The answer of the person: "it fits" on the first line and nothing but numbered answers below it; every other text is a correction, never a yes.
 * @returns {{ yes: boolean, answers: string[], print: string|null }} `answers[i]` = '' when question i + 1 stayed open; `print` = the question it was copied for, null = written by hand; `advice` (option) = the plan has one
 */
export function readReply(body, questions, { plan = false, advice = false } = {}) {
  const print = linesOf(body).map((l) => PRINT.exec(l.trim())?.[1]).find(Boolean) ?? null;
  const [first = '', ...rest] = linesOf(withoutPrint(body)).map((l, i) => (i ? l : l.replace(GLAD, ' ')).trim()).filter((l, i) => l && !(i && isThanks(l) && !/\p{Extended_Pictographic}/u.test(l.replace(GLAD, ''))));
  const answers = Array.from({ length: questions }, () => '');
  if (!(plan ? agrees(plain(first)) : YES.has(plain(first)))) return { yes: false, answers, print };
  for (const line of rest) {
    const m = ANSWER.exec(line), at = m ? Number(m[1]) - 1 : -1;
    if (!m || at >= questions || answers[at]) return { yes: false, answers: answers.map(() => ''), print };
    answers[at] = clean(m[2], LIMITS.answer);
  }
  if (advice && answers.some((a) => OTHER.test(plain(a)))) return { yes: false, answers: answers.map(() => ''), print };
  return { yes: true, answers, print };
}
