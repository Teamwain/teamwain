// SEC-ENV-GUARD - guard against dotenv files before a deploy (lib/functions-env.mjs, bin/check-functions-env.mjs) - node --test.
// Ported from the upstream check-functions-env test; a synthetic project in tmp (a test over real files could be "fixed" by cleaning up
// and would stop proving that the check sees the error). No network, no Firebase CLI.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { main } from '../bin/check-functions-env.mjs';
import { checkRepo, parseDotenvNames, REQUIRED_IGNORES } from '../lib/functions-env.mjs';

const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'check-functions-env.mjs');
const PROJECT_ID = 'acme-demo';
const NAME = `.env.${PROJECT_ID}`;
const LINE = 'APP_CONFIG_SOURCE=repo';
const ROTATED = ['FAL_KEY', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'SLACK_WEBHOOK_URL'];

let root;
const w = (rel, text) => { mkdirSync(join(root, rel, '..'), { recursive: true }); writeFileSync(join(root, rel), text); };
const good = () => ['node_modules', '.git', ...REQUIRED_IGNORES];
const base = () => ({ root, projectId: PROJECT_ID, line: LINE, rotatedKeys: ROTATED });

function repo({ ignore = good(), dotenv = {}, secretsSrc = "defineSecret('MY_SECRET');" } = {}) {
  w('firebase.json', JSON.stringify({ functions: [
    { source: 'functions', codebase: 'default', ignore },
    { source: 'modules/mail', codebase: 'mail', ignore },
  ] }));
  w('teamwain.config.json', JSON.stringify({ schemaVersion: 1, project: { repo: 'acme/demo' }, adapters: { deploy: 'firebase' }, adapterOptions: { 'deploy-firebase': { projectId: PROJECT_ID } } }));
  w(join('functions', 'src', 'secrets.ts'), secretsSrc);
  w('modules/mail/src/index.ts', 'export const x = 1;\n');
  for (const [file, text] of Object.entries(dotenv)) w(file, text);
}

beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'envguard-')); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });

test('čistý stav bez .env projde', () => {
  repo();
  assert.deepEqual(checkRepo(base()).errors, []);
});

test('ENV-1: nesecretová konfigurace v .env už NEprojde (žádný dotenv v projektu)', () => {
  repo({ dotenv: { 'functions/.env': 'ENV=production\nMAIL_FROM=a@b.example\n' } });
  const { errors } = checkRepo(base());
  assert.equal(errors.length, 1);
  assert.match(errors[0], /\[default\] \.env: no dotenv file may be in the project \(ENV-1\)/);
  assert.doesNotMatch(errors[0], /b\.example/);
});

test('ENV-1: vygenerovaný dotenv (jediný řádek APP_CONFIG_SOURCE=repo) projde, i s CRLF a prázdným řádkem', () => {
  repo({ dotenv: { [`functions/${NAME}`]: `${LINE}\n`, [`modules/mail/${NAME}`]: `${LINE}\r\n\r\n` } });
  assert.deepEqual(checkRepo(base()).errors, []);
});

test('ENV-1: vygenerovaný dotenv s jiným řádkem nebo navíc selže (jen jména, ne hodnoty)', () => {
  for (const text of ['APP_CONFIG_SOURCE=other\n', `${LINE}\nENV=secret-value\n`, '']) {
    repo({ dotenv: { [`functions/${NAME}`]: text } });
    const { errors } = checkRepo(base());
    assert.equal(errors.length, 1, JSON.stringify(text));
    assert.match(errors[0], /the generated dotenv may contain only the line APP_CONFIG_SOURCE=repo/);
    assert.doesNotMatch(errors[0], /secret-value|other/);
  }
});

test('ENV-1: jiný dotenv vedle vygenerovaného selže (.env.<jiný projekt>, .env.production)', () => {
  repo({ dotenv: { [`functions/${NAME}`]: `${LINE}\n`, 'functions/.env.production': 'A=1\n', 'functions/.env.other-project': 'B=2\n' } });
  assert.equal(checkRepo(base()).errors.length, 2);
});

test('jméno z defineSecret v .env selže (a vypíše jen jméno)', () => {
  repo({ dotenv: { 'functions/.env': 'MY_SECRET=value-must-not-leak\n' } });
  const { errors } = checkRepo(base());
  assert.equal(errors.length, 1);
  assert.match(errors[0], /MY_SECRET.*defineSecret/);
  assert.doesNotMatch(errors[0], /value-must-not-leak/);
});

test('každý z rotovaných klíčů v .env selže, i bez defineSecret', () => {
  for (const key of ROTATED) {
    repo({ secretsSrc: '', dotenv: { 'modules/mail/.env': `${key}=x\n` } });
    const { errors } = checkRepo(base());
    assert.equal(errors.length, 1, key);
    assert.match(errors[0], new RegExp(`\\[mail\\].*${key}.*rotated`));
  }
});

test('ENV-1: .env.local a .env.example se hlásí taky (žádný dotenv kromě vygenerovaného)', () => {
  repo({ dotenv: { 'functions/.env.local': 'OPENAI_API_KEY=x\n', 'functions/.env.example': 'OPENAI_API_KEY=\nMY_SECRET=\n' } });
  const { errors } = checkRepo(base());
  assert.equal(errors.length, 2);
  assert.ok(errors.some((e) => e.includes('.env.local') && e.includes('OPENAI_API_KEY')));
  assert.ok(errors.some((e) => e.includes('.env.example') && e.includes('MY_SECRET')));
});

