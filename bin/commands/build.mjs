// bin/commands/build.mjs — `teamwain build start --ref R [--workflow NAME] [--label L]... | status --id ID` [--json] [--dir P]. Manual only (T5e): nothing in the train calls it.
// Thin: the adapter does the work (adapters.build in teamwain.config.json; `none` = off), core/build/run.mjs the report. The token is read from the environment by the adapter, never printed.
import { loadAdapters } from '#core/adapters/load.mjs';
import { runBuild } from '#core/build/run.mjs';
import { configOf, parse, redact, rootOf } from './common.mjs';

export const USAGE = 'teamwain build start --ref <branch|refs/tags/x> [--workflow NAME] [--label L]... [--json] [--dir P] | teamwain build status --id ID [--json] [--dir P]';
const OPTIONS = { ref: { type: 'string' }, workflow: { type: 'string' }, label: { type: 'string', multiple: true }, id: { type: 'string' }, json: { type: 'boolean', default: false } };

export async function main(argv, { env = process.env, deps = {}, write = (s) => console.log(s) } = {}) {
  const { values, positionals, error } = parse(argv, OPTIONS);
  const action = positionals?.[0];
  if (error || positionals.length !== 1 || !['start', 'status'].includes(action)) { write(`${error ?? 'start or status is required'}\nusage: ${USAGE}`); return 2; }
  try {
    const config = configOf(rootOf(values, env));
    const adapter = deps.adapters?.build ?? (await loadAdapters(config)).build;
    const r = await runBuild({ action, adapter, ctx: { config, env }, ref: values.ref, workflow: values.workflow, labels: values.label, id: values.id, json: values.json });
    for (const l of r.lines) write(l);
    return r.code;
  } catch (e) { write(`build: ${redact(e)}`); return 2; }
}
