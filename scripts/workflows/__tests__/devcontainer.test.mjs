// Test for .devcontainer (T6d, issue #183): valid JSON, calls the existing `setup` command, no secrets / remoteEnv values, pinned features.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseTarget } from '../../setup/codespace-start.mjs';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const raw = readFileSync(`${ROOT}.devcontainer/devcontainer.json`, 'utf8');
const dc = JSON.parse(raw);

test('devcontainer.json is valid JSON with Node 22, install and attach commands', () => {
  assert.match(dc.image, /javascript-node:22/);
  assert.equal(dc.postCreateCommand, 'npm ci --ignore-scripts');
  assert.ok(existsSync(`${ROOT}package-lock.json`));
});

test('postAttachCommand starts a script that runs the existing `setup` command', () => {
  const m = /^node (scripts\/setup\/[\w-]+\.mjs)$/.exec(dc.postAttachCommand);
  assert.ok(m, dc.postAttachCommand);
  assert.ok(existsSync(ROOT + m[1]));
  assert.match(readFileSync(ROOT + m[1], 'utf8'), /'bin\/teamwain\.mjs', 'setup'/);
  assert.match(readFileSync(`${ROOT}bin/teamwain.mjs`, 'utf8'), /setup/);
  assert.ok(existsSync(`${ROOT}bin/commands/setup.mjs`));
});

test('no secrets and no remoteEnv / containerEnv values', () => {
  assert.equal(dc.remoteEnv, undefined);
  assert.equal(dc.containerEnv, undefined);
  assert.doesNotMatch(raw, /(ghp_|github_pat_|sk-ant-|AKIA|BEGIN [A-Z ]*PRIVATE KEY|token|secret|password)/i);
});

test('every feature is pinned by sha256 digest or an exact x.y.z version', () => {
  const refs = Object.keys(dc.features ?? {});
  assert.ok(refs.length > 0);
  for (const r of refs) assert.match(r, /(@sha256:[0-9a-f]{64}|:\d+\.\d+\.\d+)$/, r);
  assert.ok(refs.some((r) => r.includes('/github-cli')));
});

test('parseTarget accepts owner/name and github.com URLs, rejects the rest', () => {
  assert.deepEqual(parseTarget('a/b'), { repo: 'a/b', name: 'b' });
  assert.deepEqual(parseTarget(' https://github.com/a/b.git '), { repo: 'a/b', name: 'b' });
  for (const bad of ['', 'a', 'a/b/c', '../x', 'a/b c', undefined]) assert.equal(parseTarget(bad), null, String(bad));
});
