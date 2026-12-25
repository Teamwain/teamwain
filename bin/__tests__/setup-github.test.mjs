// T6b (#182): `teamwain setup` through the command module, offline (fake `gh` / `git`, no terminal). Imports of the helpers go through the `#core` alias.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main as setupMain } from '../commands/setup.mjs';
import { ANSWERS, DATE, SECRET, fakeGithub, noDoctor, project } from '#core/setup/__tests__/fake-gh.mjs';

test('--plan: lists every step and makes NO call (not even a read) and writes no file', async () => {
  const f = fakeGithub();
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'teamwain-plan-')));
  const out = [];
  const code = await setupMain(['--plan', '--answers', JSON.stringify({ ...ANSWERS, projectLanguage: 'cs' }), '--dir', dir], { env: {}, deps: { exec: f.exec }, write: (l) => out.push(l) });
  assert.equal(code, 0);
  assert.equal(f.calls.length, 0, 'no gh / git call');
  assert.ok(!existsSync(join(dir, 'teamwain.config.json')));
  const text = out.join('\n');
  for (const id of ['štítky Teamwain', 'environmenty', 'ochrana výchozí větve', 'tajemství', 'soubory:', 'doctor --online', 'zkušební issue']) assert.ok(text.includes(id), id);
  assert.ok(!text.includes(SECRET));
});

test('--secrets-stdin: lines NAME=value become the values, passed via stdin to gh only; it needs --yes and --answers', async () => {
  const dir = project();
  const f = fakeGithub();
  const out = [];
  const stdinText = `TEAMWAIN_DISPATCH_ENV=${SECRET}\nDEPLOY_TOKEN=${SECRET}2\n`;
  const code = await setupMain(['--answers', JSON.stringify(ANSWERS), '--dir', dir, '--skip-repo-check', '--yes', '--secrets-stdin'], { env: {}, deps: { exec: f.exec, stdinText, doctor: noDoctor, date: DATE }, write: (l) => out.push(l) });
  assert.equal(code, 0, out.join('\n'));
  const sets = f.calls.filter((c) => c.args[0] === 'secret');
  assert.deepEqual(sets.map((c) => c.args[2]).sort(), ['DEPLOY_TOKEN', 'TEAMWAIN_DISPATCH_ENV']);
  assert.ok(sets.every((c) => c.input.startsWith(SECRET)) && sets.every((c) => !JSON.stringify(c.args).includes(SECRET)));
  assert.ok(!out.join('\n').includes(SECRET));
  const bad = [];
  assert.equal(await setupMain(['--answers', '{}', '--secrets-stdin'], { env: {}, deps: { exec: f.exec }, write: (l) => bad.push(l) }), 2);
  assert.equal(await setupMain(['--secrets-stdin'], { env: {}, deps: { exec: f.exec }, write: (l) => bad.push(l) }), 2);
});

test('--no-github: only the files are written (as in T6a), no gh call at all', async () => {
  const dir = project();
  const f = fakeGithub();
  const out = [];
  const code = await setupMain(['--answers', JSON.stringify(ANSWERS), '--dir', dir, '--skip-repo-check', '--no-github'], { env: {}, deps: { exec: f.exec, doctor: noDoctor }, write: (l) => out.push(l) });
  assert.equal(code, 0, out.join('\n'));
  assert.equal(f.calls.length, 0);
  assert.ok(existsSync(join(dir, 'teamwain.config.json')));
});
