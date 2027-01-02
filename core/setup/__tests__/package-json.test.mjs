// T9e (#244): the wizard in a repository without package.json: the question, the minimal files in the installation PR, an own stack, an existing package.json,
// and the LAST line of "still to do by hand" (the merge of the installation PR is the only mandatory click).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { QUESTIONS, initCommand, initOptions, normalizeAnswers, questionText } from '../answers.mjs';
import { collectAnswers } from '../prompt.mjs';
import { runSetup, setupContext } from '../run.mjs';
import { ANSWERS, DATE, SECRET, fakeGithub, noDoctor, project } from './fake-gh.mjs';

const gh = (fake) => ({ exec: fake.exec, yes: true, canConfirm: false, readSecret: async () => SECRET, confirm: async () => true, date: DATE });
const run = (dir, fake, raw = {}) => runSetup({ raw: { ...ANSWERS, ...raw }, dir, skipRepoCheck: true, doctor: noDoctor, env: {}, github: gh(fake) });
const OWN = { packageJson: 'own', installCommand: 'pip install -r requirements.txt', buildCommand: 'make build', checkCommand: 'make check', checkFullCommand: 'make check-full' };
/** Scripted terminal: the question is recognised by its text, answers by key; an unknown / empty answer = the default. A safety cap stops a loop. */
function scriptedIo(answers, asked = []) {
  let n = 0;
  return { ask: async (text) => { asked.push(text); assert.ok(++n < 200, 'the wizard keeps re-asking'); const q = QUESTIONS.find((x) => text.startsWith(questionText(x, 'en'))); return q?.key === 'repo' ? 'acme/demo' : answers[q?.key] ?? ''; }, close() {} };
}

test('the context: an empty directory has no package.json, one with the file has; a missing directory asks nothing', () => {
  const dir = project();
  assert.deepEqual(setupContext(dir), { noPackageJson: true });
  writeFileSync(join(dir, 'package.json'), '{}');
  assert.deepEqual(setupContext(dir), { noPackageJson: false });
  assert.deepEqual(setupContext(join(dir, 'nope')), { noPackageJson: false });
});

test('answers: packageJson defaults to `create` only without a package.json; `own` needs the four commands; commands without `own` are refused', () => {
  assert.equal(normalizeAnswers({ repo: 'a/b' }, { ctx: { noPackageJson: true } }).answers.packageJson, 'create');
  assert.equal(normalizeAnswers({ repo: 'a/b' }, { ctx: { noPackageJson: false } }).answers.packageJson, undefined);
  assert.equal(normalizeAnswers({ repo: 'a/b' }).errors.length, 0, 'no context = nothing new is required (old callers)');
  assert.ok(normalizeAnswers({ repo: 'a/b', packageJson: 'own' }).errors.some((e) => /installCommand/.test(e)));
  for (const key of ['installCommand', 'buildCommand', 'checkCommand', 'checkFullCommand']) assert.ok(normalizeAnswers({ repo: 'a/b', ...OWN, [key]: '  ' }).errors.includes(`${key} must not be empty`), key);
  assert.ok(normalizeAnswers({ repo: 'a/b', installCommand: 'x' }).errors.some((e) => /does not apply/.test(e)));
  assert.ok(normalizeAnswers({ repo: 'a/b', packageJson: 'maybe' }).errors.length > 0);
  const { answers, errors } = normalizeAnswers({ repo: 'a/b', ...OWN });
  assert.deepEqual(errors, []);
  assert.deepEqual(initOptions(answers, '.').commands, { install: OWN.installCommand, build: 'make build', check: 'make check', checkFull: 'make check-full' });
  assert.match(initCommand(answers), /--package-json own --install-command "pip install -r requirements.txt" --build-command "make build"/);
});

