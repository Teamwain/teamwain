// Test helper (T88l, #893): a temp project with a list of approved AI add-ons. All add-ons are harmless files made by the test.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanGitEnv } from '#core/findings/lib/clean-git-env.mjs';
import { main } from '../ai-addon-guard.mjs';
import { put } from './gate-helper.mjs';

export const LIST = 'deploy/approved-ai-addons.json';
export const COMMIT = 'a'.repeat(40);
export const git = (dir, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', ...a], { cwd: dir, env: cleanGitEnv(), stdio: 'ignore' });

export function project(addons = [], files = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'teamwain-addon-'));
  put(dir, 'teamwain.config.json', { schemaVersion: 1, project: { repo: 'acme/demo' }, files: { approvedAiAddons: LIST } });
  put(dir, LIST, { schemaVersion: 1, addons });
  for (const [path, text] of Object.entries(files)) put(dir, path, text);
  git(dir, 'init', '-q');
  return dir;
}
export function run(dir, args = [], env = {}, { add = true } = {}) {
  if (add) git(dir, 'add', '-A', '-f');
  const said = []; const printed = [];
  const code = main([`--root=${dir}`, ...args], { out: (m) => { said.push(m); printed.push(m); }, err: (m) => said.push(m), env });
  return { code, said: said.join('\n'), printed };
}
export const skill = (at) => ({ [`${at}/SKILL.md`]: '# Practice\nRun scripts/hello.sh\n', [`${at}/scripts/hello.sh`]: 'echo hello\n' });
export const lineFor = (dir, at) => JSON.parse(run(dir, ['--print', at, '--source=https://example.test/a', `--version=${COMMIT}`]).printed[0]);
/** A project with one approved add-on; the check is green. */
export function approvedProject(at = '.claude/skills/hello') {
  const dir = project([], skill(at));
  put(dir, LIST, { schemaVersion: 1, addons: [lineFor(dir, at)] });
  const r = run(dir);
  assert.equal(r.code, 0, r.said);
  return dir;
}
export const stops = (dir, what) => { const r = run(dir); assert.equal(r.code, 1, r.said); assert.match(r.said, what); return r; };
