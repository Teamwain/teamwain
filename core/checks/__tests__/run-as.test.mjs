// Port of <upstream> scripts/lib/__tests__/gateRunAs.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md), scenarios (a)-(g) (T4d).
// `local-checks --gate --run-as=<U>`: EVERY check goes through `sudo -n -u <U> -- /usr/bin/env -i ...`, the probe runs before the first check (failure = exit 2,
// no check), the environment has no tokens, no Actions command files and no original HOME. A FAKE `sudo` in a temp dir (absolute PATH): it logs its arguments and runs
// the command (the probe `/usr/bin/id -u` returns a fake uid). No network, no sudo rules, no second user needed; (f) uses the real `sudo -u nobody` only where it passes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RUN_AS_SH, parseRunAs, probeRunAs, runAsArgv, runAsDirs, runAsEnv } from '../lib/run-as.mjs';
import { parseGateArgs } from '../lib/gate-mode.mjs';
import { runCheck, setGateRun, setRunAs } from '../run.mjs';

const LOCAL = fileURLToPath(new URL('../bin/local-checks.mjs', import.meta.url));
const FAKE_UID = '4242';

function cleanEnv() {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (/^(GIT_|GITHUB_|ACTIONS_|RUNNER_)/.test(k) || ['FORCE_FULL', 'SKIP_FULL', 'NOMERGE'].includes(k)) delete env[k];
  return env;
}

/** Base dir with a fake `bin/sudo`, `root/` (the tree of "the clone of <U>") and the call log. `fail` = the probe fails. */
function fakeSudo({ fail = false } = {}) {
  const base = mkdtempSync(join(tmpdir(), 'gate-run-as-'));
  const bin = join(base, 'bin'); const root = join(base, 'root'); const log = join(base, 'sudo.log');
  mkdirSync(bin); mkdirSync(root);
  if (fail) writeFileSync(join(base, 'fail'), '');
  writeFileSync(join(bin, 'sudo'), `#!/bin/sh
printf '%s\\n' "$*" >> "${log}"
[ -e "${join(base, 'fail')}" ] && { echo "sudo: a password is required" >&2; exit 1; }
[ "$1 $2 $4" = "-n -u --" ] || exit 64
shift 4
case "$*" in *" /usr/bin/id -u") echo ${FAKE_UID}; exit 0 ;; esac
exec "$@"
`);
  chmodSync(join(bin, 'sudo'), 0o755);
  const calls = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : []);
  return { base, bin, root, calls, done: () => rmSync(base, { recursive: true, force: true }) };
}

/** Temporarily sets process variables (undefined = delete); returns the restore function. */
function withEnv(vars) {
  const saved = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  for (const [k, v] of Object.entries(vars)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  return () => { for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } };
}
const check = (argv, env) => ({ name: 'x', kind: 'fast', argv, ...(env ? { env } : {}) });

