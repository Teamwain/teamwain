// T104 (#1228): `teamwain sites`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../commands/sites.mjs';

const BASE = { schemaVersion: 1 };
test('teamwain sites: the list of the project, one website, a wrong call', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sites-')), run = async (...argv) => { const out = []; const code = await main(argv, { env: {}, write: (s) => out.push(s) }); return [code, out.join('\n')]; }, put = (sites) => writeFileSync(join(dir, 'teamwain.config.json'), JSON.stringify({ ...BASE, project: { repo: 'jana/sklad', language: 'cs' }, trust: { actors: ['jana'], sites } }));
  try {
    put(undefined); assert.match((await run('--dir', dir))[1], /zatím nejsou žádné prověřené weby/); put(['normy.cz']); const [code, text] = await run('--dir', dir); assert.equal(code, 0); assert.match(text, /^Prověřené weby: 1\n\nnormy\.cz\n\n/);
    assert.equal((await run('check', 'https://docs.example.com/x', '--dir', dir))[0], 0); assert.equal((await run('check', 'pastebin.com', '--dir', dir))[0], 1); assert.equal((await run('check', '*.cz', '--dir', dir))[0], 2); assert.equal((await run('check', 'normy.cz', '--dir', join(dir, 'nothing')))[0], 0, 'a website can be checked anywhere');
    const codex = async (more) => { writeFileSync(join(dir, 'teamwain.config.json'), JSON.stringify({ ...BASE, project: { repo: 'jana/sklad', language: 'cs' }, adapters: { sessions: 'codex' }, trust: { actors: ['jana'], sites: ['normy.cz'], ...more } })); return /Codex na vašem serveru pustí/.test((await run('--dir', dir))[1]); }; assert.deepEqual([await codex({}), await codex({ codexNetwork: false }), await codex({ codexNetwork: true })], [false, false, true]);
    put(['Docs.example.com', '*.co.uk', 'nas.local']); const wrong = await run('--dir', dir); assert.equal(wrong[0], 2); for (const why of [/write it as docs\.example\.com/, /half of the internet/, /private network/]) assert.match(wrong[1], why, 'every reason is said');
    for (const bad of [['add', 'a.cz'], ['check'], ['check', 'a.cz', 'b.cz'], ['--nothing'], ['--language', 'xx'], ['--dir', join(dir, 'nothing')]]) assert.equal((await run(...bad))[0], 2, bad.join(' '));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
