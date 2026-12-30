// bin/commands/approval.mjs — `teamwain approval require <step> [<target>] [--dir P]`
// Thin wrapper over requireApproval (core/approval/require.mjs): the level of the step comes from the project's approval tiers, the decision from the approve adapter.
// A live script calls it BEFORE its first change; only exit 0 lets the step continue. Exit: 0 approved, 1 denied (nothing is done), 3 level C (owner only), other codes = the adapter's.
// Only positional arguments: anything extra (a flag like `--force`) is an error, never a way around the approval.
import { loadAdapters } from '#core/adapters/load.mjs';
import { requireApproval } from '#core/approval/require.mjs';
import { configOf, parse, redact, rootOf } from './common.mjs';

export const USAGE = 'teamwain approval require <step> [<target>] [--dir P]';

export async function main(argv, { env = process.env, deps = {}, write = (s) => console.log(s) } = {}) {
  const { values, positionals, error } = parse(argv, {});
  const [sub, step, target, ...extra] = positionals ?? [];
  if (error || sub !== 'require' || !step || extra.length) { write(`${error ?? 'usage'}\nusage: ${USAGE}`); return 1; }
  try {
    const root = rootOf(values, env);
    const adapters = deps.adapters ?? await loadAdapters(configOf(root));
    const r = await (deps.requireApproval ?? requireApproval)(step, target ?? '', { adapters, root, usedBy: 'cli' });
    write(r.message);
    return r.ok ? 0 : (r.code || 1);
  } catch (e) { write(`denied: ${redact(e)} - nothing done`); return 1; }
}
