// ENV-1 - temporary dotenv only at deploy time (lib/dotenv.mjs, bin/prepare-dotenv.mjs) - node --test.
// Ported from the upstream prepare-dotenv test; a synthetic project in tmp (writing into real codebase folders could be forgotten there).
// No network, no Firebase CLI; child processes are only `node` running this adapter's own module.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { main } from '../bin/prepare-dotenv.mjs';
import { cleanupDotenv, dotenvName, listCodebases, prepareDotenv } from '../lib/dotenv.mjs';
import { checkRepo } from '../lib/functions-env.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const LIB = pathToFileURL(join(here, '..', 'lib', 'dotenv.mjs')).href;
const PROJECT_ID = 'acme-demo';
const NAME = `.env.${PROJECT_ID}`;
const LINE = 'APP_CONFIG_SOURCE=repo';
const ignore = ['node_modules', '.git', 'firebase-debug.log', 'firebase-debug.*.log', '*.local', '.env', '.env.*', 'deploy-debug*', 'firebase-debug*'];

let root;
const fileOf = (dir) => join(root, dir, NAME);
const opts = (extra = {}) => ({ root, projectId: PROJECT_ID, line: LINE, ...extra });

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'prepdotenv-'));
  mkdirSync(join(root, 'functions', 'src'), { recursive: true });
  mkdirSync(join(root, 'modules', 'mail', 'src'), { recursive: true });
  writeFileSync(join(root, 'firebase.json'), JSON.stringify({ functions: [
    { source: 'functions', codebase: 'default', ignore },
    { source: 'modules/mail', codebase: 'mail', ignore },
  ] }));
  writeFileSync(join(root, 'teamwain.config.json'), JSON.stringify({ schemaVersion: 1, project: { repo: 'acme/demo' }, adapters: { deploy: 'firebase' }, adapterOptions: { 'deploy-firebase': { projectId: PROJECT_ID } } }));
});
afterEach(() => { rmSync(root, { recursive: true, force: true }); });

test('prepare: zapíše přesně jeden řádek do zdroje každého codebase; kontrola dotenv pak projde', () => {
  const files = prepareDotenv(opts());
  assert.deepEqual(files.sort(), [fileOf('functions'), fileOf('modules/mail')].sort());
  for (const f of files) {
    assert.equal(readFileSync(f, 'utf8'), `${LINE}\n`);
    assert.equal(lstatSync(f).mode & 0o777, 0o600, 'the file is 0600');
  }
  assert.deepEqual(checkRepo(opts()).errors, []);
});

test('prepare --codebase=mail zapíše jen jeden; neznámý codebase = chyba', () => {
  assert.deepEqual(prepareDotenv(opts({ codebase: 'mail' })), [fileOf('modules/mail')]);
  assert.equal(existsSync(fileOf('functions')), false);
  assert.throws(() => prepareDotenv(opts({ codebase: 'nope' })), /is not in firebase\.json/);
  assert.deepEqual(listCodebases({ root, codebase: 'all' }).map((c) => c.codebase), ['default', 'mail']);
});

test('cleanup: smaže vygenerované soubory, podruhé nic; cizí dotenv nechá (ten hlásí check-functions-env)', () => {
  prepareDotenv(opts());
  writeFileSync(join(root, 'functions', '.env'), 'A=1\n');
  assert.equal(cleanupDotenv(opts()).length, 2);
  assert.equal(existsSync(fileOf('functions')), false);
  assert.equal(existsSync(join(root, 'functions', '.env')), true);
  assert.deepEqual(cleanupDotenv(opts()), []);
});

test('CLI: prepare a --cleanup, výpis jen cest (ne obsahu), exit 1 u neznámého codebase', () => {
  const out = []; const err = [];
  const run = (...a) => { out.length = 0; err.length = 0; return main(['--config', join(root, 'teamwain.config.json'), `--line=${LINE}`, ...a], { stdout: (l) => out.push(l), stderr: (l) => err.push(l) }); };
  assert.equal(run(), 0, err.join('\n'));
  assert.match(out.join('\n'), /written 2x/);
  assert.doesNotMatch(out.join('\n'), /APP_CONFIG_SOURCE/);
  assert.equal(existsSync(fileOf('functions')), true);
  assert.equal(run('--cleanup'), 0, err.join('\n'));
  assert.match(out.join('\n'), /removed 2x/);
  assert.equal(existsSync(fileOf('functions')), false);
  assert.equal(run('--codebase=nope'), 1);
  assert.match(err.join('\n'), /is not in firebase\.json/);
});

