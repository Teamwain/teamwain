// Port of <upstream> scripts/lib/__tests__/trustedGate.test.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md), scenarios (a)-(d), generalised:
// upstream has the check list in the runner copied from master, teamwain has it in the project's checks file, so the "trusted copy" is the project data of the default
// branch (TEAMWAIN_PROJECT_ROOT) and the PR tree is only `--root`. Review of PR #84, O1: a PR that replaces the check list by `true` must not get a green gate.
// Temp dirs only, no network. `--run-as` (upstream gateRunAs.test.mjs) is covered by run-as.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GATE_SHELL_UNSET, GATE_STRIPPED_ENV, gateEnv, parseGateArgs } from '../lib/gate-mode.mjs';
import { mergeEnv, runCheck, setGateRun } from '../run.mjs';

const LOCAL = fileURLToPath(new URL('../bin/local-checks.mjs', import.meta.url));
const FAIL = ['node', '-e', 'process.exit(7)'];

function cleanEnv() {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (/^(GIT_|GITHUB_|ACTIONS_|RUNNER_)/.test(k) || ['FORCE_FULL', 'SKIP_FULL', 'NOMERGE'].includes(k)) delete env[k];
  return env;
}
const checksFile = (checks) => JSON.stringify({ schemaVersion: 1, checks }, null, 2);
function project(dir, checks) {
  mkdirSync(join(dir, 'deploy'), { recursive: true });
  writeFileSync(join(dir, 'teamwain.config.json'), JSON.stringify({ schemaVersion: 1, project: { repo: 'acme/demo', defaultBranch: 'main', timezone: 'UTC' }, trust: { actors: ['a'] }, adapters: { deploy: 'none', approve: 'none', notify: 'console' } }));
  writeFileSync(join(dir, 'deploy', 'local-checks.json'), checksFile(checks));
  return dir;
}
const gate = (trusted, pr, extra = []) => spawnSync(process.execPath, [LOCAL, '--full', '--gate', '--root', pr, ...extra], { encoding: 'utf8', env: { ...cleanEnv(), TEAMWAIN_PROJECT_ROOT: trusted }, timeout: 120_000 });

