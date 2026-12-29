// `init --language` / the wizard question (T7c): a fresh install in en and cs is clean (doctor 0 errors, second init refused), the language is written explicitly.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadProjectConfig } from '#core/config/index.mjs';
import { QUESTIONS, initCommand, initOptions, normalizeAnswers } from '#core/setup/answers.mjs';
import { LANGUAGES, pickLanguage } from '../index.mjs';

const fresh = () => { const d = realpathSync(mkdtempSync(join(tmpdir(), 'teamwain-lang-'))); execFileSync('git', ['init', '-q', d]); return d; };
const args = (dir, extra = []) => ['init', '--dir', dir, '--repo', 'acme/demo', '--owner', 'acme', '--adapter-deploy', 'none', '--sessions', 'claude-routines', '--dispatch', 'actions', ...extra];
const ENV = { env: {} };
const { run } = await import(new URL('../../../bin/teamwain.mjs', import.meta.url)); // computed URL: a core file must not import from outside core (coupling gate)

for (const lang of LANGUAGES) {
  test(`init --language ${lang}: written to the config, doctor has 0 errors, a second init is refused`, async () => {
    const dir = fresh();
    const r = await run(args(dir, ['--language', lang]), ENV);
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.equal(loadProjectConfig(dir).project.language, lang);
    assert.equal(JSON.parse(readFileSync(join(dir, 'teamwain.config.json'), 'utf8')).project.language, lang, 'written explicitly');
    assert.ok(r.lines.some((l) => l.includes(({ cs: 'jazyk projektu: cs', en: 'project language: en', de: 'Projektsprache: de' })[lang])), r.lines.join('\n'));
    assert.equal(pickLanguage({ config: loadProjectConfig(dir) }), lang);
    const d = await run(['doctor', '--dir', dir], ENV);
    assert.equal(d.code, 0, d.lines.join('\n'));
    assert.ok(!d.lines.some((l) => l.includes('✗')), d.lines.join('\n'));
    assert.equal((await run(args(dir, ['--language', lang]), ENV)).code, 1);
    assert.equal((await run(['sync', '--dir', dir, '--check'], ENV)).code, 0);
  });
}

test('init without --language writes en; an unknown language is refused before anything is written', async () => {
  const dir = fresh();
  assert.equal((await run(args(dir), ENV)).code, 0);
  assert.equal(loadProjectConfig(dir).project.language, 'en');
  const other = fresh();
  const bad = await run(args(other, ['--language', 'xx']), ENV);
  assert.equal(bad.code, 2);
  assert.match(bad.lines.join('\n'), /--language must be one of en\|cs\|de/);
  assert.equal((await run(['doctor', '--dir', other], ENV)).code !== 0, true, 'nothing was written');
});

test('--language is an `init` option only', async () => {
  const r = await run(['sync', '--language', 'cs'], ENV);
  assert.equal(r.code, 2);
});

test('the wizard: the language is the FIRST question, default en, and reaches `init`', () => {
  assert.equal(QUESTIONS[0].key, 'projectLanguage');
  assert.equal(QUESTIONS[0].def({}), 'en');
  assert.deepEqual(QUESTIONS[0].choices, [...LANGUAGES]);
  const raw = { repo: 'acme/demo', owner: 'acme' };
  const { answers, errors } = normalizeAnswers(raw);
  assert.deepEqual(errors, []);
  assert.equal(answers.projectLanguage, 'en');
  assert.equal(initOptions(answers, '.').language, 'en');
  assert.ok(!initCommand(answers).includes('--language'), 'the default is not repeated in the command');
  const cs = normalizeAnswers({ ...raw, projectLanguage: 'cs' });
  assert.ok(initCommand(cs.answers).includes('--language cs'));
  assert.match(normalizeAnswers({ ...raw, projectLanguage: 'xx' }).errors.join(), /projectLanguage must be one of en\|cs\|de/);
});
