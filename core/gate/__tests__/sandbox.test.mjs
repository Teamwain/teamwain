// Port of <upstream> scripts/ops/__tests__/merge-pr-sandbox.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md), scenarios (a)-(g) (T4d).
// DLUH-163B (#1288): with the isolation configured, merge-pr runs PR code only as <U> in a separate clone (core/gate/sandbox.mjs) and after the runner started it runs no git
// in the clone of <U>; a failed isolation = nothing is pushed or merged. NO real sudo and NO write to /etc: FAKE `sudo` / `getent` / `pgrep` / `npm` in a temp dir put on
// PATH, a real git over temp repos, the configuration file in a temp dir with the owner = the current uid (injected through the `isolation` option, the way every other
// dependency of merge-pr is injected). The runner and the checks are the REAL CLI (local-checks --gate --run-as) through the fake sudo.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GATE_RUN_AS_FILE, GATE_RUN_AS_OWNER_UID, createGateSandbox, isolationConfigured, planSandbox, readGateConf } from '../sandbox.mjs';
import { cleanups, commitAll, fakeGh, git, merged, run, workspace } from '../../merge/__tests__/merge-pr-helpers.mjs';

after(() => { for (const d of cleanups) rmSync(d, { recursive: true, force: true }); });
const realGit = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

/** Temp world: `uhome` (the home of <U>), fake tools in `bin` (put first on PATH while `use()` is active), the call log, the conf file. */
function world({ conf = 'gateuser\n', confMode = 0o644 } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'gate-sandbox-'));
  cleanups.push(dir);
  const uhome = join(dir, 'uhome'); const bin = join(dir, 'bin'); const log = join(dir, 'calls.log'); const confFile = join(dir, 'run-as');
  mkdirSync(uhome); mkdirSync(bin);
  if (conf !== null) { writeFileSync(confFile, conf); chmodSync(confFile, confMode); }
  const tool = (name, body) => { writeFileSync(join(bin, name), body); chmodSync(join(bin, name), 0o755); };
  tool('getent', `#!/bin/sh\n[ "$1 $2" = "passwd gateuser" ] && echo "gateuser:x:999:999::${uhome}:/usr/sbin/nologin" || exit 2\n`);
  tool('pgrep', `#!/bin/sh\n[ -e "${join(dir, 'procs')}" ] && exit 0\nexit 1\n`);
  tool('npm', `#!/bin/sh\necho "npm $*" >> "${log}"\n[ -e "${join(dir, 'npm-fail')}" ] && exit 1\nexit 0\n`);
  tool('sudo', `#!/bin/sh
echo "sudo $*" >> "${log}"
[ -e "${join(dir, 'sudo-fail')}" ] && { echo "sudo: a password is required" >&2; exit 1; }
[ "$1 $2 $3 $4" = "-n -u gateuser --" ] || exit 64
shift 4
case "$*" in *" /usr/bin/id -u") echo 4242; exit 0 ;; esac
exec "$@"
`);
  // `git` wrapper: logs the cwd and the arguments of every call; with `fake-tree` the tree of the clone of <U> differs.
  tool('git', `#!/bin/sh
echo "git cwd=$PWD hooks=\${GIT_CONFIG_KEY_0:-}=\${GIT_CONFIG_VALUE_0:-} $*" >> "${log}"
if [ -e "${join(dir, 'fake-tree')}" ]; then case "$*" in *"${uhome}"*"rev-parse HEAD^{tree}") echo 0000000000000000000000000000000000000000; exit 0 ;; esac; fi
exec "${realGit}" "$@"
`);
  const saved = { PATH: process.env.PATH };
  const use = () => { process.env.PATH = `${bin}:${saved.PATH}`; };
  const release = () => { process.env.PATH = saved.PATH; };
  const mark = (name) => writeFileSync(join(dir, name), '');
  const calls = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : []);
  const sandboxes = () => readdirSync(uhome).filter((f) => f.startsWith('gate.'));
  const isolation = { confFile, ownerUid: process.getuid() };
  return { dir, uhome, confFile, isolation, use, release, mark, calls, sandboxes };
}

const sandboxOpts = (w, ws, extra = {}) => ({ user: 'gateuser', repo: ws.web, log: join(w.dir, 'npm.log'), defaultBranch: 'main', plan: { trees: ['.'], siblings: [] }, tmp: w.dir, ...extra });
const isLinux = process.platform === 'linux';

