// bin/commands/chat-ok.mjs — `teamwain chat-ok <PR> --hlava <sha> [--rozsah <path,…|*>] [--poznamka "<text>"] [--dry-run] [--dir P]`
// Thin wrapper over core/approval/chat-ok.mjs (the mark of Chat: the full head SHA comes from the API, never copied by hand). Needs GH_TOKEN.
// Exit: 0 written (or dry run), 1 error / refused, 2 written, but the author is not a trusted actor (the Recenzent ignores the comment).
import { loadProjectFile } from '#core/config/index.mjs';
import { run } from '#core/approval/chat-ok.mjs';
import { clientOf, configOf, parse, prNumber, redact, rootOf } from './common.mjs';

export const USAGE = 'teamwain chat-ok <PR> --hlava <sha, 7–40 hex> [--rozsah <path,…|*>] [--poznamka "<text>"] [--dry-run] [--dir P]';
const OPTIONS = { hlava: { type: 'string' }, rozsah: { type: 'string' }, poznamka: { type: 'string', default: '' }, 'dry-run': { type: 'boolean', default: false } };

/** Ignore lists (practice PRs) live in the pr-repair data; no file = no ignores. */
function ignoreOf(root) {
  try { return loadProjectFile('prRepair', root).ignore ?? {}; } catch { return {}; }
}

export async function main(argv, { env = process.env, deps = {}, write = (s) => console.log(s) } = {}) {
  const { values, positionals, error } = parse(argv, OPTIONS);
  const n = prNumber(positionals?.[0]);
  if (error || n === null || positionals.length !== 1 || !values.hlava) { write(`${error ?? 'a PR number and --hlava are required'}\nusage: ${USAGE}`); return 1; }
  try {
    const root = rootOf(values, env);
    const config = configOf(root);
    const repo = config.project.repo;
    return await run(clientOf(deps, env, repo), { n, head: values.hlava.trim(), scope: values.rozsah ?? null, note: values.poznamka, dryRun: values['dry-run'] },
      { repo, ignore: ignoreOf(root), actors: config.trust?.actors ?? [], trust: config.trust, write });
  } catch (e) { write(`❌ ${redact(e)}`); return 1; }
}
