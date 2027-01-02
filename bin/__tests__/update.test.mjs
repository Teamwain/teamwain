// `teamwain update`: from a clean project to a complete update, or a plain "a person decides" / "nothing was changed". Real projects in a temporary folder, real git, no network.
import { afterEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultRef, runInit } from '#core/init/init.mjs';
import { OLD as OLD_NAME } from '#core/rename/map.mjs';
import { pinsOf } from '#core/update/version.mjs';
import { main } from '../commands/update.mjs';

const made = [], OLD = 'v0.9.0', NOW = defaultRef(), HOUR = '.claude/routines/hodinova.md';
afterEach(() => { for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true }); });
const git = (dir, ...a) => { const r = spawnSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.test', ...a], { encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout; };
const save = (dir) => { git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'x'); };
function project(ref = OLD) {
  const dir = mkdtempSync(join(tmpdir(), 'tw-up-')); made.push(dir);
  const r = runInit({ dir, repo: 'jana/proj', language: 'en', timezone: 'Europe/Prague', owner: 'jana', deploy: 'none', sessions: 'claude-routines', chat: false, ref });
  assert.equal(r.code, 0, r.lines.join('\n'));
  writeFileSync(join(dir, 'app.txt'), 'mine\n'); git(dir, 'init', '-q'); git(dir, 'config', 'gc.auto', '0'); git(dir, 'config', 'maintenance.auto', 'false'); save(dir); // no cleaning in the background while the folder is being deleted
  return dir;
}
const run = async (dir, o = {}) => { const lines = []; const code = await main(['--dir', dir], { env: {}, write: (l) => lines.push(l), ...o }); return { code, last: lines.at(-1), text: lines.join('\n') }; };
const pins = (dir) => [...new Set(readdirSync(join(dir, '.github/workflows')).flatMap((f) => pinsOf(readFileSync(join(dir, '.github/workflows', f), 'utf8'))))];

describe('teamwain update', () => {
  test('an older project is moved whole; the list is exactly what git sees; the second run has nothing to do', async () => {
    const dir = project(), r = await run(dir);
    assert.equal(r.code, 0, r.text); assert.match(r.last, /^READY: /); assert.deepEqual(pins(dir), [NOW]);
    const seen = git(dir, 'status', '--porcelain', '-uall').split('\n').filter(Boolean).map((l) => l.slice(3)).sort();
    assert.deepEqual(r.text.split('\n').filter((l) => l.startsWith('  ')).map((l) => l.trim()), seen);
    assert.ok(seen.length && !seen.includes('app.txt'));
    save(dir); const again = await run(dir);
    assert.equal(again.code, 0); assert.match(again.last, /already/); assert.equal(git(dir, 'status', '--porcelain'), '');
  });
  test('a file the person has edited stays theirs and a person decides', async () => {
    const dir = project(); appendFileSync(join(dir, HOUR), 'my own rule\n'); save(dir);
    const was = readFileSync(join(dir, HOUR), 'utf8'), r = await run(dir);
    // the same template in both versions = no conflict to speak of; the edit is never lost either way
    assert.equal(readFileSync(join(dir, HOUR), 'utf8'), was);
    assert.equal(r.code, 1, r.text); assert.match(r.last, /^DO NOT MERGE/);
  });
  test('the app of the person is never renamed or touched, whatever its files are called', async () => {
    const dir = project(), mine = { [`src/${OLD_NAME}.js`]: `export const ${OLD_NAME} = 1;\n`, 'package.json': `{"name":"${OLD_NAME}-na-hracky","dependencies":{"${OLD_NAME}-lib":"1.0.0"}}\n`, '.github/workflows/mine.yml': `on: push\njobs:\n  a:\n    runs-on: ubuntu-latest\n    environment: ${OLD_NAME}-prod\n    steps:\n      - run: echo \${{ secrets.${OLD_NAME.toUpperCase()}_KEY }}\n` };
    mkdirSync(join(dir, 'src')); for (const [f, text] of Object.entries(mine)) writeFileSync(join(dir, f), text);
    save(dir); const r = await run(dir); assert.equal(r.code, 0, r.text);
    for (const [f, text] of Object.entries(mine)) assert.equal(readFileSync(join(dir, f), 'utf8'), text, f);
  });
  test('files git ignores would be lost: a person decides', async () => {
    const dir = project(), ignore = join(dir, '.gitignore'); appendFileSync(ignore, '\n.claude/\n'); git(dir, 'rm', '-rq', '--cached', '.claude'); save(dir);
    const r = await run(dir); assert.equal(r.code, 1, r.text); assert.match(r.text, /Git leaves these files.*\.claude\//); assert.match(r.last, /^DO NOT MERGE/);
  });
  test('a big version step is for a person', async () => {
    const r = await run(project(), { ref: 'v7.0.0' });
    assert.equal(r.code, 1, r.text); assert.match(r.text, /big version step/); assert.match(r.last, /^DO NOT MERGE/);
  });
  test('unsaved work, a newer project, an exact commit, no git: nothing is written', async () => {
    const dirty = project(); writeFileSync(join(dirty, 'app.txt'), 'half done\n');
    const newer = project('v0.99.0'), sha = project(), one = join(sha, '.github/workflows', readdirSync(join(sha, '.github/workflows')).find((f) => readFileSync(join(sha, '.github/workflows', f), 'utf8').includes(`@${OLD}`)));
    writeFileSync(one, readFileSync(one, 'utf8').replaceAll(`@${OLD}`, `@${'a'.repeat(40)}`)); save(sha);
    const bare = project(); rmSync(join(bare, '.git'), { recursive: true });
    for (const [dir, said] of [[dirty, /unsaved/], [newer, /older/], [sha, /exact commit/], [bare, /not a project kept in git/]]) {
      const before = dir === bare ? null : git(dir, 'status', '--porcelain'), r = await run(dir);
      assert.equal(r.code, 2, r.text); assert.match(r.last, said); assert.doesNotMatch(r.text, /READY/);
      if (before !== null) assert.equal(git(dir, 'status', '--porcelain'), before);
    }
  });
  test('a wrong option is said', async () => {
    const lines = [];
    assert.equal(await main(['--force'], { env: {}, write: (l) => lines.push(l) }), 2); assert.match(lines.join('\n'), /usage: teamwain update/);
  });
});
