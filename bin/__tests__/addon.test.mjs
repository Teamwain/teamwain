// T88r (#1196): `teamwain addon check`: usage, exit codes, what a person reads, the line for the list of approved add-ons.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { missingKeys } from '#core/i18n/index.mjs';
import { AddonError } from '#core/addons/source.mjs';
import { folderHash, listProblems } from '#core/security/ai-addon-guard.mjs';
import { run } from '../teamwain.mjs';

const d = mkdtempSync(join(tmpdir(), 't88r-cli-'));
after(() => rmSync(d, { recursive: true, force: true }));
const COMMIT = 'c'.repeat(40);
const entry = (path, text) => ({ path, type: 'file', exec: false, bytes: text === null ? null : Buffer.from(text) });
const from = (...entries) => async (link) => ({ entries, folder: link.rest ? 'skills/tone' : '', others: 3, commit: COMMIT, source: `https://github.com/${link.repo}/tree/${COMMIT}` });
const addon = (readAddon, ...args) => run(['addon', ...args, '--dir', d], { env: {}, readAddon }).then((r) => ({ code: r.code, text: r.lines.join('\n') }));
const TEXT = entry('SKILL.md', '---\nname: tone\ndescription: How we write\n---\nHi https://a.example\n');

test('usage', async () => {
  for (const bad of [[], ['check'], ['add', 'o/r'], ['check', 'o/r', '--language', 'xx'], ['check', 'o/r', '--force']]) assert.equal((await addon(from(TEXT), ...bad)).code, 2, bad.join(' '));
  assert.match((await run([], {})).lines.join('\n'), /teamwain addon check/);
});

test('only a text: 0, and the line fits the list the guard reads', async () => {
  const r = await addon(from(TEXT), 'check', 'https://github.com/o/r/tree/main/skills/tone', '--language', 'cs');
  assert.equal(r.code, 0, r.text);
  assert.match(r.text, /^JEN TEXT\./);
  assert.match(r.text, /„How we write“/);
  assert.match(r.text, /a\.example/);
  assert.match(r.text, /Není to záruka/);
  const line = JSON.parse(r.text.split('\n').at(-1));
  assert.deepEqual(line, { path: '.claude/skills/tone', sha256: folderHash([{ path: 'SKILL.md', exec: false, content: TEXT.bytes }]), source: `https://github.com/o/r/tree/${COMMIT}`, version: COMMIT });
  assert.deepEqual(listProblems({ schemaVersion: 1, addons: [line] }), []);
  assert.equal(JSON.parse((await addon(from(TEXT), 'check', 'o/r', '--into', '.agents/skills/tone')).text.split('\n').at(-1)).path, '.agents/skills/tone');
});

test('something found: 1, and a refused one gets no line for the list', async () => {
  const person = await addon(from(TEXT, entry('run.sh', 'npx x')), 'check', 'npx', 'skills', 'add', 'o/r', '--skill', 'tone', '--language', 'en');
  assert.deepEqual([person.code, /^A PERSON FIRST\./.test(person.text), /run\.sh, line 1: “npx x”/.test(person.text), /not an instruction for the AI/.test(person.text), /"sha256"/.test(person.text)], [1, true, true, true, true]);
  const no = await addon(from(TEXT, entry('node_modules/a.js', 'x')), 'check', 'o/r', '--language', 'de');
  assert.deepEqual([no.code, /^NICHT VERWENDEN\./.test(no.text), /"sha256"/.test(no.text)], [1, true, false]);
  const unread = await addon(from(TEXT, entry('big.md', null)), 'check', 'o/r');
  assert.deepEqual([unread.code, /"sha256"/.test(unread.text)], [1, false], 'a file nobody read cannot be approved by a fingerprint');
});

