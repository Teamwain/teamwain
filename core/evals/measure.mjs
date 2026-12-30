// core/evals/measure.mjs — T25b (#1168): asks the old and the new version of an app the same questions and says what got worse.
// The questions, the rules and the command are those of the OLD version, so a change cannot make its own test easier.
import { askApp, LIMITS } from './ask.mjs';
import { compareAnswers, RESULTS, verdictOf } from './compare.mjs';

/** A worse question is asked again this many times: a model may answer the same question differently. */
export const REPEATS = 2;

/** Why nothing could be asked at all; a key of the message `cli.evals.run.<reason>`. */
const reasonOf = ({ run, questions }, limits) => (!run ? 'noCommand' : questions.length > limits.questions ? 'tooMany' : undefined);

/**
 * @param {{ mode: string, run?: string[], questions: object[], unknownPhrases?: string[] }} list from `parseQuestions`, of the old version
 * @param {{ before: string, after: string }} dirs folders of the two versions; the command starts in them
 * @returns {Promise<{ mode: string, stop: boolean, rows: { id: string, result: string }[], reason?: string }>} the verdict of `compareAnswers`
 */
export async function measure(list, dirs, { env = process.env, limits = LIMITS, ask = askApp } = {}) {
  if (list.mode === 'off') return verdictOf(list, []);
  const reason = reasonOf(list, limits);
  if (reason) return { ...compareAnswers(list, {}), reason };
  const end = Date.now() + limits.totalMs;
  const answersOf = async (q, cwd) => {
    const ms = Math.min(limits.questionMs, end - Date.now());
    const answer = ms > 0 ? await ask(list.run, { id: q.id, question: q.question }, { cwd, env, ms, outputBytes: limits.outputBytes }) : undefined;
    return answer ? [answer] : [];
  };
  const once = async (q) => {
    const before = await answersOf(q, dirs.before);
    const after = before.length ? await answersOf(q, dirs.after) : []; // without the old answer there is nothing to compare
    return compareAnswers({ ...list, questions: [q] }, { before, after }).rows[0].result;
  };
  const rows = [];
  for (const q of list.questions) {
    let result = await once(q);
    for (let i = 0; i < REPEATS && result === RESULTS.worse; i++) {
      const again = await once(q);
      result = again === RESULTS.better ? RESULTS.same : again; // once worse and once better = chance
    }
    rows.push({ id: q.id, result });
  }
  return verdictOf(list, rows);
}
