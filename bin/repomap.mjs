// bin/repomap.mjs — `teamwain repomap [--dir P] [--check]` (T23d): writes `.teamwain/map.md`, a small deterministic map of the repo for the sessions.
// `--check` writes nothing: exit 1 when the committed map is missing or differs from the fresh one. Exit: 0 ok, 1 drift under --check, 2 bad usage / not a directory.
import { statSync } from 'node:fs';
import { checkMap, writeMap, MAP_PATH } from '#core/repomap/build.mjs';
import { parse, rootOf } from './commands/common.mjs';

export const USAGE = 'teamwain repomap [--dir P] [--check]';
const OPTIONS = { check: { type: 'boolean', default: false } };

export async function main(argv, { env = process.env, write = (s) => console.log(s) } = {}) {
  const { values, positionals, error } = parse(argv, OPTIONS);
  if (error || positionals.length) { write(`${error ?? `unknown argument: ${positionals.join(' ')}`}\nusage: ${USAGE}`); return 2; }
  const root = rootOf(values, env);
  try { if (!statSync(root).isDirectory()) throw new Error('not a directory'); } catch { write(`${root}: not a directory\nusage: ${USAGE}`); return 2; }
  if (values.check) {
    const r = checkMap(root);
    write(r.ok ? `${MAP_PATH}: up to date` : `${MAP_PATH}: ${r.reason === 'missing' ? 'missing' : 'out of date'} — run \`teamwain repomap\``);
    return r.ok ? 0 : 1;
  }
  const r = writeMap(root);
  write(`${r.path}: ${r.changed ? 'written' : 'unchanged'} (${r.lines} lines)`);
  return 0;
}