// parity: (a) podvržený runner a check:full ve stromu PR: runner z kopie skončí ≠ 0 a podvržený runner se nespustí
test('(a) O1: PR replaces the check list by `true` -> the gate runs the list of the TRUSTED copy (and fails); a PR-chosen list never runs', () => {
  const base = mkdtempSync(join(tmpdir(), 'trusted-gate-a-'));
  try {
    const marker = join(base, 'pr-list-ran');
    const trusted = project(join(base, 'trusted'), [{ name: 'TRUSTED_CHECK', kind: 'fast', argv: FAIL }]);
    const pr = project(join(base, 'pr'), [{ name: 'PR_CHECK', kind: 'fast', argv: ['node', '-e', `require('fs').writeFileSync(${JSON.stringify(marker)},'x')`] }]);
    const r = gate(trusted, pr);
    const out = r.stdout + r.stderr;
    assert.notEqual(r.status, 0, out);
    assert.match(out, /TRUSTED_CHECK/);
    assert.doesNotMatch(out, /PR_CHECK/);
    assert.ok(!existsSync(marker), 'the check list of the PR must not run');
    assert.match(out, /check:full --gate: kontroly nad .*pr/);
    // Counter-test: without gate mode the PR's own list wins (this is exactly the hole that was closed).
    const open = spawnSync(process.execPath, [LOCAL, '--full'], { encoding: 'utf8', env: { ...cleanEnv(), TEAMWAIN_PROJECT_ROOT: pr }, cwd: pr, timeout: 120_000 });
    assert.equal(open.status, 0, open.stdout + open.stderr);
    assert.ok(existsSync(marker), 'counter-test: the PR list passes without --gate');
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test('(a2) O1: checks of the trusted list run inside --root (the PR checkout), a green trusted list passes', () => {
  const base = mkdtempSync(join(tmpdir(), 'trusted-gate-a2-'));
  try {
    const trusted = project(join(base, 'trusted'), [{ name: 'IN_PR_TREE', kind: 'fast', argv: ['node', '-e', "process.exit(require('fs').existsSync('pr-file.txt') ? 0 : 3)"] }]);
    const pr = project(join(base, 'pr'), [{ name: 'X', kind: 'fast', argv: FAIL }]);
    writeFileSync(join(pr, 'pr-file.txt'), 'x');
    const r = gate(trusted, pr);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /IN_PR_TREE/);
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test('(a3) O1 fail closed: the trusted root equal to --root (the PR chooses the list) is refused with exit 2, also through a symlink', () => {
  const base = mkdtempSync(join(tmpdir(), 'trusted-gate-a3-'));
  try {
    const pr = project(join(base, 'pr'), [{ name: 'PR_CHECK', kind: 'fast', argv: ['node', '-e', '0'] }]);
    const same = gate(pr, pr);
    assert.equal(same.status, 2, same.stdout + same.stderr);
    assert.match(same.stderr, /důvěryhodné kopie/);
    assert.doesNotMatch(same.stdout, /PR_CHECK/);
    const missing = gate(join(base, 'neni'), pr);
    assert.equal(missing.status, 2, 'a missing trusted copy is an error, never "no checks"');
  } finally { rmSync(base, { recursive: true, force: true }); }
});

// parity: (b) podvržené razítko v .git/check-full-pass stromu PR: --gate ho nečte (žádné „přeskakuji“) a nic nezapíše
test('(b) stamps: --gate neither reads nor writes them (forged stamp of the PR tree does not skip the checks)', () => {
  const base = mkdtempSync(join(tmpdir(), 'trusted-gate-b-'));
  try {
    const trusted = project(join(base, 'trusted'), [{ name: 'TRUSTED_CHECK', kind: 'fast', argv: FAIL }]);
    const pr = project(join(base, 'pr'), [{ name: 'X', kind: 'fast', argv: ['node', '-e', '0'] }]);
    const git = (...a) => { const r = spawnSync('git', a, { cwd: pr, encoding: 'utf8', env: cleanEnv() }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
    git('init', '-q'); git('config', 'user.name', 't'); git('config', 'user.email', 't@t'); git('add', '-A'); git('commit', '-q', '-m', 'pr');
    const tree = git('rev-parse', 'HEAD^{tree}');
    const stamps = join(pr, '.git', 'check-full-pass');
    mkdirSync(stamps, { recursive: true });
    for (const name of [tree, `${tree}.docs`]) writeFileSync(join(stamps, name), JSON.stringify({ tree, time: new Date().toISOString(), scripts: 'x', mode: 'full', mac: 'a'.repeat(64) }));
    const before = readdirSync(stamps).sort();
    const r = gate(trusted, pr);
    const out = r.stdout + r.stderr;
    assert.notEqual(r.status, 0, out);
    assert.doesNotMatch(out, /přeskakuji|cache nesedí|FORCE_FULL/);
    assert.doesNotMatch(out, /razítko[^\n]*zapsáno/);
    assert.match(out, /── Rychlé kontroly ──/);
    assert.deepEqual(readdirSync(stamps).sort(), before, 'the stamp directory is unchanged');
    const green = project(join(base, 'trusted-green'), [{ name: 'OK', kind: 'fast', argv: ['node', '-e', '0'] }]);
    const g = gate(green, pr);
    assert.equal(g.status, 0, g.stdout + g.stderr);
    assert.deepEqual(readdirSync(stamps).sort(), before, 'a green gate writes no stamp either');
  } finally { rmSync(base, { recursive: true, force: true }); }
});

// parity: (c) parseGateArgs: neplatné kombinace jsou chyba, integrace skončí exit 2
test('(c) parseGateArgs: invalid combinations are errors (integration exit 2); --run-as only with --gate (T4d)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'trusted-gate-c-'));
  try {
    assert.deepEqual(parseGateArgs(['--full']), { gate: false, root: null });
    assert.deepEqual(parseGateArgs(['--full', '--gate', '--root', dir]), { gate: true, root: dir });
    assert.deepEqual(parseGateArgs(['--gate', `--root=${dir}`, '--docs-only', '--retry-failed']), { gate: true, root: dir });
    assert.deepEqual(parseGateArgs(['--gate', '--root', dir, '--run-as=gateuser']), { gate: true, root: dir, runAs: 'gateuser' });
    const bad = [
      ['--gate', '--root', 'relativni'], ['--gate', '--root', join(dir, 'neni')], ['--root', dir], ['--gate'],
      ['--gate', '--root', dir, '--areas=web'], ['--gate', '--root', dir, '--verify-stamp'], ['--gate', '--root', dir, '--list'],
      ['--gate', '--root'], ['--gate', '--root', '--full'], ['--gate', '--root', dir, '--run-as=root'], ['--run-as=pmgate'],
    ];
    for (const argv of bad) assert.throws(() => parseGateArgs(argv), Error, argv.join(' '));
    for (const argv of bad.slice(0, 7)) {
      const r = spawnSync(process.execPath, [LOCAL, '--full', ...argv], { encoding: 'utf8', env: { ...cleanEnv(), TEAMWAIN_PROJECT_ROOT: dir }, timeout: 60_000 });
      assert.equal(r.status, 2, `${argv.join(' ')}: ${r.stdout}${r.stderr}`);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// parity: (d) gateEnv odstraní soubory příkazů a URL Actions, ostatní nechá; podproces run() v režimu brány je nevidí
test('(d) gateEnv strips command files and Actions URLs, keeps the rest; a check subprocess in gate mode does not see them', async () => {
  const input = { GITHUB_ACTIONS: 'true', PATH: '/usr/bin', NODE_OPTIONS: '--max-old-space-size=1', ACTIONS_FOO_URL: 'http://x' };
  for (const k of GATE_STRIPPED_ENV) input[k] = `/tmp/${k}`;
  const out = gateEnv(input);
  for (const k of [...GATE_STRIPPED_ENV, 'ACTIONS_FOO_URL']) assert.ok(!(k in out), k);
  assert.deepEqual([out.GITHUB_ACTIONS, out.PATH], ['true', '/usr/bin']);
  assert.ok('GITHUB_ENV' in input, 'the input is not mutated');
  for (const k of GATE_SHELL_UNSET) assert.ok(GATE_STRIPPED_ENV.includes(k), `${k} missing in GATE_STRIPPED_ENV`);
  assert.deepEqual([...GATE_SHELL_UNSET].sort(), ['BASH_ENV', 'ENV', 'LD_LIBRARY_PATH', 'LD_PRELOAD', 'NODE_OPTIONS']);
  assert.equal(mergeEnv(out, { NODE_OPTIONS: { append: '--max-old-space-size=4096' } }).NODE_OPTIONS, '--max-old-space-size=4096');

  const dir = mkdtempSync(join(tmpdir(), 'trusted-gate-d-'));
  const saved = Object.fromEntries(GATE_STRIPPED_ENV.map((k) => [k, process.env[k]]));
  const check = { name: 'ENV', kind: 'fast', argv: ['node', '-e', 'process.stdout.write(JSON.stringify(Object.keys(process.env)))'] };
  try {
    // LD_PRELOAD pointing to a missing file would break the child itself; it is covered by the list assertions above.
    const live = GATE_STRIPPED_ENV.filter((k) => k !== 'LD_PRELOAD');
    for (const k of live) process.env[k] = join(dir, k);
    const open = await runCheck(dir, check);
    assert.ok(JSON.parse(open.out).includes('GITHUB_ENV'), 'counter-test: without gate mode the subprocess sees GITHUB_ENV');
    setGateRun(true);
    const r = await runCheck(dir, check);
    assert.equal(r.code, 0, r.out);
    for (const k of live) assert.ok(!JSON.parse(r.out).includes(k), `the subprocess sees ${k}`);
  } finally {
    setGateRun(false);
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    rmSync(dir, { recursive: true, force: true });
  }
});

test('resolve sanity: LOCAL points at the CLI', () => assert.ok(existsSync(resolve(LOCAL))));

// Port fix (review PR #84, round 2): teamwain tools used as checks resolve the project through TEAMWAIN_PROJECT_ROOT — in gate mode it must be the PR tree.
test('(g) round 2: a check in gate mode sees TEAMWAIN_PROJECT_ROOT = --root (PR tree), not the trusted copy', () => {
  const base = mkdtempSync(join(tmpdir(), 'trusted-gate-g-'));
  try {
    const pr = project(join(base, 'pr'), []);
    const probe = `if (require('fs').realpathSync(process.env.TEAMWAIN_PROJECT_ROOT) !== require('fs').realpathSync(${JSON.stringify(pr)})) process.exit(9)`;
    const trusted = project(join(base, 'trusted'), [{ name: 'ROOT_PROBE', kind: 'fast', argv: ['node', '-e', probe] }]);
    const r = gate(trusted, pr);
    assert.equal(r.status, 0, r.stdout + r.stderr);
  } finally { rmSync(base, { recursive: true, force: true }); }
});
