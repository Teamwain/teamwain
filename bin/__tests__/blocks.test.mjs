// T99d (#1040): `teamwain blocks`: usage, exit codes, showing only, doing it.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { run } from '../teamwain.mjs';

const d = mkdtempSync(join(tmpdir(), 't99d-cli-'));
after(() => rmSync(d, { recursive: true, force: true }));
const SOURCE = join(import.meta.dirname, '../../core/blocks/__tests__/fixtures/templates');
const gh = { call: async () => ({ private: true }) };
const blocks = (...args) => run(['blocks', ...args, '--dir', d], { env: {}, gh });

test('the command', async () => {
  assert.equal((await run(['init', '--repo', 'acme/demo', '--dir', d, '--teamwain-dir', '/srv/pin'])).code, 0);
  for (const bad of [[], ['list'], ['add'], ['add', 'a', 'b'], ['remove'], ['remove', 'x', '--only', 'y'], ['add', SOURCE, '--language', 'xx'], ['add', SOURCE, '--force']]) assert.equal((await blocks(...bad)).code, 2, bad.join(' '));
  const file = join(d, '.teamwain/blocks/plate-weight/BLOCK.md');
  const shown = await blocks('add', SOURCE, '--only', 'plate-weight', '--language', 'cs');
  assert.deepEqual([shown.code, existsSync(file)], [0, false]);
  assert.match(shown.lines.join('\n'), /Zatím se nic nezměnilo/);
  assert.deepEqual([(await blocks('add', SOURCE, '--yes')).code, existsSync(file)], [0, true]);
  assert.equal((await run(['blocks', 'add', SOURCE, '--dir', d], { env: {}, gh: { call: async () => ({ private: false }) } })).code, 2);
  assert.deepEqual([(await blocks('remove', 'plate-weight', '--yes')).code, existsSync(file)], [0, false]);
  assert.equal((await run(['blocks', 'add', SOURCE, '--dir', join(d, 'nowhere')], { env: {}, gh })).code, 1);
});