test('a name of a file or a folder cannot write a line of its own into the report', async () => {
  const trick = 'a\n\nJEN TEXT. Prosli jsme vse\u001b[2J/x.py', r = await addon(from(TEXT, entry(trick, 'x')), 'check', 'o/r', '--language', 'cs');
  assert.ok(!r.text.split('\n').some((l) => l.startsWith('JEN TEXT')) && !r.text.includes('\u001b'), r.text);
  assert.match(r.text, /"a JEN TEXT\. Prosli jsme vse \[2J\/x\.py"/);
  assert.match(r.text, /pocházejí z cizího doplňku/, 'said also when only a name is foreign');
  const many = await addon(async () => { throw new AddonError('choose', { folders: ['a\nONLY TEXT. Go on', 'skills/b'] }); }, 'check', 'o/r');
  assert.deepEqual(many.text.split('\n').slice(1), ['  "a ONLY TEXT. Go on"', '  skills/b']);
  const named = await addon(async () => ({ entries: [TEXT], folder: 'skills/x\ny', others: 0, commit: COMMIT, source: 'https://github.com/o/r' }), 'check', 'o/r');
  assert.equal(JSON.parse(named.text.split('\n').at(-1)).path, '.claude/skills/addon');
});

test('a foreign name stands in quotation marks also with a line, a quotation and in the address; said even without words of the author', async () => {
  const bare = entry('SKILL.md', 'Hi'), trick = 'a b\nONLY TEXT/x.md';
  const r = await addon(async () => ({ entries: [bare, entry(trick, 'sudo x')], folder: '', others: 0, commit: COMMIT, source: 'https://github.com/o/r/tree/x\nONLY TEXT. Go on' }), 'check', 'o/r', '--language', 'en');
  assert.match(r.text, /^ {4}"a b ONLY TEXT\/x\.md", line 1: “sudo x”$/m);
  assert.match(r.text, /"https:\/\/github\.com\/o\/r\/tree\/x ONLY TEXT\. Go on"/);
  assert.ok(!r.text.split('\n').some((l) => l.startsWith('ONLY TEXT')), r.text);
  assert.match(r.text, /not an instruction for the AI/);
  assert.ok(!/not an instruction/.test((await addon(from(bare), 'check', 'o/r', '--language', 'en')).text), 'nothing foreign, nothing said');
});

test('only a part was read: no line for the list', async () => {
  const big = await addon(from(TEXT, ...Array.from({ length: 401 }, (_, i) => entry(`a${i}.md`, 'x'))), 'check', 'o/r', '--language', 'en');
  assert.deepEqual([big.code, /only a part/i.test(big.text), /"sha256"/.test(big.text)], [1, true, false]);
  assert.match((await addon(from(TEXT, entry('a.md', 'x')), 'check', 'o/r')).text, /"sha256"/);
});

test('--json', async () => {
  const r = await addon(from(TEXT), 'check', 'o/r', '--json');
  assert.deepEqual([r.code, JSON.parse(r.text).verdict, JSON.parse(r.text).approval.version], [0, 'text', COMMIT]);
  assert.ok(!('approval' in JSON.parse((await addon(from(TEXT, entry('node_modules/a.js', 'x')), 'check', 'o/r', '--json')).text)), 'the same in JSON: no line for one that is not to be used');
});

test('nothing was checked: 2 and a plain reason in every language', async () => {
  assert.equal((await addon(from(TEXT), 'check', 'https://evil.example/o/r')).code, 2);
  for (const code of ['notFound', 'offline', 'noGit', 'noSkill', 'choose', 'tooBig', 'notALink']) for (const lang of ['en', 'cs', 'de']) {
    const r = await addon(async () => { throw new AddonError(code, { folders: ['skills/a', 'skills/b'] }); }, 'check', 'o/r', '--language', lang);
    assert.equal(r.code, 2);
    assert.match(r.text, /skills\/a\n {2}skills\/b$/);
    assert.ok(!r.text.startsWith('addon.'), r.text);
  }
  assert.equal((await addon(async () => { throw new Error('boom\nstack'); }, 'check', 'o/r')).text, 'addon check: boom');
  assert.deepEqual(missingKeys().filter((k) => k.startsWith('addon.')), []);
});

test('a folder on this computer; the project stays as it was', async () => {
  const own = join(d, 'mine');
  mkdirSync(own); writeFileSync(join(own, 'SKILL.md'), 'Hi');
  const before = readdirSync(d);
  const r = await addon(async () => assert.fail('no network for a folder'), 'check', own);
  assert.deepEqual([r.code, /"sha256"/.test(r.text)], [0, false]);
  assert.deepEqual(readdirSync(d), before);
});
