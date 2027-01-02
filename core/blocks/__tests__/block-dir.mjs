// T96i (#992): where a block test takes the files of its block from, and the check that the test really uses them (every-file-tested.test.mjs).
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ROOTS = [join(import.meta.dirname, '..', '..', '..', 'templates', 'blocks'), join(import.meta.dirname, 'fixtures', 'templates', 'blocks')];
/** `<id>/files/<name>`: this run gets the block with that file empty. Set only by `usesFile`. */
const EMPTY_ENV = 'TEAMWAIN_BLOCKS_EMPTY_FILE';

/** The folder `files/` of the block. Every `block-<id>.test.mjs` of a block with files takes them from here. */
export function blockFilesDir(id, env = process.env) {
  const source = ROOTS.map((r) => join(r, id)).find((d) => existsSync(d));
  if (!source) throw new Error(`no block "${id}"`);
  const empty = env[EMPTY_ENV];
  if (!empty?.startsWith(`${id}/`)) return join(source, 'files');
  const copy = mkdtempSync(join(tmpdir(), 't96i-empty-'));
  process.on('exit', () => rmSync(copy, { recursive: true, force: true }));
  cpSync(source, join(copy, id), { recursive: true });
  writeFileSync(join(copy, empty), '');
  return join(copy, id, 'files');
}

/**
 * Does the test of the block load or run this file? It runs with the file empty: a test that still passes does not use it (its name in a comment is not enough).
 * @returns {'used'|'unused'|'skipped'} `skipped` = the test could not run here (no Python), so nothing is known
 */
export function usesFile(id, path, { testDir = import.meta.dirname, env = process.env } = {}) {
  const file = join(testDir, `block-${id}.test.mjs`);
  if (!existsSync(file)) return 'unused';
  const { NODE_TEST_CONTEXT: _, ...rest } = env; // a nested run reports as if it was started by a person
  const r = spawnSync(process.execPath, ['--test', '--test-reporter=tap', file], { encoding: 'utf8', env: { ...rest, [EMPTY_ENV]: `${id}/${path}` } });
  if (r.error) throw r.error;
  if (r.status !== 0) return 'used';
  return /^# skipped [1-9]/m.test(r.stdout) ? 'skipped' : 'unused';
}
