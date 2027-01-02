// bin/commands/migrate.mjs — `teamwain migrate [--dir P] [--apply]` (T63b+c, #607): moves a project from the old product names to Teamwain (table: core/rename/map.mjs).
// Dry run by default (prints the plan and the `gh` commands for labels, variables, secrets and environments); `--apply` writes the files.
// Exit: 0 ok, 2 bad usage / a target path exists already / a pin must be changed first. The logic lives in core/rename/migrate.mjs.
import { runMigrate } from '#core/rename/migrate.mjs';
import { parse, rootOf } from './common.mjs';

export const USAGE = 'teamwain migrate [--dir P] [--apply]';
const OPTIONS = { apply: { type: 'boolean', default: false } };

export async function main(argv, { env = process.env, write = (s) => console.log(s) } = {}) {
  const { values, positionals, error } = parse(argv, OPTIONS);
  if (error || positionals.length) { write(`${error ?? `unknown argument: ${positionals.join(' ')}`}\nusage: ${USAGE}`); return 2; }
  const r = runMigrate({ dir: rootOf(values, env), apply: values.apply });
  for (const l of r.lines) write(l);
  return r.code;
}