test('chybějící vzor v functions.ignore selže pro každý codebase', () => {
  for (const missing of REQUIRED_IGNORES) {
    repo({ ignore: good().filter((p) => p !== missing) });
    const { errors } = checkRepo(base());
    assert.equal(errors.length, 2, missing);
    assert.ok(errors.every((e) => e.includes(`"${missing}"`)));
  }
});

test('negace ve functions.ignore selže', () => {
  repo({ ignore: [...good(), '!.env.example'] });
  assert.match(checkRepo(base()).errors.join('\n'), /negation "!\.env\.example"/);
});

test('--codebase omezí kontrolu na jeden codebase', () => {
  repo({ dotenv: { 'modules/mail/.env': 'FAL_KEY=x\n' } });
  assert.deepEqual(checkRepo({ ...base(), codebase: 'default' }).errors, []);
  assert.equal(checkRepo({ ...base(), codebase: 'mail' }).errors.length, 1);
  assert.match(checkRepo({ ...base(), codebase: 'nope' }).errors[0], /is not in firebase\.json/);
});

test('parseDotenvNames: export, komentáře, víceřádkové hodnoty', () => {
  const t = 'A=1\n# B=2\nexport C="x\nD=hidden\n"\nE=\'y\'\n';
  assert.deepEqual(parseDotenvNames(t), ['A', 'C', 'E']);
});

test('CLI: exit 1 při chybě, 0 když je čisto', () => {
  repo();
  const out = []; const err = [];
  const run = () => { out.length = 0; err.length = 0; return main(['--config', join(root, 'teamwain.config.json'), `--line=${LINE}`, `--rotated=${ROTATED.join(',')}`], { stdout: (l) => out.push(l), stderr: (l) => err.push(l) }); };
  assert.equal(run(), 0, err.join('\n'));
  assert.match(out.join('\n'), /2 codebase/);
  w('functions/.env', 'ANTHROPIC_API_KEY=x\n');
  assert.equal(run(), 1);
  assert.match(err.join('\n'), /ANTHROPIC_API_KEY/);
});

test('CLI v syntetickém repu mimo kořen: chyba v modulu je vidět z cizího cwd', () => {
  repo({ secretsSrc: '', dotenv: { [`modules/mail/${NAME}`]: 'SLACK_WEBHOOK_URL=x\n' } });
  const r = spawnSync(process.execPath, [CLI, '--config', join(root, 'teamwain.config.json'), `--line=${LINE}`, `--rotated=${ROTATED.join(',')}`], { cwd: tmpdir(), encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /\[mail\].*SLACK_WEBHOOK_URL|\[mail\].*generated dotenv/);
  assert.doesNotMatch(r.stderr, /=x/);
});

// --- fail closed (port hardening; upstream had the line and the file name as constants) ---

test('fail closed: bez řádku dotenv, bez projectId nebo s divným řádkem je to chyba, ne výchozí hodnota', () => {
  repo();
  assert.throws(() => checkRepo({ root, projectId: PROJECT_ID }), /dotenv line .* is required/);
  assert.throws(() => checkRepo({ root, line: LINE }), /valid projectId is required/);
  for (const bad of ['', 'lower=case', 'A=b c', 'A="x"', 'A', 'A=b\nB=c']) assert.throws(() => checkRepo({ root, projectId: PROJECT_ID, line: bad }), /dotenv line/, JSON.stringify(bad));
  assert.throws(() => checkRepo({ ...base(), rotatedKeys: ['ok', 'not ok'] }), /rotatedKeys/);
});

test('fail closed: CLI bez --line = exit 1 a nic nevypíše z dotenv; rozbitý config = exit 2', () => {
  repo();
  const err = [];
  assert.equal(main(['--config', join(root, 'teamwain.config.json')], { stdout: () => {}, stderr: (l) => err.push(l) }), 1);
  assert.match(err.join('\n'), /dotenv line/);
  w('teamwain.config.json', '{"schemaVersion":1}');
  assert.equal(main(['--config', join(root, 'teamwain.config.json'), `--line=${LINE}`], { stdout: () => {}, stderr: () => {} }), 2);
});

test('zdroj codebase mimo projekt (symlink ven) a symlink místo dotenv souboru jsou chyba', () => {
  repo();
  const outside = mkdtempSync(join(tmpdir(), 'outside-'));
  try {
    rmSync(join(root, 'modules/mail'), { recursive: true });
    symlinkSync(outside, join(root, 'modules/mail'));
    assert.throws(() => checkRepo(base()), /outside the project root/);
    rmSync(join(root, 'modules/mail'));
    mkdirSync(join(root, 'modules/mail/src'), { recursive: true });
    symlinkSync(join(outside, 'x'), join(root, 'functions', '.env.link'));
    assert.match(checkRepo(base()).errors.join('\n'), /symlink/);
  } finally { rmSync(outside, { recursive: true, force: true }); }
});
