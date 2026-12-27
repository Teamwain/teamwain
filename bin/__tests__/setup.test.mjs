// T6a: `teamwain setup` through the real entry point `run()` (offline: --skip-repo-check, no terminal).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { run } from '../teamwain.mjs';

const tmp = () => realpathSync(mkdtempSync(join(tmpdir(), 'teamwain-setup-bin-')));
const cfg = (dir) => JSON.parse(readFileSync(join(dir, 'teamwain.config.json'), 'utf8'));

test('CLI: setup --plan and --answers (inline JSON / file), bad input = 2', async () => {
  const dir = tmp();
  assert.equal((await run(['setup', '--plan', '--dir', dir])).code, 0); // --plan needs no answers
  assert.deepEqual(readdirSync(dir), []);
  const bad = await run(['setup', '--answers', '{"repo":"nope"}', '--dir', dir, '--skip-repo-check']);
  assert.equal(bad.code, 2);
  assert.ok(bad.lines.join('\n').includes('owner/name'));
  const unknown = await run(['setup', '--answers', '{"repo":"a/b","bogus":1}', '--dir', dir, '--skip-repo-check']);
  assert.equal(unknown.code, 2);
  const good = await run(['setup', '--answers', '{"repo":"a/b"}', '--dir', dir, '--skip-repo-check', '--no-github'], { env: {} }); // T6b: GitHub steps are on by default; --no-github = files only
  assert.equal(good.code, 0, good.lines.join('\n'));
  assert.equal(cfg(dir).project.repo, 'a/b');
});

test('CLI: setup without a terminal and without --answers is refused (exit 2), nothing written', async () => {
  const dir = tmp();
  const r = await run(['setup', '--dir', dir], { io: undefined });
  if (!process.stdin.isTTY) { assert.equal(r.code, 2); assert.deepEqual(readdirSync(dir), []); }
});

test('CLI: setup is in the usage text', async () => {
  const r = await run(['nonsense']);
  assert.ok(r.lines.join('\n').includes('teamwain setup'));
});
