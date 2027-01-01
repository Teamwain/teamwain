// core/evals/compare.mjs — T25a (#1150): the old and the new version of an app over the same questions, and whether the change stops.
// `teamwain evals run` (core/evals/measure.mjs) calls it, by hand only; the add-on `answer-quality` stays planned and off.
// What leaves this file holds only the ID of a question and the result: never the question, the answer or the source.
import { t } from '#core/i18n/index.mjs';
import { GRADES, grade } from './grade.mjs';

export const MODES = Object.freeze(['off', 'report', 'block']);
export const RESULTS = Object.freeze({ worse: 'worse', better: 'better', same: 'same', unmeasured: 'unmeasured' });

function resultOf(before, after) {
  if (before === GRADES.unmeasured || after === GRADES.unmeasured) return RESULTS.unmeasured;
  if (before === after) return RESULTS.same;
  return after === GRADES.good ? RESULTS.better : RESULTS.worse;
}

/** The rows of all questions together. `stop` only in `block` and only for a worse `critical` question. */
export function verdictOf({ mode, questions }, rows) {
  const worse = new Set(rows.filter((r) => r.result === RESULTS.worse).map((r) => r.id));
  return { mode, stop: mode === 'block' && questions.some((q) => q.critical === true && worse.has(q.id)), rows };
}

/**
 * @param {{ mode: string, questions: object[], unknownPhrases?: string[] }} list from `parseQuestions`
 * @param {{ before?: object[], after?: object[] }} saved answers from `parseAnswers`; a missing side = nothing was measured
 * @returns {{ mode: string, stop: boolean, rows: { id: string, result: string }[] }} see `verdictOf`
 */
export function compareAnswers({ mode, questions, unknownPhrases }, { before, after }) {
  if (!MODES.includes(mode)) throw new Error('evals: unknown mode'); // the value is not quoted: it comes from the file
  if (mode === 'off') return verdictOf({ mode, questions }, []);
  const [old, fresh] = [before, after].map((answers) => new Map((answers ?? []).map((a) => [a.id, a])));
  return verdictOf({ mode, questions }, questions.map((q) => ({ id: q.id, result: resultOf(grade(q, old.get(q.id), unknownPhrases), grade(q, fresh.get(q.id), unknownPhrases)) })));
}

/** The result in words, one line for each question. */
export const compareLines = ({ rows, stop }, lang) => [...rows.map(({ id, result }) => `${id}: ${t(`cli.evals.result.${result}`, {}, lang)}`), ...(stop ? [t('cli.evals.stop', {}, lang)] : [])];