describe('readGateConf (the file that switches the isolation on)', () => {
  // parity: (e) neplatná konfigurace (root, víc řádků, zápis pro ostatní) → exit 14 bez runneru
  test('(e) a regular root-owned one-line file with a valid user passes; root, the current user, two lines, an empty file, a group-writable file and a symlink are refused', () => {
    const ok = world();
    assert.equal(isolationConfigured(ok.confFile), true);
    assert.equal(readGateConf(ok.confFile, process.getuid(), 'someone-else'), 'gateuser');
    for (const [conf, mode, self] of [['root\n', 0o644], ['gateuser\nx\n', 0o644], ['', 0o644], ['gateuser\n', 0o666], ['gate user\n', 0o644], ['Gateuser\n', 0o644], ['gateuser\n', 0o644, 'gateuser']]) {
      const w = world({ conf, confMode: mode });
      assert.throws(() => readGateConf(w.confFile, process.getuid(), self ?? 'someone-else'), Error, JSON.stringify({ conf, mode }));
    }
    assert.throws(() => readGateConf(ok.confFile, process.getuid() + 1, 'x'), /nepatří uid/, 'wrong owner');
    const link = join(ok.dir, 'link');
    symlinkSync(ok.confFile, link);
    assert.equal(isolationConfigured(link), true);
    assert.throws(() => readGateConf(link, process.getuid(), 'x'), /není obyčejný soubor/);
    assert.equal(isolationConfigured(join(ok.dir, 'missing')), false);
    assert.throws(() => readGateConf(join(ok.dir, 'missing'), process.getuid(), 'x'));
  });

  // parity: (0) merge-pr.sh má cestu konfigurace a vlastníka jako konstanty (každou právě jednou) — náhrada v kopii je jediný šev testu
  test('the path is a constant owned by root; nothing in the environment changes it', () => {
    assert.equal(GATE_RUN_AS_OWNER_UID, 0);
    assert.match(GATE_RUN_AS_FILE, /^\/etc\/[a-z-]+\/run-as$/);
    const src = readFileSync(new URL('../sandbox.mjs', import.meta.url), 'utf8') + readFileSync(new URL('../../merge/merge-pr.mjs', import.meta.url), 'utf8');
    assert.doesNotMatch(src, /process\.env\.[A-Z_]*(GATE|ISOLAT|RUN_AS)/, 'no variable switches the isolation');
  });
});