test('the interactive wizard asks the package.json question only when the context says there is none', async () => {
  const asked = [];
  const a1 = await collectAnswers(scriptedIo({}, asked), { ctx: { noPackageJson: false } });
  assert.ok(!asked.some((t) => /package\.json/.test(t)) && a1.packageJson === undefined);
  asked.length = 0;
  const a2 = await collectAnswers(scriptedIo({}, asked), { ctx: { noPackageJson: true } });
  assert.equal(asked.filter((t) => /package\.json/.test(t)).length, 1);
  assert.equal(a2.packageJson, 'create', 'the default is create');
  const a3 = await collectAnswers(scriptedIo({ packageJson: 'own', installCommand: 'npm i', buildCommand: 'make', checkCommand: 'make check', checkFullCommand: 'make check-full' }), { ctx: { noPackageJson: true } });
  assert.deepEqual([a3.packageJson, a3.installCommand, a3.buildCommand, a3.checkCommand, a3.checkFullCommand], ['own', 'npm i', 'make', 'make check', 'make check-full']);
});

test('setup in an empty repo: package.json + lockfile are written AND committed in the draft PR; the last manual line is the merge of that PR with its URL', async () => {
  const dir = project();
  const f = fakeGithub();
  const r = await run(dir, f);
  assert.equal(r.code, 0, r.lines.join('\n'));
  assert.ok(existsSync(join(dir, 'package.json')) && existsSync(join(dir, 'package-lock.json')));
  const add = f.calls.find((c) => c.cmd === 'git' && c.args[0] === 'add');
  assert.ok(add.args.includes('package.json') && add.args.includes('package-lock.json'), 'the PR carries them');
  const manual = r.lines.slice(r.lines.findIndex((l) => /^Still to do by hand/.test(l)) + 1).filter((l) => /^ {2}\d+\. /.test(l));
  assert.match(manual.at(-1), /ONLY mandatory click.*https:\/\/github\.com\/acme\/demo\/pull\/1/);
  assert.equal(manual.filter((l) => /ONLY mandatory click/.test(l)).length, 1);
});

test('Czech wording of the last line', async () => {
  const r = await run(project(), fakeGithub(), { projectLanguage: 'cs' });
  const last = r.lines.filter((l) => /^ {2}\d+\. /.test(l)).at(-1);
  assert.match(last, /JEDINÉ povinné kliknutí.*pull\/1/);
});

test('own stack through setup: its commands in the config and the checks file, no package.json', async () => {
  const dir = project();
  const r = await run(dir, fakeGithub(), OWN);
  assert.equal(r.code, 0, r.lines.join('\n'));
  assert.equal(existsSync(join(dir, 'package.json')), false);
  assert.equal(JSON.parse(readFileSync(join(dir, 'teamwain.config.json'), 'utf8')).commands.checkFull, 'make check-full');
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'deploy/local-checks.json'), 'utf8')).checks.map((c) => c.argv), [['make', 'check'], ['node', '{TEAMWAIN}/core/security/bin/secret-scan.mjs'], ['node', '{TEAMWAIN}/core/gate/bin/slop-guard.mjs'], ['node', '{TEAMWAIN}/core/gate/bin/ui-tokens.mjs'], ['make', 'check-full']]);
});

test('an existing package.json stays as it is; the missing scripts are a "by hand" item', async () => {
  const dir = project();
  const own = '{"name":"mine","scripts":{"build":"x"}}\n';
  writeFileSync(join(dir, 'package.json'), own);
  const r = await run(dir, fakeGithub());
  assert.equal(readFileSync(join(dir, 'package.json'), 'utf8'), own);
  assert.equal(existsSync(join(dir, 'package-lock.json')), false);
  assert.ok(r.lines.some((l) => /^ {2}\d+\. Your package\.json has no script `check, check:full`/.test(l)), r.lines.join('\n'));
});

test('no GitHub (--no-github): the files are written, no merge line (there is no PR)', async () => {
  const dir = project();
  const r = await runSetup({ raw: { ...ANSWERS }, dir, skipRepoCheck: true, doctor: noDoctor, env: {}, github: null });
  assert.equal(r.code, 0, r.lines.join('\n'));
  assert.ok(existsSync(join(dir, 'package.json')));
  assert.ok(!r.lines.some((l) => /ONLY mandatory click/.test(l)));
});
