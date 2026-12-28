// bin/commands/evals.mjs — the check of the answers of an app that answers with AI. The output never holds a text from the files or from the app.
// `teamwain evals check [<file>]` (T25a, #1150): is the list of questions right? Reads one file, writes nothing, no network, no AI. It names a line and a field.
//   Exit: 0 the list is right, 1 it has problems or cannot be read, 2 bad usage.
// `teamwain evals run --before <folder> --after <folder>` (T25b, #1168): asks the old and the new version of the app the same questions and prints what got worse.
//   Exit: 0 finished (also when nothing could be measured: read the output), 1 the change is stopped or the list of the old version is not right, 2 bad usage.
//   WARNING: it runs the code of the change WITHOUT a ban on the network and WITHOUT a separate user. Until T25c (#434) only on your own computer and with your own
//   data, never in an automation. The app can read the right answers in its own folder and the credentials of
//   the user (files in HOME, on Linux also the environment of the parent process through /proc). The cleaned environment alone does not protect against that.
import { readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { CONFIG_FILE } from '#core/config/index.mjs';
import { LIMITS } from '#core/evals/ask.mjs';
import { compareLines, RESULTS } from '#core/evals/compare.mjs';
import { EVALS_FILE, parseQuestions } from '#core/evals/format.mjs';
import { measure } from '#core/evals/measure.mjs';
import { isLanguage, pickLanguage, t } from '#core/i18n/index.mjs';
import { readInside } from '#core/takeover/disk.mjs';
import { parseObject } from '#core/takeover/parts.mjs';
import { parse, rootOf } from './common.mjs';

export const USAGE = `teamwain evals check [<file>] [--dir P] [--language en|cs|de]
       teamwain evals run --before <folder> --after <folder> [--dir P] [--language en|cs|de]
         (runs the code of both versions without a ban on the network and without a separate user: own computer and own data only, never in an automation;
         the app can read the right answers in its own folder and the credentials of the user who runs the command, on Linux also the environment variables
         of the parent process through /proc: the short list of variables the app gets does not protect against that)`;
const EXPECTED = 'expected: evals check [<file>] | evals run --before <folder> --after <folder>';
const MAX_BYTES = 5 * 1024 * 1024;

/** Text of the file, or undefined: not there, not a file, too big, or not UTF-8. */
function textOf(file) {
  try {
    const st = statSync(file);
    return st.isFile() && st.size <= MAX_BYTES ? new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(file)) : undefined;
  } catch { return undefined; }
}

const isFolder = (path) => statSync(path, { throwIfNoEntry: false })?.isDirectory() === true;

/** The list in `path`, or undefined after its problems are written. `file` = the name for the output. */
function listOf(path, file, lang, write) {
  const text = textOf(path);
  if (text === undefined) { write(t('cli.evals.unreadable', { file }, lang)); return undefined; }
  const { problems, list } = parseQuestions(text);
  for (const p of problems) write(t('cli.evals.line', { line: p.line, problem: t(`cli.evals.problem.${p.code}`, p, lang) }, lang));
  return list;
}

function check(dir, file, lang, write) {
  const list = listOf(resolve(dir, file), file, lang, write);
  if (!list) return 1;
  write(t('cli.evals.ok', { count: list.questions.length, critical: list.questions.filter((q) => q.critical).length, mode: list.mode }, lang));
  return 0;
}

async function runBoth(dirs, env, lang, write) {
  const list = listOf(join(dirs.before, EVALS_FILE), EVALS_FILE, lang, write);
  if (!list) return 1;
  if (!isDeepStrictEqual(list, parseQuestions(textOf(join(dirs.after, EVALS_FILE)) ?? '').list)) write(t('cli.evals.run.listChanged', {}, lang));
  if (list.mode === 'off') { write(t('cli.evals.run.off', {}, lang)); return 0; }
  const verdict = await measure(list, dirs, { env });
  if (verdict.reason) write(t(`cli.evals.run.${verdict.reason}`, { max: LIMITS.questions }, lang));
  for (const line of compareLines(verdict, lang)) write(line);
  const count = verdict.rows.filter((r) => r.result === RESULTS.unmeasured).length;
  if (count) write(t('cli.evals.run.unmeasured', { count, total: verdict.rows.length }, lang));
  return verdict.stop ? 1 : 0;
}

/** Why the words of the command are wrong, or undefined. */
function usageProblem({ values = {}, positionals = [], error }) {
  if (error) return error;
  if (values.language !== undefined && !isLanguage(values.language)) return 'unknown language';
  const sides = [values.before, values.after].filter((v) => v !== undefined).length;
  const right = positionals[0] === 'check' ? positionals.length <= 2 && sides === 0 : positionals[0] === 'run' && positionals.length === 1 && sides === 2;
  return right ? undefined : EXPECTED;
}

export async function main(argv, { env = process.env, write = (s) => console.log(s) } = {}) {
  const parsed = parse(argv, { language: { type: 'string' }, before: { type: 'string' }, after: { type: 'string' } });
  const bad = usageProblem(parsed);
  if (bad) { write(`${bad}\nusage: ${USAGE}`); return 2; }
  const { values, positionals } = parsed;
  const dir = rootOf(values, env);
  const lang = values.language ?? pickLanguage({ config: parseObject(readInside(dir, CONFIG_FILE) ?? '') ?? undefined });
  if (positionals[0] === 'check') return check(dir, positionals[1] ?? EVALS_FILE, lang, write);
  const dirs = { before: resolve(dir, values.before), after: resolve(dir, values.after) };
  const missing = ['before', 'after'].find((side) => !isFolder(dirs[side]));
  if (missing) { write(`--${missing} is not a folder\nusage: ${USAGE}`); return 2; }
  return runBoth(dirs, env, lang, write);
}
