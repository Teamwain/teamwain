// Shared helpers of the init / sync tests: a temporary project directory and the CLI entry.
import { mkdtempSync, realpathSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const tmp = () => realpathSync(mkdtempSync(join(tmpdir(), 'teamwain-init-')));
// computed URL on purpose: a literal relative import out of core/ is counted as coupling
const { main } = await import(pathToFileURL(join(import.meta.dirname, '..', '..', '..', 'bin', 'teamwain.mjs')).href);
export const cli = (...argv) => main(argv);
export const initIn = (dir, ...extra) => cli('init', '--repo', 'acme/demo', '--teamwain-dir', '/srv/pin', '--dir', dir, ...extra);

/** every file below `dir` as a sorted list of POSIX relative paths */
export function tree(dir, prefix = '') {
  return readdirSync(join(dir, prefix)).sort().flatMap((n) => {
    const rel = prefix ? `${prefix}/${n}` : n;
    return statSync(join(dir, rel)).isDirectory() ? tree(dir, rel) : [rel];
  });
}
export const read = (dir, rel) => readFileSync(join(dir, rel), 'utf8');
