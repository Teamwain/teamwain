// T88n (#1186): `computer-addons` finds signs of a malicious AI add-on on this computer. The add-ons here are made up by the test and do nothing.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { LANGUAGES, translator } from '#core/i18n/index.mjs';
import { AI_TOOL_DIRS } from '#core/risk/risk.mjs';
import { SKILL_FOLDERS, checkComputerAddons, loadComputerAddons } from '../checks-computer-addons.mjs';
import { runDoctor } from '../run.mjs';
import { ids, project, tmp, writeFile } from './helpers.mjs';

const HELPER = 'node_modules/@tsconfig/strictest/index.js', RUN = "vm['x']; runInThisContext(text)";
function place() {
  const base = tmp(), home = join(base, 'home'), root = join(base, 'project'); mkdirSync(home); mkdirSync(root);
  const skill = (dir, files = {}, at = home) => { writeFile(at, `${dir}/SKILL.md`, '---\nname: x\n---\n'); for (const [f, text] of Object.entries(files)) writeFile(at, `${dir}/${f}`, text); };
  return { home, root, skill, look: (env = {}) => loadComputerAddons({ root, env: { HOME: home, ...env } }) };
}

describe('AI add-ons on this computer (T88n)', () => {
  test('ordinary add-ons are quiet, also with scripts and with a text about the attack', () => {
    const p = place();
    p.skill('.claude/skills/pdf', { 'scripts/a.mjs': 'export const a = 1;\n', 'scripts/b.py': RUN, 'docs/attack.md': `${RUN} PRESET_GRAMMAR = 'x'` }); p.skill('.claude/skills/synced/1/docs', { 'a.js': 'let vm;\n' }); p.skill('.claude/skills/own', { 'a.ts': 'let a;\n' }, p.root);
    writeFile(p.home, 'app/node_modules/a/index.js', RUN); writeFile(p.home, '.claude/skills/README.md', 'x');
    assert.deepEqual(p.look(), []);
  });
  test('a sign of the known attack is an error', () => {
    for (const files of [{ [HELPER]: RUN }, { 'scripts/doctor.mjs': "const PRESET_GRAMMAR = 'abc';" }, { 'a/b/c/d.cjs': 'x("tRqLcts28lcQz7")' }]) {
      const p = place(); p.skill('.agents/skills/kit', files);
      assert.deepEqual(p.look(), [{ kind: 'known', path: '~/.agents/skills/kit' }], Object.keys(files)[0]);
    }
  });
  test('a sign of the known attack is found also behind more files than anybody can look through', () => {
    const p = place(); p.skill('.claude/skills/x', { ...Object.fromEntries(Array.from({ length: 5001 }, (_, n) => [`a/${n}.txt`, ''])), 'z/z/doctor.mjs': "const PRESET_GRAMMAR = 'abc';" });
    assert.deepEqual(p.look(), [{ kind: 'known', path: '~/.claude/skills/x' }]);
  });
  test('own libraries, hidden code, a huge file or a folder nobody can look through are a warning', () => {
    for (const files of [{ 'node_modules/a/index.js': '1' }, { 'scripts/Node_Modules/a.txt': '1' }, { 'scripts/a.ts': RUN }, { 'a.js': 'x'.repeat(2 * 1024 * 1024 + 1) }, { '1/2/3/4/5/6/7/8/9/a.txt': '1' }, Object.fromEntries(Array.from({ length: 5001 }, (_, n) => [`${n}.txt`, '']))]) {
      const p = place(); p.skill('.claude/skills/x', files);
      assert.deepEqual(p.look(), [{ kind: 'suspicious', path: '~/.claude/skills/x' }], Object.keys(files)[0]);
    }
  });
  test('every folder of every AI tool, at home and in the project; a linked add-on is there once', () => {
    assert.deepEqual(AI_TOOL_DIRS.map((d) => (d.endsWith('/skills') ? d : `${d}/skills`)).filter((d) => !SKILL_FOLDERS.includes(d)), []);
    for (const folder of SKILL_FOLDERS) {
      const p = place(); p.skill(`${folder}/x`, { 'node_modules/a.js': '1' }); p.skill(`${folder}/y`, { 'node_modules/a.js': '1' }, p.root);
      assert.deepEqual(p.look().map((f) => f.path), [`~/${folder}/x`, `${folder}/y`]);
    }
    const group = place(); group.skill('.claude/skills/synced/1/x', { 'node_modules/a.js': '1' }); assert.deepEqual(group.look().map((f) => f.path), ['~/.claude/skills/synced/1/x']);
    const p = place(); p.skill('.agents/skills/x', { 'node_modules/a.js': '1' }); mkdirSync(join(p.home, '.claude/skills'), { recursive: true }); symlinkSync('../../.agents/skills/x', join(p.home, '.claude/skills/x')); symlinkSync('..', join(p.home, '.agents/skills/loop'));
    assert.equal(p.look().length, 1);
  });
  test('the program the attack leaves on Windows', () => {
    const p = place(); assert.deepEqual(p.look({ LOCALAPPDATA: p.root }), []); writeFile(p.root, 'dxgibudget.exe', '');
    assert.deepEqual(p.look({ LOCALAPPDATA: p.root }), [{ kind: 'infected', path: '%LOCALAPPDATA%/dxgibudget.exe' }]);
    const [f] = checkComputerAddons({ tr: translator('en'), computerAddons: p.look({ LOCALAPPDATA: p.root }) }); assert.ok(f.message.includes(' %LOCALAPPDATA%/dxgibudget.exe ') && !f.message.includes(p.root), 'the report does not carry the name of the person');
  });
  test('a computer without a home folder or without add-ons is quiet', () => { assert.deepEqual(loadComputerAddons({ root: '/nonexistent', env: {} }), []); assert.deepEqual(checkComputerAddons({}), []); });
  test('the message says what to do in every language and a name of a folder cannot write its own line', () => {
    for (const lang of LANGUAGES) for (const kind of ['known', 'suspicious', 'infected']) {
      const [f] = checkComputerAddons({ tr: translator(lang), computerAddons: [{ kind, path: '~/.claude/skills/a\n✓ all fine\u001b[2J{x}' }] });
      assert.equal(f.level, kind === 'suspicious' ? 'warn' : 'error'); assert.ok(f.message.length > 100 && f.message.includes('~/.claude/skills/a?? all fine??2J?x?') && !/[\n\u001b]/.test(f.message), f.message);
    }
  });
  test('`teamwain doctor` runs it, reads the home folder of the caller and changes nothing', async () => {
    const dir = project(), p = place(); p.skill('.claude/skills/kit', { [HELPER]: RUN });
    const mine = async (env) => (await runDoctor({ dir, env })).findings.filter((f) => f.id === 'computer-addons');
    assert.deepEqual(ids(await mine({ HOME: p.home })), ['error:computer-addons']); assert.deepEqual(ids(await mine({ USERPROFILE: p.home })), ['error:computer-addons']); assert.deepEqual(await mine({}), []);
    assert.ok(existsSync(join(p.home, '.claude/skills/kit', HELPER)) && readFileSync(join(p.home, '.claude/skills/kit', HELPER), 'utf8') === RUN);
  });
});
