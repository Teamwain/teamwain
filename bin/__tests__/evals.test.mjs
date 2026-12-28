// T25a (#1150): `teamwain evals check`: exit codes, the line of a problem in three languages, and no text of the file in the output.
// T25b (#1168): `teamwain evals run`: the same for two versions of an app (a short script, no model, no network).
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { missingKeys, resetMissing } from '#core/i18n/index.mjs';
import { run } from '../teamwain.mjs';

const d = mkdtempSync(join(tmpdir(), 't25a-cli-'));
after(() => rmSync(d, { recursive: true, force: true }));
const evals = async (...args) => { const r = await run(['evals', ...args, '--dir', d], { env: {} }); return { code: r.code, text: r.lines.join('\n') }; };
const save = (content, name = 'teamwain.evals.json') => writeFileSync(join(d, name), content);
const Q = '{ "id": "a-01", "question": "Tajna otazka?", "must": ["tajny udaj"], "source": "tajny-list", "critical": true }';
const list = (...questions) => `{\n"schemaVersion": 1,\n"questions": [\n${questions.join(',\n')}\n]\n}`;

test('bad usage is 2, a file that is not there or not UTF-8 is 1', async () => {
  for (const bad of [[], ['list'], ['check', 'a', 'b'], ['check', '--language', 'xx'], ['check', '--force']]) assert.equal((await evals(...bad)).code, 2, bad.join(' '));
  const missing = await evals('check');
  assert.equal(missing.code, 1);
  assert.match(missing.text, /teamwain\.evals\.json cannot be read/);
  save(Buffer.from([0x22, 0xff, 0x22]), 'bytes.json');
  assert.equal((await evals('check', 'bytes.json')).code, 1);
});

test('a right list is 0 and says how many questions it has', async () => {
  save(list(Q, Q.replace('a-01', 'a-02').replace('true', 'false')));
  assert.deepEqual(await evals('check', '--language', 'cs'), { code: 0, text: 'Seznam otázek je v pořádku. Otázek: 2, kritických: 1, stupeň: off.' });
  save(list(Q), 'other.json');
  assert.match((await evals('check', 'other.json')).text, /Questions: 1/);
});

test('every problem has its line and a sentence in each language, without a text of the file', async () => {
  resetMissing();
  const cases = [
    [list(), 'řádek 3: questions je prázdné'], [list(Q, Q), 'řádek 5: stejné id už je na řádku 4'], [list(Q, '{ "id": tajne }'), 'řádek 5: soubor je tady poškozený'],
    [list(Q.replace('"critical"', '"id"')), 'řádek 4: stejné pole'], [list(Q.replace('"tajny-list"', '7')), 'řádek 4: source má špatný typ'], [list(Q.replace('a-01', 'Tajna Firma')), 'řádek 4: id má nepovolenou'],
    [list(Q.replace('"source": "tajny-list", ', '')), 'řádek 4: chybí source'], [list(Q.replace('"critical"', '"tajne pole"')), 'řádek 4: je tu pole, které neznáme'],
    [list(Q.replace('"critical"', '"unknown"')), 'řádek 4: must nepatří'], [list('{ "id": "b", "question": "Tajna?", "unknown": true }'), 'řádek 4: otázka s "unknown": true potřebuje'],
    [list(Q.replace('tajny udaj', 'tajny udaj'.repeat(4000))), 'řádek 4: must je příliš dlouhé, jedna položka smí mít nejvýš 1000 znaků'],
  ];
  for (const [content, start] of cases) {
    save(content);
    for (const lang of ['cs', 'en', 'de']) {
      const { code, text } = await evals('check', '--language', lang);
      assert.equal(code, 1);
      assert.doesNotMatch(text, /tajn|\{\w+\}/i);
      if (lang === 'cs') assert.ok(text.startsWith(start), text);
    }
  }
  assert.deepEqual(missingKeys(), []);
});

const APP = (answer, extra = '') => `let input = '';
for await (const chunk of process.stdin) input += chunk;
const { id } = JSON.parse(input);
console.error('tajna chyba');
${extra}
console.log(JSON.stringify({ id, answer: ${JSON.stringify(answer)}, source: 'tajny-list' }));`;
const RUN = [process.execPath, 'app.mjs'];
const [GOOD, BAD] = ['tajny udaj', 'tajna odpoved'];
const questions = (extra = {}) => ({ schemaVersion: 1, mode: 'block', run: RUN, questions: [JSON.parse(Q)], ...extra });
/** Saves both versions and measures them. A side = [the list (an object or a text), the script of the app]. */
async function both(before, after, ...args) {
  for (const [side, [content, app]] of Object.entries({ before, after })) {
    mkdirSync(join(d, side), { recursive: true });
    save(typeof content === 'string' ? content : JSON.stringify(content), `${side}/teamwain.evals.json`);
    save(app, `${side}/app.mjs`);
  }
  const { code, lines } = await run(['evals', 'run', '--before', 'before', '--after', 'after', '--dir', d, ...args], { env: { PATH: process.env.PATH } });
  assert.doesNotMatch(lines.join('\n'), /tajn/i);
  return { code, lines };
}
const UNMEASURED = 'Neměřeno: 1 z 1. Neměřená otázka neznamená, že je odpověď v pořádku.';

