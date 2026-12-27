// T2r1b: checks part of the port — check env (#1257), empty HOME per check (#1275), --no-sibling / --no-emulator (DLUH-102), retry exceptions (#1298).
// Upstream names with project identity ("APP repo") are in docs/testy-parita-aliasy.json.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { cleanGateEnv } from '../lib/clean-gate-env.mjs';
import { absolutePath, checkEnv } from '../lib/check-env.mjs';
import { areasLabel, listSkipped, needsSiblings, parseSkipArgs, partialRun, skipLine } from '../lib/check-skip.mjs';
import { NO_RETRY_PREFIXES, runWithRetry, shouldRetry } from '../lib/check-retry.mjs';
import { stampPolicy } from '../select.mjs';
import { stampDir } from '../lib/check-full-cache.mjs';
import { validateChecksFile } from '../checks-file.mjs';
import { runCheck } from '../run.mjs';

const CLI = fileURLToPath(new URL('../bin/local-checks.mjs', import.meta.url));
const keys = (o) => Object.keys(o).sort();
const cleanups = [];
after(() => { for (const d of cleanups) rmSync(d, { recursive: true, force: true }); });

test('checkEnv: tokeny (GH, GITHUB, ACTIONS_*, npm auth) i GIT_* pryč; ostatní klíče zůstanou; vstup se nezmění', () => {
  const input = { GH_TOKEN: 'x', GITHUB_TOKEN: 'x', ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'x', npm_config__auth_token: 'x', gh_token: 'x', GIT_DIR: '/r/.git', HOME: '/users/u', NODE_OPTIONS: '--max-old-space-size=4096', CI: '1', PATH: '/usr/bin:/bin' };
  const snapshot = JSON.stringify(input);
  const out = checkEnv(input, { platform: 'linux' });
  assert.deepEqual(keys(out), ['CI', 'HOME', 'NODE_OPTIONS', 'PATH']);
  assert.equal(out.NODE_OPTIONS, '--max-old-space-size=4096');
  assert.equal(JSON.stringify(input), snapshot, 'vstupní objekt se nesmí změnit');
});

test('checkEnv: klíče, které jen obsahují TOKEN uprostřed, nejsou tokenem podle pravidla (konec _TOKEN)', () => {
  assert.deepEqual(keys(checkEnv({ TOKEN_FILE_HINT: 'a', MY_TOKENS: 'b', A_TOKEN: 'c' }, { platform: 'linux' })), ['MY_TOKENS', 'TOKEN_FILE_HINT']);
});

test('checkEnv (posix): PATH bez prázdných a relativních položek', () => {
  assert.equal(checkEnv({ PATH: '/usr/bin::.:node_modules/.bin:/bin' }, { platform: 'linux' }).PATH, '/usr/bin:/bin');
  assert.equal(absolutePath(':.::', { platform: 'linux' }), '');
});

test('checkEnv (win32): klíč Path, oddělovač ; a absolutní cesty s písmenem disku', () => {
  const out = checkEnv({ Path: 'C:\\x;;.\\bin', HOME: 'C:\\u' }, { platform: 'win32' });
  assert.equal(out.Path, 'C:\\x');
  assert.equal(checkEnv({ Path: 'a::b' }, { platform: 'linux' }).Path, 'a::b');
});

