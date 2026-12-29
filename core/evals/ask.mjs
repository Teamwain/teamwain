// core/evals/ask.mjs — T25b (#1168): asks an app one question. The app is one command: one line of JSON `{ id, question }` goes in, one line `{ id, answer, source }` comes out.
// It is started again for every question: a crash costs one answer, and an app that reads all of its input first (or does not flush) works too.
// Any trouble = undefined ("not measured") without a reason: an error of the app may hold the text of a document, so it is neither shown nor kept.
// The command runs the code of the change WITHOUT a ban on the network and WITHOUT a separate user (that comes with part T25c of #434): own computer and own data only.
// Tried on short scripts on Linux; NOT verified live with a real app, on macOS or on Windows (there only the command itself is ended, not what it started).
import { spawn } from 'node:child_process';
import { parseAnswers } from './format.mjs';

/** Every limit of the measurement in one place. `totalMs` covers both versions and the repeats, `outputBytes` is for one answer. Estimates, a pilot will show the right ones. */
export const LIMITS = Object.freeze({ questionMs: 120_000, totalMs: 60 * 60_000, outputBytes: 1024 * 1024, questions: 200 });

const ENV_NAMES = ['PATH', 'HOME', 'LANG'];
const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGQUIT'];

/** The answer in the output of the app: exactly one record, with the id we asked for and a text. */
function answerIn(chunks, id) {
  let line;
  try { line = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)).trim(); } catch { return undefined; }
  if (line.includes('\n')) return undefined;
  const { answers } = parseAnswers(`{"schemaVersion":1,"answers":[${line}]}`);
  return answers?.length === 1 && answers[0].id === id && answers[0].answer !== undefined ? answers[0] : undefined;
}

/** The app and everything it started: it leads its own process group. A process that made another group for itself stays (T25c closes that);
 *  when it also holds the output open, the question is "not measured" and only after the whole limit, even though the app has already answered right. */
function endAll(child) {
  try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
}

/**
 * @param {string[]} command program and parameters, never a line for a shell
 * @param {{ id: string, question: string }} question only these two fields leave, whatever else the object holds
 * @param {{ cwd: string, env: Record<string, string|undefined>, ms: number, outputBytes?: number }} options
 * @returns {Promise<{ id: string, answer: string, source?: string } | undefined>} undefined = not measured
 */
export function askApp([program, ...args], { id, question }, { cwd, env, ms, outputBytes = LIMITS.outputBytes }) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(program, args, { cwd, env: Object.fromEntries(ENV_NAMES.filter((n) => env[n] !== undefined).map((n) => [n, env[n]])), stdio: ['pipe', 'pipe', 'ignore'], detached: process.platform !== 'win32', windowsHide: true });
    } catch { resolve(undefined); return; } // e.g. a zero byte in a parameter; the message would quote it
    const chunks = [];
    let size = 0;
    let done = false;
    // The app has its own group, so Ctrl+C or Ctrl+\ in the terminal does not reach it.
    const onSignal = (signal) => { finish(undefined); process.kill(process.pid, signal); };
    const finish = (answer) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      for (const s of SIGNALS) process.off(s, onSignal);
      if (child.pid) endAll(child);
      child.stdout.destroy();
      resolve(answer);
    };
    const timer = setTimeout(() => finish(undefined), ms);
    for (const s of SIGNALS) process.on(s, onSignal);
    child.on('error', () => finish(undefined));
    child.on('exit', () => endAll(child)); // a helper left behind would hold the output open
    child.on('close', (code) => finish(code === 0 ? answerIn(chunks, id) : undefined));
    child.stdout.on('data', (chunk) => {
      size += chunk.length;
      if (size > outputBytes) finish(undefined); else chunks.push(chunk);
    });
    child.stdin.on('error', () => {}); // the app may end without reading; its answer and exit code decide
    child.stdin.end(`${JSON.stringify({ id, question })}\n`);
  });
}