// Cleanup also on failure: a script writes the dotenv through withDotenvUntilExit and ends with an error / exception / process.exit.
for (const [label, body, expectedStatus] of [
  ['process.exit(3) uprostřed kroků', 'process.exit(3);', 3],
  ['neodchycená výjimka', "throw new Error('deploy failed');", 1],
  ['normální konec', '', 0],
]) {
  test(`withDotenvUntilExit: dotenv zmizí i při „${label}“`, () => {
    const code = `import { withDotenvUntilExit } from ${JSON.stringify(LIB)};\n`
      + `const files = withDotenvUntilExit(${JSON.stringify(opts())});\n`
      + `console.log('during:' + files.length);\n${body}\n`;
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8' });
    assert.equal(r.status, expectedStatus, r.stderr);
    assert.match(r.stdout, /during:2/);
    assert.equal(existsSync(fileOf('functions')), false, 'functions: dotenv stayed');
    assert.equal(existsSync(fileOf('modules/mail')), false, 'mail: dotenv stayed');
  });
}

// Signals: the cleanup runs and the exit code is 128 + signal number (SIGINT 130, SIGTERM 143).
for (const [sig, code] of [['SIGINT', 130], ['SIGTERM', 143]]) {
  test(`withDotenvUntilExit: ${sig} → dotenv zmizí a exit ${code}`, () => {
    const src = `import { withDotenvUntilExit } from ${JSON.stringify(LIB)};\n`
      + `withDotenvUntilExit(${JSON.stringify(opts())});\nprocess.kill(process.pid, '${sig}');\nsetTimeout(() => {}, 5000);\n`;
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', src], { encoding: 'utf8' });
    assert.equal(r.status, code, r.stderr);
    assert.equal(existsSync(fileOf('functions')), false);
    assert.equal(existsSync(fileOf('modules/mail')), false);
  });
}

// --- fail closed and hardening (port; upstream had the file name and line as PM constants) ---

test('fail closed: bez řádku, bez projectId nebo s neplatnými hodnotami se nic nezapíše', () => {
  assert.throws(() => prepareDotenv({ root, projectId: PROJECT_ID }), /dotenv line .* is required/);
  assert.throws(() => prepareDotenv({ root, line: LINE }), /valid projectId is required/);
  assert.throws(() => prepareDotenv(opts({ line: 'a=b' })), /dotenv line/);
  assert.throws(() => prepareDotenv(opts({ projectId: '../evil' })), /valid projectId/);
  assert.throws(() => cleanupDotenv({ root }), /valid projectId/);
  assert.throws(() => dotenvName(undefined), /valid projectId/);
  assert.equal(existsSync(fileOf('functions')), false);
  assert.equal(existsSync(fileOf('modules/mail')), false);
});

test('CLI: bez --line exit 1 a nic se nezapíše; neplatný config exit 2', () => {
  const err = [];
  assert.equal(main(['--config', join(root, 'teamwain.config.json')], { stdout: () => {}, stderr: (l) => err.push(l) }), 1);
  assert.match(err.join('\n'), /dotenv line/);
  assert.equal(existsSync(fileOf('functions')), false);
  assert.equal(main(['--config', join(root, 'missing.json'), `--line=${LINE}`], { stdout: () => {}, stderr: () => {} }), 2);
});

test('symlink na místě dotenv souboru se nepřepíše (cíl mimo projekt zůstane beze změny); zbylý běžný soubor se nahradí', () => {
  const outside = mkdtempSync(join(tmpdir(), 'outside-'));
  try {
    const victim = join(outside, 'victim.txt');
    writeFileSync(victim, 'original');
    symlinkSync(victim, fileOf('functions'));
    assert.throws(() => prepareDotenv(opts()), /symlink .*refused/);
    assert.equal(readFileSync(victim, 'utf8'), 'original');
    rmSync(fileOf('functions'));
    writeFileSync(fileOf('functions'), 'stale\n');           // a leftover of an earlier killed run
    prepareDotenv(opts());
    assert.equal(readFileSync(fileOf('functions'), 'utf8'), `${LINE}\n`);
  } finally { rmSync(outside, { recursive: true, force: true }); }
});

test('zdroj codebase mimo projekt (source: ../x nebo symlink ven) = chyba, nic se nezapíše', () => {
  const outside = mkdtempSync(join(tmpdir(), 'outside-'));
  try {
    writeFileSync(join(root, 'firebase.json'), JSON.stringify({ functions: [{ source: 'link', codebase: 'default' }] }));
    symlinkSync(outside, join(root, 'link'));
    assert.throws(() => prepareDotenv(opts()), /outside the project root/);
    writeFileSync(join(root, 'firebase.json'), JSON.stringify({ functions: [{ source: '../x', codebase: 'default' }] }));
    assert.throws(() => prepareDotenv(opts()), /outside the project root|ENOENT|not exist/);
    assert.equal(existsSync(join(outside, NAME)), false);
  } finally { rmSync(outside, { recursive: true, force: true }); }
});