describe('createGateSandbox: a separate clone for <U>', { skip: !isLinux }, () => {
  // parity: (a) konfigurace existuje → runner dostane --root v klonu <U> a --run-as; po startu runneru žádný git v klonu <U>; klon uklizen
  test('(a) the clone has the tree of the PR, the tree is verified as <U> BEFORE npm ci; npm ci per tree with --ignore-scripts; cleanup as <U>', () => {
    const w = world(); const ws = workspace(); w.use();
    try {
      const b = createGateSandbox(sandboxOpts(w, ws, { plan: { trees: ['.', 'sub'], siblings: [] } }));
      assert.equal(b.ok, true, b.why);
      assert.match(b.root, new RegExp(`^${esc(w.uhome)}/gate\\.[A-Za-z0-9]{8}/web$`));
      assert.equal(git(b.root, 'rev-parse', 'HEAD^{tree}'), git(ws.web, 'rev-parse', 'HEAD^{tree}'));
      assert.ok(existsSync(join(b.root, 'f.txt')), 'the file of the PR is in the clone');
      const c = w.calls();
      const treeIdx = c.findIndex((l) => /^git cwd=\S+ hooks=\S* (-c \S+ )?-C \S+\/gate\.\S+\/web rev-parse HEAD\^\{tree\}/.test(l) || /rev-parse HEAD\^\{tree\}/.test(l) && l.includes('sudo') === false && l.includes(w.uhome));
      const npm = c.filter((l) => l.startsWith('npm '));
      assert.equal(npm.length, 2);
      assert.match(npm[0], /^npm --prefix \S+\/web ci --ignore-scripts --no-audit --no-fund$/);
      assert.match(npm[1], /^npm --prefix \S+\/web\/sub ci --ignore-scripts --no-audit --no-fund$/);
      assert.ok(treeIdx >= 0 && treeIdx < c.findIndex((l) => l.startsWith('npm ')), 'tree check before the first PR code');
      assert.ok(c.some((l) => /^sudo -n -u gateuser -- \/usr\/bin\/env -i PATH=\S+ HOME=\S+ LANG=C\.UTF-8 .*rm -rf -- /.test(l)) === false, 'no cleanup before cleanup()');
      b.cleanup(); b.cleanup(); // idempotent
      assert.ok(w.calls().some((l) => /^sudo -n -u gateuser -- \/usr\/bin\/env -i PATH=\S+ HOME=\S+ LANG=C\.UTF-8 .*rm -rf -- /.test(l)), 'cleanup as <U>');
      assert.deepEqual(w.sandboxes(), []);
    } finally { w.release(); }
  });

  // parity: (b) falešné sudo selže → exit ≠ 0, runner, git push ani gh pr merge se nezavolají
  test('(b) a failing sudo -> not ok, no npm, nothing left behind', () => {
    const w = world(); const ws = workspace(); w.use(); w.mark('sudo-fail');
    try {
      const b = createGateSandbox(sandboxOpts(w, ws));
      assert.equal(b.ok, false);
      assert.ok(!w.calls().some((l) => l.startsWith('npm ')));
      b.cleanup();
      assert.deepEqual(w.sandboxes(), []);
    } finally { w.release(); }
  });

  // parity: (c) strom klonu <U> ≠ strom brány → exit ≠ 0, runner se nespustí, klon uklizen
  test('(c) the tree of the clone of <U> differs from the tree of the gate -> not ok, npm ci (PR code) is never started, the clone is cleaned', () => {
    const w = world(); const ws = workspace(); w.use(); w.mark('fake-tree');
    try {
      const b = createGateSandbox(sandboxOpts(w, ws));
      assert.equal(b.ok, false);
      assert.match(b.why, /strom klonu gateuser/);
      assert.ok(!w.calls().some((l) => l.startsWith('npm ')));
      b.cleanup();
      assert.deepEqual(w.sandboxes(), []);
    } finally { w.release(); }
  });

  test('(d) npm ci under <U> fails -> not ok (no gate over a half-installed clone)', () => {
    const w = world(); const ws = workspace(); w.use(); w.mark('npm-fail');
    try {
      const b = createGateSandbox(sandboxOpts(w, ws));
      assert.equal(b.ok, false);
      assert.match(b.why, /npm ci/);
      b.cleanup();
      assert.deepEqual(w.sandboxes(), []);
    } finally { w.release(); }
  });

  test('(h) processes of <U> from an earlier run -> not ok before anything is created', () => {
    const w = world(); const ws = workspace(); w.use(); w.mark('procs');
    try {
      const b = createGateSandbox(sandboxOpts(w, ws));
      assert.equal(b.ok, false);
      assert.match(b.why, /běží procesy/);
      assert.deepEqual(w.sandboxes(), []);
    } finally { w.release(); }
  });

  // parity: (g) domov <U> mezi běhy: .gitconfig / .npmrc s hooky → exit 14 bez hooku a runneru; běžný běh nikdy nepoužije skutečný domov jako HOME
  test('(g) the home of <U> between runs: .gitconfig / .npmrc / .config -> refused, no hook ran; a normal run never uses the real home as HOME and switches off global config and hooks', () => {
    for (const f of ['.gitconfig', '.npmrc', '.config']) {
      const w = world(); const ws = workspace(); w.use();
      try {
        writeFileSync(join(w.uhome, 'hook.sh'), '#!/bin/sh\ntouch "$0.ran"\n'); chmodSync(join(w.uhome, 'hook.sh'), 0o755);
        writeFileSync(join(w.uhome, f), `[core]\n\thooksPath = ${w.uhome}\n`);
        const b = createGateSandbox(sandboxOpts(w, ws));
        assert.equal(b.ok, false, f);
        assert.match(b.why, /domov \S+ obsahuje/);
        assert.ok(!existsSync(join(w.uhome, 'hook.sh.ran')), 'the hook of the home of <U> did not run');
        assert.ok(!w.calls().some((l) => l.startsWith('npm ')));
      } finally { w.release(); }
    }
    const w = world(); const ws = workspace(); w.use();
    try {
      const b = createGateSandbox(sandboxOpts(w, ws));
      assert.equal(b.ok, true, b.why);
      const sudo = w.calls().filter((l) => l.startsWith('sudo '));
      assert.ok(sudo.length > 8, sudo.join('\n'));
      assert.ok(!sudo.some((l) => new RegExp(`HOME=${esc(w.uhome)}( |$)`).test(l)), 'HOME is never the real home of <U>');
      const gits = sudo.filter((l) => /env -i .* git /.test(l));
      assert.ok(gits.length > 0 && gits.every((l) => /GIT_CONFIG_GLOBAL=\/dev\/null GIT_CONFIG_NOSYSTEM=1/.test(l) && /git -c core\.hooksPath=\/dev\/null /.test(l)), gits.join('\n'));
      assert.ok(gits.some((l) => / init -q --template= /.test(l)), 'git init with an empty template');
      b.cleanup();
    } finally { w.release(); }
  });
});

