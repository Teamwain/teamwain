// core/setup/prompt.mjs — the interactive part of `teamwain setup`: plain Node `readline`, no dependencies (T6a, issue #178).
// Never asks for a secret: the questions are in answers.mjs and contain choices only.
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { DEFAULT_LANGUAGE, isLanguage, t } from '#core/i18n/index.mjs';
import { QUESTIONS, normalizeYesNo, questionText, yesNoHint, yesNoLabel } from './answers.mjs';

/** `{ ask(text) -> Promise<string>, askHidden(text) -> Promise<string>, close() }` on stdin / stdout. `askHidden` prints the text and reads a line WITHOUT echo (the output of readline is muted meanwhile). */
export function terminalIo(input = process.stdin, output = process.stdout) {
  let muted = false;
  const sink = new Writable({ write(chunk, _enc, cb) { if (!muted) output.write(chunk); cb(); } });
  const rl = createInterface({ input, output: sink, terminal: Boolean(input.isTTY) });
  return {
    ask: (text) => rl.question(text),
    askHidden: async (text) => { output.write(text); muted = true; try { return await rl.question(''); } finally { muted = false; output.write('\n'); } },
    close: () => rl.close(),
  };
}

/** Lines `NAME=value` from a text (the `--secrets-stdin` input) -> Map. The text is never printed; a line without `=` or with an invalid name is ignored. */
export function parseSecretLines(text) {
  const m = new Map();
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const i = line.indexOf('=');
    if (i > 0 && /^[A-Za-z_][A-Za-z0-9_]{0,99}$/.test(line.slice(0, i).trim()) && line.slice(i + 1) !== '') m.set(line.slice(0, i).trim(), line.slice(i + 1));
  }
  return m;
}

/** Asks every applicable question (a closed list is re-asked until valid; the default on an empty line). @returns {Promise<object>} raw answers
 *  T7d: the first question (`projectLanguage`) is bilingual and asked in the default language; every later text is in the language the person chose. */
export async function collectAnswers(io, { say = () => {}, verifyRepo, ctx = {} } = {}) {
  const a = {};
  let lang = DEFAULT_LANGUAGE;
  for (const q of QUESTIONS) {
    if (q.when && !q.when(a)) continue;
    if (q.ask && !q.ask(a, ctx)) continue; // T9e: asked only in the situation `ctx` describes (e.g. no package.json)
    const def = q.def(a, ctx);
    for (;;) {
      const hint = q.yesNo ? ` [${yesNoHint(lang)}]` : q.choices ? ` [${q.choices.join('/')}]` : '';
      const shown = q.yesNo ? yesNoLabel(def, lang) : def;
      const raw = (await io.ask(`${questionText(q, lang)}${hint}${shown !== undefined ? ` ${t('setup.prompt.default', { value: shown }, lang)}` : ''}: `)).trim();
      const v = q.yesNo ? normalizeYesNo(raw === '' ? def : raw) : raw === '' ? def : raw;
      if (v === undefined) { say(t('setup.prompt.required', {}, lang)); continue; }
      if (q.choices && !q.choices.includes(v)) { say(t('setup.prompt.pickOne', { choices: q.yesNo ? yesNoHint(lang) : q.choices.join(', ') }, lang)); continue; }
      if (q.key === 'repo' && !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(v)) { say(t('setup.prompt.repoShape', {}, lang)); continue; }
      if (q.key === 'repo' && verifyRepo) { const err = verifyRepo(v); if (err) { say(err); continue; } }
      a[q.key] = v;
      if (q.key === 'projectLanguage' && isLanguage(v)) lang = v;
      break;
    }
  }
  return a;
}