const probe = (code) => ({ name: 'probe', kind: 'fast', argv: ['node', '-e', code] });
const withEnv = async (vars, fn) => {
  const saved = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  try { Object.assign(process.env, vars); return await fn(); } finally { for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
};

test('run() z local-checks.mjs: podproces kontroly nedostane GH_TOKEN ani relativní PATH (integrace)', async () => {
  const sep = process.platform === 'win32' ? ';' : ':';
  const code = "process.stdout.write(JSON.stringify({ gh: 'GH_TOKEN' in process.env, rel: (process.env.PATH ?? process.env.Path ?? '').split(require('node:path').delimiter).some((e) => e === '' || !require('node:path').isAbsolute(e)) }))";
  const r = await withEnv({ GH_TOKEN: 'x', PATH: `.${sep}${process.env.PATH}` }, () => runCheck(process.cwd(), probe(code)));
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(JSON.parse(r.out), { gh: false, rel: false });
});

test('run(): podproces dostane prázdný HOME bez přihlašovacích souborů (integrace)', { skip: process.platform === 'win32' }, async () => {
  const fake = mkdtempSync(join(tmpdir(), 'teamwain-fake-home-'));
  cleanups.push(fake);
  const files = [join(fake, '.config', 'gh', 'hosts.yml'), join(fake, '.npmrc')];
  for (const f of files) { mkdirSync(join(f, '..'), { recursive: true }); writeFileSync(f, 'x'); }
  const code = "const fs=require('fs'),os=require('os'),p=require('path');const h=os.homedir();process.stdout.write(JSON.stringify({home:h,gh:fs.existsSync(p.join(h,'.config','gh','hosts.yml')),npmrc:fs.existsSync(p.join(h,'.npmrc')),gac:'GOOGLE_APPLICATION_CREDENTIALS' in process.env}))";
  const r = await withEnv({ HOME: fake, GOOGLE_APPLICATION_CREDENTIALS: files[0] }, () => runCheck(process.cwd(), probe(code)));
  assert.equal(r.code, 0, r.out);
  const o = JSON.parse(r.out);
  assert.notEqual(o.home, fake);
  assert.deepEqual([o.gh, o.npmrc, o.gac], [false, false, false]);
  assert.equal(existsSync(o.home), false, 'the temporary HOME must be removed after the check');
});

test('homePassthrough keeps the real HOME; homeCopy copies a relative path; unsafe values are rejected on load', async () => {
  const fake = mkdtempSync(join(tmpdir(), 'teamwain-fake-home-'));
  cleanups.push(fake);
  const code = "process.stdout.write(require('os').homedir())";
  const pass = await withEnv({ HOME: fake }, () => runCheck(process.cwd(), { ...probe(code), homePassthrough: true }));
  assert.equal(pass.out, fake);
  const base = { schemaVersion: 1, checks: [{ name: 'a', kind: 'fast', argv: ['node', '-e', '0'] }] };
  assert.doesNotThrow(() => validateChecksFile({ ...base, checks: [{ ...base.checks[0], homeCopy: ['.cache/x'] }] }));
  for (const bad of [{ homeCopy: ['../x'] }, { homeCopy: ['/abs'] }, { homeCopy: 'x' }, { homePassthrough: 'yes' }, { homePassthrough: true, homeCopy: ['.cache/x'] }]) {
    assert.throws(() => validateChecksFile({ ...base, checks: [{ ...base.checks[0], ...bad }] }), /homeCopy|homePassthrough/, JSON.stringify(bad));
  }
});

// ── DLUH-102: --no-sibling / --no-emulator ────────────────────────────────────────────────────────────────────────────────────────────────
test('parseSkipArgs: žádný / jeden / oba přepínače', () => {
  assert.deepEqual(parseSkipArgs(['--full']), { noSibling: false, noEmulator: false });
  assert.deepEqual(parseSkipArgs(['--no-sibling']), { noSibling: true, noEmulator: false });
  assert.deepEqual(parseSkipArgs(['--no-emulator', '--full']), { noSibling: false, noEmulator: true });
  assert.deepEqual(parseSkipArgs(['--no-sibling', '--no-emulator']), { noSibling: true, noEmulator: true });
});

test('parseSkipArgs: neznámý tvar je chyba, ne tiché „nic“', () => {
  for (const bad of ['--no-sibling=1', '--no-siblings', '--no-emulator=true', '--no-emulators']) assert.throws(() => parseSkipArgs([bad]), /neznámý tvar/, bad);
  assert.deepEqual(parseSkipArgs(['--no-retry']), { noSibling: false, noEmulator: false }, 'cizí přepínače se neřeší');
});

test('částečný běh nikdy nepíše ani nečte razítko (stampPolicy)', () => {
  for (const argv of [['--no-sibling'], ['--no-emulator'], ['--no-sibling', '--no-emulator']]) {
    assert.equal(partialRun(parseSkipArgs(argv)), true);
    assert.deepEqual(stampPolicy({ full: true, partial: partialRun(parseSkipArgs(argv)) }), { mode: null, useCache: false }, argv.join(' '));
  }
  assert.equal(partialRun(parseSkipArgs([])), false);
  assert.deepEqual(stampPolicy({ full: true, partial: false }), { mode: 'full', useCache: true });
});

test('needsSiblings: chybějící sourozenec je chyba jen když ho něco ze spuštěného potřebuje', () => {
  const s = (a) => parseSkipArgs(a);
  assert.equal(needsSiblings(s([])), true);
  assert.equal(needsSiblings(s(['--no-sibling'])), true, 'the emulator still needs it');
  assert.equal(needsSiblings(s(['--no-emulator'])), true, 'the sibling checks still need it');
  assert.equal(needsSiblings(s(['--no-sibling', '--no-emulator'])), false);
  assert.equal(needsSiblings(s(['--no-sibling']), true), false, '--docs-only skips the emulator');
});

test('text řádků a sloupce --list', () => {
  assert.match(skipLine('Kontroly přes sourozence', '--no-sibling', 3), /PŘESKOČENO \(--no-sibling: 3 kontrol\)/);
  assert.equal(listSkipped('--no-emulator', 'docs'), '\tdocs\tskipped (--no-emulator)');
});

test('areasLabel: --areas=all (null) nesmí shodit výpis „přeskočeno“ (běh PR testů s all padl na null.join)', () => {
  assert.equal(areasLabel(null), 'all');
  assert.equal(areasLabel(['a', 'b']), 'a,b');
});

/** base/web (project) + base/app (sibling); checks count their runs into files passed through the env. */
function workspace() {
  const base = mkdtempSync(join(tmpdir(), 'skip-'));
  cleanups.push(base);
  const web = join(base, 'web');
  const app = join(base, 'app');
  const home = join(base, 'home');
  for (const d of [web, join(web, 'scripts'), join(web, 'deploy'), app, home]) mkdirSync(d, { recursive: true });
  const id = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
  const git = (cwd, ...a) => execFileSync('git', a, { cwd, env: { ...cleanGateEnv(), ...id }, encoding: 'utf8' }).trim();
  writeFileSync(join(app, 'marker.txt'), 'stub\n');
  writeFileSync(join(web, 'scripts', 'count.mjs'), "import { appendFileSync } from 'node:fs';\nappendFileSync(process.env.SKIP_LOG, process.argv[2]);\n");
  const chk = (name, kind, tag) => ({ name, kind, argv: ['node', 'scripts/count.mjs', tag] });
  writeFileSync(join(web, 'deploy', 'local-checks.json'), JSON.stringify({ schemaVersion: 1, siblings: { APP: { path: '../app', marker: 'marker.txt' } }, checks: [chk('fast', 'fast', 'f'), chk('jest', 'functions-tests', 'j'), chk('sib', 'sibling', 's'), chk('emu', 'emulator', 'e')] }));
  writeFileSync(join(web, 'teamwain.config.json'), JSON.stringify({ schemaVersion: 1, project: { repo: 'acme/demo', defaultBranch: 'main' } }));
  writeFileSync(join(web, 'package.json'), '{"name":"w"}');
  for (const d of [web, app]) { git(d, 'init', '-q', '-b', 'main'); git(d, 'add', '-A'); git(d, 'commit', '-q', '-m', 'init'); }
  const log = join(base, 'runs.log');
  writeFileSync(log, '');
  const run = (args) => {
    const r = spawnSync(process.execPath, [CLI, '--full', ...args], { cwd: web, env: { ...cleanGateEnv(), ...id, TEAMWAIN_PROJECT_ROOT: web, SKIP_LOG: log, HOME: home, APPDATA: home, USERPROFILE: home }, encoding: 'utf8' });
    return { code: r.status, out: r.stdout + r.stderr, ran: () => [...new Set(readFileSync(log, 'utf8'))].sort().join('') };
  };
  return { web, app, run, log, tree: () => git(web, 'rev-parse', 'HEAD^{tree}') };
}

describe('check:full --no-sibling --no-emulator (DLUH-102)', () => {
  for (const mode of [[], ['--parallel']]) {
    test(`bez sourozence a s oběma přepínači běh projde, emulátor neběží, razítko nevznikne ${mode.join(' ')}`, () => {
      const w = workspace();
      rmSync(w.app, { recursive: true, force: true });
      const without = w.run(mode);
      assert.notEqual(without.code, 0, 'counter-test: without the switches a missing sibling fails the run');
      writeFileSync(w.log, '');
      const r = w.run([...mode, '--no-sibling', '--no-emulator']);
      assert.equal(r.code, 0, r.out);
      assert.match(r.out, /PŘESKOČENO \(--no-sibling: \d+ kontrol\)/);
      assert.match(r.out, /PŘESKOČENO \(--no-emulator: \d+ kontrol\)/);
      assert.equal(r.ran(), 'fj', 'only the fast and functions-tests checks ran');
      assert.ok(!existsSync(join(stampDir(w.web), w.tree())), 'a partial run must not write a stamp');
    });
  }

  test('částečný běh razítko ani nečte (platné razítko z plného běhu ho nepřeskočí)', () => {
    const w = workspace();
    assert.equal(w.run([]).code, 0);
    writeFileSync(w.log, '');
    const r = w.run(['--no-sibling', '--no-emulator']);
    assert.equal(r.code, 0, r.out);
    assert.equal(r.ran(), 'fj', 'the checks had to run again');
    assert.match(r.out, /částečný běh/);
  });

  test('jen --no-emulator: sourozenec je dál potřeba kvůli jeho kontrolám → bez něj chyba', () => {
    const w = workspace();
    rmSync(w.app, { recursive: true, force: true });
    assert.notEqual(w.run(['--no-emulator']).code, 0);
    assert.match(w.run(['--no-emulator']).out, /Sourozenecké repo nenalezeno/);
  });

  test('--list: sibling / emulator „skipped (--no-…)“ jen s přepínačem; neplatný tvar končí exit 2', () => {
    const w = workspace();
    const list = (args) => w.run(['--list', ...args]);
    const rows = list(['--no-sibling', '--no-emulator']).out.trim().split('\n').map((l) => l.split('\t'));
    assert.ok(rows.find((x) => x[0] === 'sibling')[3].startsWith('skipped (--no-sibling)'));
    assert.ok(rows.find((x) => x[0] === 'emulator')[3].startsWith('skipped (--no-emulator)'));
    assert.equal(list(['--no-sibling=1']).code, 2);
  });
});

// ── #1298: security checks are not retried ───────────────────────────────────────────────────────────────────────────────────────────────────
const seq = (...codes) => { let i = 0; const calls = { n: 0 }; return { calls, exec: async () => { calls.n++; return { code: codes[Math.min(i++, codes.length - 1)], out: `běh ${i}` }; } }; };

test('bezpečnostní kontroly (vč. sebetestů) se neopakují, ostatní ano', async () => {
  assert.deepEqual(NO_RETRY_PREFIXES, ['endpoint-auth-scan', 'secret-scan', 'semgrep-run', 'deps-audit']);
  for (const name of ['secret-scan', 'secret-scan (sebetest)', 'endpoint-auth-scan (sebetest)', 'endpoint-auth-scan', 'semgrep-run', 'semgrep-run (sebetest)', 'deps-audit (sebetest)']) {
    const s = seq(1, 0);
    const r = await runWithRetry({ name, exec: s.exec, max: 1 });
    assert.equal(s.calls.n, 1, name);
    assert.equal(r.code, 1, name);
  }
  const s = seq(1, 0);
  assert.equal((await runWithRetry({ name: 'admin vitest', exec: s.exec, max: 1 })).code, 0);
  assert.equal(s.calls.n, 2);
});

test('deps-audit: nález = bez opakování; jen „audit NEPROBĚHL“ (síť) = jedno opakování', () => {
  const finding = '❌ deps-audit: 2 nálezů high/critical, 0 složek bez výsledku';
  const network = '❌ deps-audit: 0 nálezů high/critical, 1 složek bez výsledku (v závazném běhu je i „přeskočeno“ červená)';
  assert.equal(shouldRetry({ name: 'deps-audit', code: 1, attempt: 0, max: 1, out: finding }), false);
  assert.equal(shouldRetry({ name: 'deps-audit', code: 1, attempt: 0, max: 1, out: '' }), false);
  assert.equal(shouldRetry({ name: 'deps-audit', code: 1, attempt: 0, max: 1, out: network }), true);
  assert.equal(shouldRetry({ name: 'deps-audit', code: 1, attempt: 1, max: 1, out: network }), false);
  assert.equal(shouldRetry({ name: 'deps-audit (sebetest)', code: 1, attempt: 0, max: 1, out: network }), false);
  assert.equal(shouldRetry({ name: 'deps-audit', code: 1, attempt: 0, max: 1, out: `${finding}\n  advisory: foo: 0 nálezů high/critical, 1 složek bez výsledku` }), false);
});