// parity: (a) parseGateArgs --run-as: jen s --gate, platné jméno, ne root; integrace exit 2
test('(a) parseGateArgs --run-as: only with --gate, a valid name, not root; integration exit 2', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gate-run-as-a-'));
  try {
    assert.deepEqual(parseGateArgs(['--gate', '--root', dir, '--run-as=gateuser']), { gate: true, root: dir, runAs: 'gateuser' });
    assert.deepEqual(parseGateArgs(['--gate', '--root', dir]), { gate: true, root: dir }, 'without --run-as the shape is unchanged');
    assert.equal(parseRunAs(['--full']), null);
    const bad = [['--run-as=gateuser'], ['--gate', '--root', dir, '--run-as=root'], ['--gate', '--root', dir, '--run-as=a/b'],
      ['--gate', '--root', dir, '--run-as=a b'], ['--gate', '--root', dir, '--run-as'], ['--gate', '--root', dir, '--run-as='],
      ['--gate', '--root', dir, '--run-as=Gateuser'], ['--gate', '--root', dir, '--run-as=a', '--run-as=b']];
    for (const argv of bad) assert.throws(() => parseGateArgs(argv), Error, argv.join(' '));
    for (const argv of bad.slice(0, 4)) {
      const r = spawnSync(process.execPath, [LOCAL, '--full', ...argv], { encoding: 'utf8', env: { ...cleanEnv(), TEAMWAIN_PROJECT_ROOT: dir }, timeout: 60_000 });
      assert.equal(r.status, 2, `${argv.join(' ')}: ${r.stdout}${r.stderr}`);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// parity: (b) runAsArgv / runAsEnv: sudo -n -u <U> -- /usr/bin/env -i, HOME a TMPDIR v klonu <U>, PATH absolutní, bez cest k přihlášením
test('(b) runAsArgv / runAsEnv: sudo -n -u <U> -- /usr/bin/env -i, HOME and TMPDIR in the clone of <U>, absolute PATH, no login paths', () => {
  const root = join(tmpdir(), 'sb', 'project');
  const env = runAsEnv({ PATH: '.:/usr/bin:node_modules/.bin', HOME: '/Users/caller', GH_CONFIG_DIR: '/Users/caller/.config/gh', LANG: 'C' }, { user: 'gateuser', root, slot: 3 });
  const { home, tmp } = runAsDirs(root, 3);
  assert.equal(env.HOME, home);
  assert.ok(home.startsWith(join(tmpdir(), 'sb', '.gate-run')), home);
  assert.deepEqual([env.TMPDIR, env.PATH, env.USER, env.LANG, 'GH_CONFIG_DIR' in env], [tmp, '/usr/bin', 'gateuser', 'C', false]);
  const [file, argv] = runAsArgv('gateuser', { A: '1', 'BAD-KEY': 'x' }, 'npm', ['run', 'x']);
  assert.equal(file, 'sudo');
  assert.deepEqual(argv, ['-n', '-u', 'gateuser', '--', '/usr/bin/env', '-i', 'A=1', '/bin/sh', '-c', RUN_AS_SH, 'sh', 'npm', 'run', 'x']);
  assert.throws(() => runAsArgv('root', {}, 'npm', []));
  assert.throws(() => runAsArgv('gateuser', {}, 'A=B', []), /obsahuje/);
});

// parity: (c) sonda: uid 0, uid runneru, nečíselný výstup nebo selhání sudo → ok: false
test('(c) probe: uid 0, the uid of the runner, non-numeric output or a failed sudo -> ok: false', () => {
  const stub = (status, stdout) => () => ({ status, stdout, stderr: 'x' });
  assert.equal(probeRunAs('gateuser', { spawnFn: stub(0, '1005\n'), ownUid: 1004 }).ok, true);
  for (const [s, o] of [[0, '0'], [0, '1004'], [0, 'uid=1'], [1, '']]) assert.equal(probeRunAs('gateuser', { spawnFn: stub(s, o), ownUid: 1004 }).ok, false, `${s} ${o}`);
});

// parity: (d) s --run-as jde KAŽDÁ kontrola (npm, node -e, node --test) přes sudo; podproces bez *_TOKEN, GITHUB_ENV a původního HOME
test('(d) with --run-as EVERY check (npm, node -e, node --test) goes through sudo; the subprocess has no *_TOKEN, no GITHUB_ENV and no original HOME', async () => {
  const s = fakeSudo();
  const restore = withEnv({ PATH: `${s.bin}:${process.env.PATH}`, GH_TOKEN: 'secret', GITHUB_ENV: join(s.base, 'genv'), DOCS_VERIFY_TOKEN: 'secret' });
  const origHome = process.env.HOME;
  try {
    setGateRun(true);
    assert.deepEqual(setRunAs('gateuser', s.root), { ok: true, uid: Number(FAKE_UID) });
    writeFileSync(join(s.root, 'env.test.mjs'), "import { test } from 'node:test';\ntest('x', () => {});\n");
    const dump = 'process.stdout.write(JSON.stringify({ keys: Object.keys(process.env), home: process.env.HOME, tmp: process.env.TMPDIR, cwd: process.cwd() }))';
    const r1 = await runCheck(s.root, check(['node', '-e', dump]));
    assert.equal(r1.code, 0, r1.out);
    const r2 = await runCheck(s.root, check(['npm', '--version']));
    assert.equal(r2.code, 0, r2.out);
    const r3 = await runCheck(s.root, check(['node', '--test', 'env.test.mjs']));
    assert.equal(r3.code, 0, r3.out);
    const calls = s.calls();
    assert.equal(calls.length, 4, calls.join('\n'));
    assert.match(calls[0], /^-n -u gateuser -- \/usr\/bin\/env -i PATH=\S+ \/usr\/bin\/id -u$/);
    for (const c of calls.slice(1)) assert.match(c, /^-n -u gateuser -- \/usr\/bin\/env -i .* \/bin\/sh -c /, c);
    assert.match(calls[2], /\/bin\/sh -c .* sh npm --version$/);
    assert.match(calls[3], /sh \S+ --test-reporter=tap --test env\.test\.mjs$/);
    const seen = JSON.parse(r1.out);
    for (const k of ['GH_TOKEN', 'GITHUB_ENV', 'DOCS_VERIFY_TOKEN']) assert.ok(!seen.keys.includes(k), `the subprocess sees ${k}`);
    assert.ok(seen.keys.includes('TEAMWAIN_PROJECT_ROOT'), 'teamwain tools keep the project root');
    assert.notEqual(seen.home, origHome);
    assert.ok(seen.home.startsWith(join(s.base, '.gate-run')), seen.home);
    assert.ok(existsSync(seen.tmp), 'TMPDIR was created by the wrapper under <U>');
    assert.equal(resolve(seen.cwd), resolve(s.root));
  } finally {
    writeFileSync(join(s.base, 'fail'), '');
    assert.equal(setRunAs('gateuser', s.root).ok, false, 'cleanup: a failed probe removes the wrapper');
    setGateRun(false);
    restore(); s.done();
  }
});

// parity: (g) allowlist: *_API_KEY / *_SECRET / *_PASSWORD volajícího se neobjeví v argv sudo ani v prostředí podprocesu; extraEnv kontroly ano
test('(g) allowlist: *_API_KEY / *_SECRET / *_PASSWORD / GITHUB_PAT of the caller are in neither the sudo argv nor the subprocess; the extra env of the check is', async () => {
  const s = fakeSudo();
  const restore = withEnv({ PATH: `${s.bin}:${process.env.PATH}`, FOO_API_KEY: 'sekret-123', BAR_SECRET: 'sekret-123', X_PASSWORD: 'sekret-123', GITHUB_PAT: 'sekret-123', LANG: 'C' });
  try {
    setGateRun(true);
    assert.equal(setRunAs('gateuser', s.root).ok, true);
    const dump = 'process.stdout.write(JSON.stringify(process.env))';
    const r = await runCheck(s.root, check(['node', '-e', dump], { NODE_OPTIONS: '--max-old-space-size=512', CUSTOM_CHECK_VAR: 'ok' }));
    assert.equal(r.code, 0, r.out);
    const seen = JSON.parse(r.out);
    assert.equal(seen.NODE_OPTIONS, '--max-old-space-size=512');
    assert.equal(seen.CUSTOM_CHECK_VAR, 'ok');
    assert.equal(seen.LANG, 'C');
    for (const k of ['FOO_API_KEY', 'BAR_SECRET', 'X_PASSWORD', 'GITHUB_PAT']) assert.ok(!(k in seen), `the subprocess sees ${k}`);
    assert.ok(!s.calls().join('\n').includes('sekret-123'), 'a secret value in the sudo argv');
  } finally {
    writeFileSync(join(s.base, 'fail'), '');
    setRunAs('gateuser', s.root);
    setGateRun(false);
    restore(); s.done();
  }
});

// parity: (e) sonda selže → runner exit 2 a žádná kontrola se nespustí (jediné volání sudo = sonda)
test('(e) the probe fails -> the runner exits 2 and no check runs (the only sudo call = the probe)', () => {
  const s = fakeSudo({ fail: true });
  const proj = mkdtempSync(join(tmpdir(), 'gate-run-as-e-'));
  try {
    mkdirSync(join(proj, 'deploy'));
    writeFileSync(join(proj, 'teamwain.config.json'), JSON.stringify({ schemaVersion: 1, project: { repo: 'acme/demo', defaultBranch: 'main', timezone: 'UTC' }, trust: { actors: ['a'] }, adapters: { deploy: 'none', approve: 'none', notify: 'console' } }));
    writeFileSync(join(proj, 'deploy', 'local-checks.json'), JSON.stringify({ schemaVersion: 1, checks: [{ name: 'ok', kind: 'fast', argv: ['node', '-e', '0'] }] }));
    const env = { ...cleanEnv(), PATH: `${s.bin}:${process.env.PATH}`, TEAMWAIN_PROJECT_ROOT: proj };
    const r = spawnSync(process.execPath, [LOCAL, '--full', '--gate', '--root', s.root, '--run-as=gateuser'], { encoding: 'utf8', env, timeout: 60_000 });
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stderr, /žádná kontrola se nespustí/);
    assert.doesNotMatch(r.stdout, /── /, 'no block of checks');
    assert.equal(s.calls().length, 1, s.calls().join('\n'));
  } finally { s.done(); rmSync(proj, { recursive: true, force: true }); }
});

const realSudo = process.platform !== 'win32' && process.getuid?.() !== 65534
  && spawnSync('sudo', ['-n', '-u', 'nobody', 'true'], { stdio: 'ignore' }).status === 0;

// parity: (f) skutečné sudo -u nobody: podproces kontroly běží pod jiným uid než test
test('(f) real sudo -u nobody: the subprocess of a check runs under another uid than the test', { skip: realSudo ? false : 'sudo -n -u nobody true does not pass here (not root / sudoers)' }, async () => {
  const base = mkdtempSync(join(tmpdir(), 'gate-run-as-f-'));
  const root = join(base, 'root');
  try {
    mkdirSync(root); chmodSync(base, 0o777); chmodSync(root, 0o755);
    setGateRun(true);
    assert.equal(setRunAs('nobody', root).ok, true);
    const r = await runCheck(root, check(['node', '-e', 'process.stdout.write(String(process.getuid()))']));
    assert.equal(r.code, 0, r.out);
    assert.notEqual(Number(r.out), process.getuid());
  } finally {
    setRunAs('nobody', root, { spawnFn: () => ({ status: 1, stdout: '', stderr: '' }) });
    setGateRun(false);
    // the wrapper created `.gate-run` as <U> (mode 0700): remove it as <U>, otherwise the caller cannot clean the temp dir
    spawnSync('sudo', ['-n', '-u', 'nobody', '--', '/bin/rm', '-rf', join(base, '.gate-run')], { stdio: 'ignore' });
    rmSync(base, { recursive: true, force: true });
  }
});