describe('planSandbox: what is cloned and installed (from the trusted data and the PR tree)', () => {
  test('the install trees = the root and the depsAudit folders with their own lock file; a sibling is cloned next to the project, an uncloneable path is an error', () => {
    const ws = workspace();
    const trusted = mkdtempSync(join(tmpdir(), 'plan-')); cleanups.push(trusted);
    const cfg = (extra) => JSON.stringify({ schemaVersion: 1, project: { repo: 'o/r', defaultBranch: 'main', timezone: 'UTC' }, trust: { actors: ['a'] }, adapters: { deploy: 'none', approve: 'none', notify: 'console' }, ...extra });
    const lock = (d) => { mkdirSync(join(ws.web, d), { recursive: true }); writeFileSync(join(ws.web, d, 'package-lock.json'), '{}'); };
    lock('.'); lock('api'); lock('libs/a'); mkdirSync(join(ws.web, 'nolock'));
    mkdirSync(join(trusted, 'deploy'));
    writeFileSync(join(trusted, 'teamwain.config.json'), cfg({ files: { depsAudit: 'deploy/deps.json' } }));
    writeFileSync(join(trusted, 'deploy', 'deps.json'), JSON.stringify({ dirs: ['api', 'nolock'], dirGlobs: ['libs/*'] }));
    writeFileSync(join(trusted, 'deploy', 'local-checks.json'), JSON.stringify({ schemaVersion: 1, siblings: { APP: { path: '../app-repo' } }, checks: [{ name: 'c', kind: 'fast', argv: ['node', '-e', '0'] }] }));
    assert.deepEqual(planSandbox(ws.web, trusted).siblings, [], 'a missing sibling is skipped (the runner reports it loudly)');
    const app = join(ws.web, '..', 'app-repo'); mkdirSync(app); git(app, 'init', '-q'); writeFileSync(join(app, 'x'), '1'); commitAll(app, 'i');
    const p = planSandbox(ws.web, trusted);
    assert.deepEqual(p.trees, ['.', 'api', 'libs/a']);
    assert.deepEqual(p.siblings.map((s) => [s.name, s.as]), [['APP', 'app-repo']]);
    writeFileSync(join(trusted, 'deploy', 'local-checks.json'), JSON.stringify({ schemaVersion: 1, siblings: { APP: { path: '../app-repo/sub' } }, checks: [{ name: 'c', kind: 'fast', argv: ['node', '-e', '0'] }] }));
    mkdirSync(join(app, 'sub'));
    assert.throws(() => planSandbox(ws.web, trusted), /cannot be cloned next to the project/);
  });
});

