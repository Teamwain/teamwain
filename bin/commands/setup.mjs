// bin/commands/setup.mjs — `teamwain setup [--answers <json|file>] [--plan] [--yes] [--no-github] [--secrets-stdin] [--dir P] [--skip-repo-check]` (T6a #178, T6b #182) and `teamwain setup --ci --from-issue N [--dir P]` (T10a #251).
// Thin: arguments -> core/setup/run.mjs (terminal) or core/setup/ci.mjs (GitHub Actions, answers from a form issue).
// Exit: 0 ok, 1 init conflict (nothing overwritten), 2 bad input / not logged in, 3 a GitHub step failed. Interactive without a terminal is refused (use --answers).
// A secret value is NEVER an argument: hidden prompt, or lines `NAME=value` on stdin with --secrets-stdin (then stdin carries data only, so --yes is needed).
import { readFileSync } from 'node:fs';
import { collectAnswers, parseSecretLines, terminalIo } from '#core/setup/prompt.mjs';
import { realExec } from '#core/setup/steps/exec.mjs';
import { ghRepoView, runSetup, setupContext, takeoverRefusal } from '#core/setup/run.mjs';
import { runSetupCi, writeActionOutputs } from '#core/setup/ci.mjs';
import { parse, prNumber, rootOf } from './common.mjs';

export const USAGE = 'teamwain setup [--answers <json|file>] [--plan] [--yes] [--no-github] [--secrets-stdin] [--skip-repo-check] [--dir P]\n       teamwain setup --ci --from-issue <N> [--dir P]   (inside GitHub Actions: answers from the form issue; GH_TOKEN, GITHUB_REPOSITORY)';
const OPTIONS = { answers: { type: 'string' }, plan: { type: 'boolean', default: false }, 'skip-repo-check': { type: 'boolean', default: false }, yes: { type: 'boolean', default: false }, 'no-github': { type: 'boolean', default: false }, 'secrets-stdin': { type: 'boolean', default: false }, ci: { type: 'boolean', default: false }, 'from-issue': { type: 'string' } };

/** `--answers` = inline JSON (starts with `{`) or a path to a JSON file. */
function readAnswers(arg) {
  const text = arg.trim().startsWith('{') ? arg : readFileSync(arg, 'utf8');
  return JSON.parse(text);
}

/** The GitHub side: the executor, the confirmation (terminal or --yes) and the source of secret values (hidden prompt or stdin lines). */
function githubDeps(p, io, deps, say) {
  const yes = p.values.yes;
  const piped = p.values['secrets-stdin'] ? parseSecretLines(deps.stdinText ?? readFileSync(0, 'utf8')) : null;
  return {
    exec: deps.exec ?? realExec, yes, say: io ? say : undefined, canConfirm: Boolean(io), date: deps.date,
    confirm: async (text) => (yes ? true : io ? /^(a|ano|y|yes)$/i.test((await io.ask(`${text} [a/N] `)).trim()) : false),
    readSecret: async (name, env) => {
      if (piped) return piped.get(name) ?? null;
      if (io?.askHidden) return (await io.askHidden(`Hodnota ${name} pro environment ${env} (bez echa, prázdné = nastavím později): `)).trim() || null;
      return null;
    },
  };
}

export async function main(argv, { env = process.env, deps = {}, write = console.log } = {}) {
  const p = parse(argv, OPTIONS);
  if (p.error) { write(p.error); write(USAGE); return 2; }
  if (p.positionals.length) { write(USAGE); return 2; }
  if (p.values.ci || p.values['from-issue'] !== undefined) return ciMain(p, { env, deps, write }); // T10a
  if (p.values['secrets-stdin'] && p.values.answers === undefined) { write('setup: --secrets-stdin needs --answers (stdin carries the secrets, not the answers)'); return 2; }
  if (p.values['secrets-stdin'] && !p.values.yes && !p.values.plan && !p.values['no-github']) { write('setup: --secrets-stdin needs --yes (stdin carries the secrets, so there is no terminal to confirm in)'); return 2; }
  const refusal = takeoverRefusal(rootOf(p.values, env)); // T94j: before the first question
  if (refusal) { for (const l of refusal) write(l); return 2; }
  const wantsIo = !p.values.plan && !p.values['secrets-stdin'] && (p.values.answers === undefined || (!p.values.yes && !p.values['no-github']));
  const io = deps.io ?? (wantsIo && process.stdin.isTTY ? terminalIo() : null);
  let raw;
  try {
    try {
      if (p.values.answers !== undefined) raw = readAnswers(p.values.answers);
      else if (p.values.plan) raw = {};
      else {
        if (!io) { write('setup: interactive mode needs a terminal; pass --answers <json|file> (or --plan)'); return 2; }
        raw = await collectAnswers(io, { say: write, verifyRepo: p.values['skip-repo-check'] ? undefined : (deps.checkRepo ?? ghRepoView), ctx: setupContext(rootOf(p.values, env)) });
      }
    } catch (e) { write(`setup: cannot read the answers: ${String(e.message).split('\n')[0]}`); return 2; }
    const github = p.values['no-github'] || p.values.plan ? (p.values.plan && !p.values['no-github'] ? {} : null) : githubDeps(p, io, deps, write);
    const r = await runSetup({ raw, dir: rootOf(p.values, env), plan: p.values.plan, skipRepoCheck: p.values['skip-repo-check'], checkRepo: deps.checkRepo, doctor: deps.doctor, env, github });
    for (const l of r.lines) write(l);
    return r.code;
  } finally { if (!deps.io) io?.close?.(); }
}

/** T10a: `--ci --from-issue N`: no questions (the answers are in the form issue), `--yes` implied, no terminal, no secrets. Options of the terminal wizard are refused, not ignored. */
async function ciMain(p, { env, deps, write }) {
  const n = prNumber(p.values['from-issue']);
  if (!p.values.ci || !n) { write('setup: --ci and --from-issue <N> (a positive issue number) go together'); write(USAGE); return 2; }
  const clash = ['answers', 'plan', 'no-github', 'secrets-stdin', 'skip-repo-check'].filter((k) => p.values[k] !== undefined && p.values[k] !== false);
  if (clash.length) { write(`setup: --ci takes the answers from the issue and always writes to GitHub: not with ${clash.map((k) => `--${k}`).join(', ')}`); return 2; }
  const r = await runSetupCi({ issue: n, dir: rootOf(p.values, env), env, exec: deps.exec ?? realExec, doctor: deps.doctor, date: deps.date });
  for (const l of r.lines) write(l);
  try { if (r.summary) writeActionOutputs(env, r.summary); } catch (e) { write(`setup: the output of the action could not be written (${String(e.message).split('\n')[0]})`); }
  return r.code;
}