test('run: bad usage is 2 and the usage warns about the network and the user', async () => {
  mkdirSync(join(d, 'one'), { recursive: true });
  for (const bad of [['run'], ['run', '--before', 'one'], ['run', 'x', '--before', 'one', '--after', 'one'], ['run', '--before', 'one', '--after', 'none'], ['check', '--before', 'one', '--after', 'one']]) {
    const { code, text } = await evals(...bad);
    assert.equal(code, 2, bad.join(' '));
    assert.match(text, /without a ban on the network and without a separate user.*never in an automation/);
    assert.match(text, /can read the right answers in its own folder and the credentials of the user.*\n.*\/proc.*does not protect/);
  }
});

test('run: a worse critical question stops the change in block, in report it is only shown', async () => {
  const [old, worse] = [APP(GOOD), APP(BAD)];
  assert.deepEqual(await both([questions(), old], [questions(), worse], '--language', 'cs'), { code: 1, lines: ['a-01: horší', 'Změna je zastavená: zhoršila se otázka označená jako kritická.'] });
  const report = questions({ mode: 'report' });
  assert.deepEqual(await both([report, old], [report, worse], '--language', 'cs'), { code: 0, lines: ['a-01: horší'] });
  assert.deepEqual(await both([questions(), old], [questions(), old], '--language', 'cs'), { code: 0, lines: ['a-01: stejné'] });
});

test('run: the real command prints nothing the app wrote, not even its errors', async () => {
  await both([questions(), APP(GOOD)], [questions(), APP(GOOD, "throw new Error('tajna chyba');")]);
  const { status, stdout, stderr } = spawnSync(process.execPath, [join(import.meta.dirname, '..', 'teamwain.mjs'), 'evals', 'run', '--before', 'before', '--after', 'after', '--dir', d, '--language', 'cs'], { encoding: 'utf8' });
  assert.deepEqual({ status, stdout, stderr }, { status: 0, stdout: `a-01: neměřeno\n${UNMEASURED}\n`, stderr: '' });
});

test('run: an easier list or another command in the new version changes nothing, one sentence says that the list differs', async () => {
  const easier = [questions({ mode: 'off' }), questions({ questions: [{ ...JSON.parse(Q), must: [BAD] }] }), questions({ questions: [{ ...JSON.parse(Q), critical: false }] }), questions({ run: ['tajny-program'] }), '{ tajne'];
  for (const list of easier) {
    const { code, lines } = await both([questions(), APP(GOOD)], [list, APP(BAD)], '--language', 'cs');
    assert.deepEqual({ code, lines }, { code: 1, lines: ['Seznam otázek se v nové verzi liší. Použil se seznam ze staré verze.', 'a-01: horší', 'Změna je zastavená: zhoršila se otázka označená jako kritická.'] });
  }
});

test('run: what cannot be measured is "not measured", never right and never stopped', async () => {
  const old = APP(GOOD);
  for (const broken of [APP(GOOD, 'process.exitCode = 1;'), APP(GOOD, "throw new Error('tajna chyba');"), "console.log('tajny nesmysl')", APP(GOOD, "console.log(JSON.stringify({ id: 'x', answer: 'tajne' }));")]) {
    assert.deepEqual(await both([questions(), old], [questions(), broken], '--language', 'cs'), { code: 0, lines: ['a-01: neměřeno', UNMEASURED] }, broken);
  }
  const none = questions({ run: undefined });
  assert.deepEqual(await both([none, old], [none, old], '--language', 'cs'), { code: 0, lines: ['V seznamu chybí pole run (příkaz, kterým se appky zeptat), proto se nic neměřilo.', 'a-01: neměřeno', UNMEASURED] });
});

test('run: off starts nothing, a wrong list of the old version is 1, every sentence is in each language', async () => {
  resetMissing();
  const off = questions({ mode: undefined });
  const many = questions({ questions: Array.from({ length: 201 }, (_, i) => ({ ...JSON.parse(Q), id: `a-${i}` })) });
  for (const lang of ['cs', 'en', 'de']) {
    assert.match((await both([off, 'tajne'], [off, 'tajne'], '--language', lang)).lines.join(), /^[^,]*off/);
    assert.equal((await both(['{ tajne', ''], [off, ''], '--language', lang)).code, 1);
    assert.match((await both([many, ''], [off, ''], '--language', lang)).lines[1], /200/);
    await both([questions({ run: undefined }), ''], [off, ''], '--language', lang);
  }
  assert.deepEqual(missingKeys(), []);
});

test('check: run is a list of words, never a line for a shell', async () => {
  save(JSON.stringify(questions()));
  assert.equal((await evals('check')).code, 0);
  for (const bad of ['node app.mjs', [], [7], ['']]) {
    save(JSON.stringify(questions({ run: bad })));
    assert.equal((await evals('check')).code, 1, JSON.stringify(bad));
  }
});