describe('merge-pr with the isolation (the REAL gate CLI through the fake sudo)', { skip: !isLinux }, () => {
  // parity: (a) konfigurace existuje → runner dostane --root v klonu <U> a --run-as; po startu runneru žádný git v klonu <U>; klon uklizen
  test('(a) configured -> the gate runs in the clone of <U> (not in the checkout of the caller), the clone is cleaned, the PR is merged; hooks of the repo do not run', async () => {
    const w = world(); const ws = workspace(); w.use();
    try {
      const hook = join(ws.web, '.git', 'hooks', 'post-checkout');
      writeFileSync(hook, `#!/bin/sh\ntouch "${join(w.dir, 'hook-ran')}"\n`); chmodSync(hook, 0o755);
      const gh = fakeGh(ws);
      const r = await run(ws, gh, { isolation: w.isolation });
      assert.equal(r.code, 0, r.out);
      assert.match(r.out, /gate isolation: PR code will run as gateuser/);
      assert.match(r.out, /izolovaný klon \S+\/gate\.\S+ \(uživatel gateuser/);
      assert.equal(ws.runs(), 0, 'PR code (the check) did NOT run in the checkout of the caller');
      assert.ok(w.calls().filter((l) => /^sudo .* \/bin\/sh -c /.test(l)).length >= 1, 'the check went through sudo');
      assert.ok(!existsSync(join(w.dir, 'hook-ran')), 'the hook of the repo was switched off for every git of the script');
      assert.deepEqual(w.sandboxes(), [], 'the clone of <U> is gone');
      assert.ok(merged(gh));
    } finally { w.release(); }
  });

  // parity: (f) konfigurace chybí → řádek „⚠️ kód PR běží pod“ a chování řezu 1 (runner nad klonem, bez --run-as, hooky beze změny)
  test('(control) no configuration -> the old behaviour (the check runs in the checkout of the caller, the hook runs) and a ⚠️ line', async () => {
    const w = world({ conf: null }); const ws = workspace(); w.use();
    try {
      const hook = join(ws.web, '.git', 'hooks', 'post-checkout');
      writeFileSync(hook, `#!/bin/sh\ntouch "${join(w.dir, 'hook-ran')}"\n`); chmodSync(hook, 0o755);
      const gh = fakeGh(ws);
      const r = await run(ws, gh, { isolation: w.isolation });
      assert.equal(r.code, 0, r.out);
      assert.match(r.out, /⚠️ PR code runs under \S+ \(\S+run-as is missing\)/);
      assert.ok(ws.runs() > 0 && !w.calls().some((l) => l.startsWith('sudo ')));
      assert.ok(existsSync(join(w.dir, 'hook-ran')), 'without the isolation hooks behave as before');
    } finally { w.release(); }
  });

  // parity: (b) falešné sudo selže → exit ≠ 0, runner, git push ani gh pr merge se nezavolají
  test('(b) the fake sudo fails -> exit 14, no gate, no push, no merge, nothing left', async () => {
    const w = world(); const ws = workspace(); w.use(); w.mark('sudo-fail');
    try {
      const gh = fakeGh(ws);
      const r = await run(ws, gh, { isolation: w.isolation });
      assert.equal(r.code, 14, r.out);
      assert.equal(ws.runs(), 0);
      assert.ok(!merged(gh));
      assert.deepEqual(w.sandboxes(), []);
    } finally { w.release(); }
  });

  // parity: (c) strom klonu <U> ≠ strom brány → exit ≠ 0, runner se nespustí, klon uklizen
  test('(c) the tree of the clone differs -> exit 14, the runner never starts, npm ci never starts', async () => {
    const w = world(); const ws = workspace(); w.use(); w.mark('fake-tree');
    try {
      const gh = fakeGh(ws);
      const r = await run(ws, gh, { isolation: w.isolation });
      assert.equal(r.code, 14, r.out);
      assert.match(r.out, /strom klonu gateuser/);
      assert.ok(!merged(gh) && !w.calls().some((l) => l.startsWith('npm ')));
      assert.deepEqual(w.sandboxes(), []);
    } finally { w.release(); }
  });

  // parity: (d) check:full pod <U> selže → exit 5, nesloučeno, klon uklizen
  test('(d) the gate under <U> fails -> exit 5, not merged, the clone is cleaned', async () => {
    const w = world(); const ws = workspace({ failGate: true }); w.use();
    try {
      const gh = fakeGh(ws);
      const r = await run(ws, gh, { isolation: w.isolation });
      assert.equal(r.code, 5, r.out);
      assert.ok(!merged(gh));
      assert.deepEqual(w.sandboxes(), []);
    } finally { w.release(); }
  });

  // parity: (e) neplatná konfigurace (root, víc řádků, zápis pro ostatní) → exit 14 bez runneru
  test('(e) an invalid configuration (root, several lines, writable by others, a symlink) -> exit 14 before any GitHub write and without a runner', async () => {
    for (const [conf, mode] of [['root\n', 0o644], ['gateuser\nx\n', 0o644], ['gateuser\n', 0o666], ['gate user\n', 0o644]]) {
      const w = world({ conf, confMode: mode }); const ws = workspace(); w.use();
      try {
        const gh = fakeGh(ws);
        const r = await run(ws, gh, { isolation: w.isolation });
        assert.equal(r.code, 14, `${JSON.stringify(conf)} ${mode.toString(8)}: ${r.out}`);
        assert.equal(ws.runs(), 0);
        assert.ok(!merged(gh));
      } finally { w.release(); }
    }
  });

  test('(f) the probe of the runner says the user is not different (fake sudo returns the uid of the caller) -> exit 5 and no check ran', async () => {
    const w = world(); const ws = workspace(); w.use();
    try {
      writeFileSync(join(w.dir, 'bin', 'sudo'), `#!/bin/sh\necho "sudo $*" >> "${join(w.dir, 'calls.log')}"\nshift 4\ncase "$*" in *" /usr/bin/id -u") id -u; exit 0 ;; esac\nexec "$@"\n`);
      const gh = fakeGh(ws);
      const r = await run(ws, gh, { isolation: w.isolation });
      assert.equal(r.code, 5, r.out);
      assert.equal(ws.runs(), 0);
      assert.ok(!merged(gh));
    } finally { w.release(); }
  });
});
