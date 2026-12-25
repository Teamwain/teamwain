// bin/commands/routines.mjs — `teamwain routines [--dir P] [--print]` (T9f, #245): the ready package to create the Routines of the `claude-routines` adapter + the prompt for Claude in Chrome.
// Writes `.teamwain/routines-setup.md` (names only, no secret value) and records it in the manifest; `--print` writes nothing. Exit: 0 ok, 2 bad usage / the project is not `claude-routines`.
// `--model-check <id>` (T81c, #764): read-only question of the hourly task "is there a newer version of my model?"; one line `change <id> <name>` (Sonnet), `tell <id> <name>` (another class: announce only) or `none`, exit 0. `--told` / `--told-at` = the last notice.
import { runRoutines } from '#core/setup/routines-run.mjs';
import { loadCurrentModels, newerModel } from '#core/models/current.mjs';
import { parse } from './common.mjs';

export const USAGE = 'teamwain routines [--dir P] [--print] | routines --model-check <model id> [--told <model id> --told-at <ISO time>]';
const OPTIONS = { print: { type: 'boolean', default: false }, 'model-check': { type: 'string' }, told: { type: 'string' }, 'told-at': { type: 'string' } };

export async function main(argv, { env = process.env, write = (s) => console.log(s), registry, now } = {}) {
  const { values, positionals, error } = parse(argv, OPTIONS);
  const check = values?.['model-check'];
  const stray = check === undefined && (values?.told ?? values?.['told-at']) !== undefined ? '--told and --told-at need --model-check' : null;
  if (error || positionals.length || stray) { write(`${error ?? stray ?? `unknown argument: ${positionals.join(' ')}`}\nusage: ${USAGE}`); return 2; }
  if (check !== undefined) {
    const next = newerModel({ current: check, registry: registry ?? loadCurrentModels(), told: { id: values.told, at: values['told-at'] }, now });
    write(next ? `${next.action} ${next.id} ${next.name}` : 'none');
    return 0;
  }
  const r = runRoutines({ dir: values.dir ?? env.TEAMWAIN_PROJECT_ROOT ?? '.', write: !values.print });
  for (const l of r.lines) write(l);
  return r.code;
}
