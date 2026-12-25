// bin/commands/dispatch.mjs — `teamwain dispatch <tick|stav|selftest|BOT> [--now ISO] [--ledger PATH] [--dir P]` — the Dispatcher of the factory (server, 0 tokens of the model).
// A thin wrapper over core/dispatch/dispatcher.mjs: arguments in, exit code out. `tick` finds work and (live) starts Routines, `stav` shows what would start (read only), `selftest` checks the network and the credentials,
// the bot subcommand (the upstream name, see core/dispatch/cli-names.mjs) is one pass of the command channel. Exit: 0 ok, 1 error (GitHub read, configuration, bad argument), 2 selftest failed.
// Nothing here starts a Routine on its own: the mode file of the project (`live` only exactly) decides, and a bad argument is an error, never a guess.
import { BOT_ALIAS } from '#core/dispatch/cli-names.mjs';
import { main as dispatcher } from '#core/dispatch/dispatcher.mjs';
import { parse, redact, rootOf } from './common.mjs';

const SUBCOMMANDS = { tick: 'tick', stav: 'stav', selftest: 'selftest', [BOT_ALIAS]: 'bot' };
export const USAGE = `teamwain dispatch <${Object.keys(SUBCOMMANDS).join('|')}> [--now ISO] [--ledger PATH] [--dir P]`;
const OPTIONS = { now: { type: 'string' }, ledger: { type: 'string' } };

export async function main(argv, { env = process.env, deps = {}, write = (s) => console.log(s) } = {}) {
  const { values, positionals, error } = parse(argv, OPTIONS);
  const sub = SUBCOMMANDS[positionals?.[0]];
  if (error || !sub || positionals.length !== 1) { write(`${error ?? `unknown or missing subcommand${positionals?.[0] ? `: ${positionals[0]}` : ''}`}\nusage: ${USAGE}`); return 1; }
  const extra = [...(values.now ? ['--now', values.now] : []), ...(values.ledger ? ['--ledger', values.ledger] : [])];
  try { return await (deps.dispatcher ?? dispatcher)([sub, ...extra], { write, root: rootOf(values, env), env, deps: deps.dispatch ?? {} }); } catch (e) { write(`dispatch: ${redact(e)}`); return 1; }
}
