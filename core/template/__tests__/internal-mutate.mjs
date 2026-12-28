// Switches one safeguard off in a copy of the template and expects the named scenario to fail (T84b #811, T103 #1203). The template itself is never touched.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { STARTERS, createWorld } from './internal-helpers.mjs';

/** @param {[string, string|string[], string, string, string][]} mutations [safeguard, file or files, text, what comes in its place, scenario] */
export function switchedOff(mutations, scenarios) {
  const dirs = [];
  after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
  const copyOfTemplate = () => {
    const root = mkdtempSync(join(tmpdir(), 't84b-')), dir = join(root, 'templates', 'starter-app'); // as deep as in the repository: the office reads workbooks with the code in core/
    dirs.push(root);
    for (const d of ['web-internal', 'web-internal-people']) cpSync(join(STARTERS, d), join(dir, d), { recursive: true });
    symlinkSync(join(STARTERS, '..', '..', 'core'), join(root, 'core'));
    return dir;
  };

  test('baseline: an untouched copy passes every scenario a mutation relies on', async () => {
    const dir = copyOfTemplate();
    for (const name of new Set(mutations.map((m) => m[4]))) await scenarios[name](await (await createWorld(dir)).seed());
  });

  for (const [safeguard, files, from, to, scenario] of mutations) {
    test(`switched off: ${safeguard} -> "${scenario}" fails`, async () => {
      const dir = copyOfTemplate();
      for (const file of [files].flat()) {
        const source = readFileSync(join(dir, file), 'utf8');
        assert.equal(source.split(from).length, 2, `${file}: the text to break is there exactly once`);
        writeFileSync(join(dir, file), source.replace(from, () => to));
      }
      const world = await (await createWorld(dir)).seed();
      await assert.rejects(async () => scenarios[scenario](world), (e) => e.code === 'ERR_ASSERTION', 'the scenario must notice');
    });
  }
}
