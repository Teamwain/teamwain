import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, chmodSync, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { renderSimpleRunnerScript, validateOptions, ROLES } from '../simple-runner.mjs';

const H = 'a'.repeat(64);
const OK = { repo: 'acme/demo', sha256: { x64: H, arm64: 'b'.repeat(64) } };
const script = () => renderSimpleRunnerScript(OK);
const sh = (args, input = '') => { const dir = mkdtempSync(join(tmpdir(), 'sr-')); writeFileSync(join(dir, 'x.sh'), script()); return { dir, run: (a, env = {}) => spawnSync('bash', [join(dir, 'x.sh'), ...a], { encoding: 'utf8', input, env: { ...env, PATH: `${env.BIN}:/usr/bin:/bin` } }) }; };
/** Fake `uname` / `id` / `getent` in a temp bin dir: no root, no network. `home` is the fake home of an existing user. */
function fakeBin({ arch = 'x86_64', userExists = false, uid = 1000, installed = false, runnerDir = true, real = false, shaOk = true } = {}) {
  const bin = mkdtempSync(join(tmpdir(), 'bin-'));
  const home = mkdtempSync(join(tmpdir(), 'home-'));
  if (runnerDir) mkdirSync(join(home, 'actions-runner'));
  if (installed) writeFileSync(join(home, 'actions-runner', '.runner'), '{}');
  const put = (n, body) => { writeFileSync(join(bin, n), `#!/bin/sh\n${body}\n`); chmodSync(join(bin, n), 0o755); };
  put('uname', `case "$1" in -s) echo Linux;; -m) echo ${arch};; esac`);
  put('id', `if [ "$1" = -u ] && [ -z "$2" ]; then echo 0; elif [ ${userExists ? 1 : 0} = 1 ]; then echo ${uid}; else exit 1; fi`);
  put('getent', `echo "twci:x:${uid}:${uid}::${home}:/bin/bash"`);
  put('useradd', 'if [ "$1" = -D ]; then echo GROUP=100; echo HOME=/srv/users; else echo useradd >> "$0.log"; fi');
  if (real) { // non-dry run: every external command is a logger, `sudo -u U -H cmd...` just runs cmd
    put('sudo', 'shift 3; exec "$@"');
    put('curl', 'echo curl >> "$0.log"');
    put('sha256sum', `echo sha256sum >> "$0.log"; exit ${shaOk ? 0 : 1}`);
    put('tar', 'echo tar >> "$0.log"');
    put('systemctl', 'echo "$*" >> "$0.log"');
  }
  return bin;
}

/** Runs `--uninstall --dry-run` with a sandboxed unit directory holding the given `{ name: workingDirectory }` units. */
function uninstall(units = {}, opts = {}) {
  const bin = fakeBin({ userExists: true, ...opts });
  const home = spawnSync(join(bin, 'getent'), { encoding: 'utf8' }).stdout.split(':')[5];
  const dir = mkdtempSync(join(tmpdir(), 'units-'));
  for (const [name, wd] of Object.entries(units)) writeFileSync(join(dir, name), `[Service]\nWorkingDirectory=${join(home, wd)}\n`);
  writeFileSync(join(dir, 'x.sh'), script().replace("UNIT_DIR='/etc/systemd/system'", `UNIT_DIR='${dir}'`));
  return { dir, ...spawnSync('bash', [join(dir, 'x.sh'), '--uninstall', '--dry-run'], { encoding: 'utf8', env: { PATH: `${bin}:/usr/bin:/bin` } }) };
}
const UNIT = 'actions.runner.acme-demo.oldhost-teamwain-ci.service';

test('generated script passes bash -n and has the required safeguards', () => {
  const { dir } = sh([]);
  assert.equal(spawnSync('bash', ['-n', join(dir, 'x.sh')]).status, 0);
  const s = script();
  for (const needle of ['set -euo pipefail', 'read -rs', 'sha256sum', '--replace', 'CPUWeight=$CPU_WEIGHT', "CPU_WEIGHT='50'", 'TMPDIR=']) assert.ok(s.includes(needle), needle);
  assert.doesNotMatch(s, /curl[^\n]*\|\s*(ba)?sh/);
  assert.doesNotMatch(s, /--token/, 'the token is never an argument of config.sh');
  assert.equal(s.match(/ACTIONS_RUNNER_INPUT_TOKEN="\$T" \.\/config\.sh/g).length, 2, 'register and remove use the environment variable');
  const check = /sha256sum -c -" \|\| die 'SHA-256 mismatch/;
  assert.match(s, check, 'the real branch verifies the hash and stops on mismatch');
  assert.ok(s.indexOf("tar xzf '$PKG'") > s.search(check), 'tar runs only after the verification');
  assert.doesNotMatch(s.replaceAll('sha256sum -c -', 'sha256sum -'), check, 'mutation: dropping -c is caught');
  assert.doesNotMatch(s, /as_user "[^\n]*\$TOKEN/, 'the token is never part of a sudo command line');
  assert.match(s, /\^\[A-Za-z0-9\]\+\$/); assert.match(s, /die 'empty token'/);
  assert.match(s, /CI_RUNS_ON=/);
  assert.match(s, /curl -fsSL --proto '=https' --proto-redir '=https'/, 'download over HTTPS only');
  assert.ok(s.indexOf('command -v sudo') > 0 && s.indexOf('command -v sudo') < s.indexOf('useradd'), 'sudo is checked before any change');
});

test('validateOptions rejects bad input', () => {
  const bad = (o) => validateOptions({ ...OK, ...o }).errors.length > 0;
  assert.ok(bad({ repo: 'nope' })); assert.ok(bad({ label: 'has space' })); assert.ok(bad({ user: 'Root!' })); assert.ok(bad({ user: 'root' }));
  assert.ok(bad({ memoryMax: 'abc' })); assert.ok(bad({ cpuWeight: 'x' })); assert.ok(bad({ sha256: { x64: 'zz' } }));
  assert.ok(bad({ sha256: {} }), 'no hash at all');
  assert.equal(validateOptions(OK).errors.length, 0);
  assert.throws(() => renderSimpleRunnerScript({ ...OK, repo: 'x' }), /invalid options/);
});

test('--dry-run with a missing user runs useradd (printed only) and never downloads or reads a token', () => {
  const bin = fakeBin();
  const r = sh([]).run(['--dry-run'], { BIN: bin });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /\[dry-run\] useradd -m twci/);
  assert.match(r.stdout, /\/srv\/users\/twci\/actions-runner/, 'a new user\'s home comes from useradd -D, not a hard-coded base');
  assert.match(r.stdout, /token on stdin/); assert.doesNotMatch(r.stdout, /--token "?<token>/);
  assert.match(r.stdout, /sha256sum -c/);
  assert.match(r.stdout, /CPUWeight=50 MemoryMax=2G/);
  assert.match(r.stdout, /CI_RUNS_ON=\["self-hosted","teamwain-ci"\]/);
});

test('idempotence: existing user -> no useradd', () => {
  const r = sh([]).run(['--dry-run'], { BIN: fakeBin({ userExists: true }) });
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stdout, /useradd/);
  assert.match(r.stdout, /exists, keeping/);
});

test('unsupported architecture stops; unknown argument (e.g. a token) is refused', () => {
  const a = sh([]).run(['--dry-run'], { BIN: fakeBin({ arch: 'riscv64' }) });
  assert.notEqual(a.status, 0); assert.match(a.stderr, /unsupported architecture/);
  const t = sh([]).run(['ghp_secret'], { BIN: fakeBin() });
  assert.notEqual(t.status, 0); assert.match(t.stderr, /unknown argument/);
});

test('missing hash for the host architecture stops', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sr-')); writeFileSync(join(dir, 'x.sh'), renderSimpleRunnerScript({ repo: 'a/b', sha256: { arm64: H } }));
  const r = spawnSync('bash', [join(dir, 'x.sh'), '--dry-run'], { encoding: 'utf8', env: { PATH: `${fakeBin()}:/usr/bin:/bin` } });
  assert.notEqual(r.status, 0); assert.match(r.stderr, /no SHA-256 for x64/);
});

test('an existing configured runner stops the install before any download', () => {
  const r = sh([]).run(['--dry-run'], { BIN: fakeBin({ userExists: true, installed: true }) });
  assert.notEqual(r.status, 0); assert.match(r.stderr, /already configured.*--uninstall/); assert.doesNotMatch(r.stdout, /download/);
});

test('a UID 0 user is refused', () => {
  const r = sh([]).run(['--dry-run'], { BIN: fakeBin({ userExists: true, uid: 0 }) });
  assert.notEqual(r.status, 0); assert.match(r.stderr, /UID 0/);
});

test('--uninstall with neither a runner directory nor a unit runs nothing', () => {
  const r = uninstall({ 'actions.runner.other.service': 'elsewhere' }, { runnerDir: false });
  assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /Nothing to remove/); assert.doesNotMatch(r.stdout, /svc\.sh|systemctl|config\.sh/);
});

test('--uninstall without a runner directory still disables and deletes the unit', () => {
  const r = uninstall({ [UNIT]: 'actions-runner' }, { runnerDir: false });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.stdout.includes(`[dry-run] systemctl disable --now ${UNIT}\n[dry-run] rm -f ${r.dir}/${UNIT}\n[dry-run] systemctl daemon-reload`), r.stdout);
  assert.match(r.stdout, /NOT deregistered/); assert.doesNotMatch(r.stdout, /config\.sh/);
});

test('--uninstall finds the unit by WorkingDirectory (old host name) and does not delete the user', () => {
  const r = uninstall({ [UNIT]: 'actions-runner', 'actions.runner.other.service': 'actions-runner-deploy' });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.stdout.includes(`[dry-run] systemctl disable --now ${UNIT}\n`), r.stdout);
  assert.ok(r.stdout.includes(`[dry-run] rm -f ${r.dir}/${UNIT}\n[dry-run] systemctl daemon-reload`));
  assert.match(r.stdout, /rm -f '\S+\/\.service'[\s\S]*config\.sh remove/, 'the marker goes before config.sh remove'); assert.doesNotMatch(r.stdout, /userdel|other\.service/);
});

test('--uninstall stops before config.sh remove when no unit or several units match', () => {
  for (const [units, message] of [[{ 'actions.runner.other.service': 'elsewhere' }, /no unit in .* has WorkingDirectory=.*list-units/], [{ [UNIT]: 'actions-runner', 'actions.runner.b.service': 'actions-runner' }, /several units/]]) {
    const r = uninstall(units);
    assert.notEqual(r.status, 0); assert.match(r.stderr, message); assert.doesNotMatch(r.stdout, /config\.sh|disable|rm -f/);
  }
});

test('--uninstall without a unit but with .runner deregisters; a retry after a failed config.sh remove works', () => {
  const bin = fakeBin({ userExists: true, real: true, installed: true });
  const home = spawnSync(join(bin, 'getent'), { encoding: 'utf8' }).stdout.split(':')[5];
  const dir = mkdtempSync(join(tmpdir(), 'units-'));
  writeFileSync(join(dir, UNIT), `[Service]\nWorkingDirectory=${join(home, 'actions-runner')}\n`);
  writeFileSync(join(dir, 'x.sh'), script().replace('/run/systemd/system', dir).replace("UNIT_DIR='/etc/systemd/system'", `UNIT_DIR='${dir}'`));
  const config = join(home, 'actions-runner', 'config.sh'); // fails once (bad token), then removes .runner like the real one
  writeFileSync(config, '#!/bin/sh\n[ -e failed ] || { touch failed; exit 1; }\necho "$1" >> removed.log; rm .runner\n'); chmodSync(config, 0o755);
  const go = () => spawnSync('bash', [join(dir, 'x.sh'), '--uninstall'], { encoding: 'utf8', input: 'abc123\n', env: { PATH: `${bin}:/usr/bin:/bin` } });
  assert.notEqual(go().status, 0, 'first run: config.sh remove fails after the unit is gone');
  const retry = go();
  assert.equal(retry.status, 0, retry.stderr); assert.match(retry.stdout, /WARNING: no unit/);
  const removed = () => readFileSync(join(home, 'actions-runner', 'removed.log'), 'utf8');
  assert.equal(removed(), 'remove\n');
  const again = go();
  assert.notEqual(again.status, 0); assert.match(again.stderr, /nothing was changed/); assert.equal(removed(), 'remove\n');
});

test('a home with a trailing slash still matches the normalized WorkingDirectory of an old unit', () => {
  const bin = fakeBin({ userExists: true });
  const home = spawnSync(join(bin, 'getent'), { encoding: 'utf8' }).stdout.split(':')[5];
  writeFileSync(join(bin, 'getent'), `#!/bin/sh\necho "twci:x:1000:1000::${home}//:/bin/bash"\n`);
  const dir = mkdtempSync(join(tmpdir(), 'units-'));
  writeFileSync(join(dir, UNIT), `[Service]\nWorkingDirectory=${home}/actions-runner\n`);
  writeFileSync(join(dir, 'x.sh'), script().replace("UNIT_DIR='/etc/systemd/system'", `UNIT_DIR='${dir}'`));
  const r = spawnSync('bash', [join(dir, 'x.sh'), '--uninstall', '--dry-run'], { encoding: 'utf8', env: { PATH: `${bin}:/usr/bin:/bin` } });
  assert.equal(r.status, 0, r.stderr); assert.ok(r.stdout.includes(`[dry-run] systemctl disable --now ${UNIT}\n`), r.stdout);
});

test('a wrong SHA-256 stops the real run: tar never runs; a right one unpacks', () => {
  const runReal = (shaOk) => {
    const bin = fakeBin({ userExists: true, real: true, shaOk });
    const dir = mkdtempSync(join(tmpdir(), 'sr-'));
    const sandboxed = script().replace('/run/systemd/system', dir).replace("UNIT_DIR='/etc/systemd/system'", `UNIT_DIR='${dir}'`); // the sandbox has no systemd
    assert.ok(sandboxed.includes(`UNIT_DIR='${dir}'`), 'the test must never write to the real unit directory');
    writeFileSync(join(dir, 'x.sh'), sandboxed);
    const r = spawnSync('bash', [join(dir, 'x.sh')], { encoding: 'utf8', input: 'abc123\n', env: { PATH: `${bin}:/usr/bin:/bin` } });
    const log = (n) => { try { return readFileSync(join(bin, `${n}.log`), 'utf8'); } catch { return ''; } };
    return { r, tar: log('tar'), sha: log('sha256sum') };
  };
  const bad = runReal(false);
  assert.notEqual(bad.r.status, 0); assert.match(bad.r.stderr, /SHA-256 mismatch/); assert.equal(bad.tar, ''); assert.match(bad.sha, /sha256sum/);
  const good = runReal(true);
  assert.match(good.tar, /tar/, 'control: with a matching hash the package is unpacked');
});

// ---- T69l: separate deploy runner ----
const DEP = { ...OK, role: 'deploy' };
const depScript = () => renderSimpleRunnerScript(DEP);

test('golden: the default (role ci) script stays byte-identical', () => {
  const sha = (s) => createHash('sha256').update(s).digest('hex');
  assert.equal(sha(script()), 'd6d7528bd566deadfa0aa58989e491bac97137504fcf516d0c2041f4c3a81844'); // sha256 of the output for OK since T24g (#736)
  assert.equal(script(), renderSimpleRunnerScript({ ...OK, role: 'ci' }));
});

test('role deploy: own label, user, directory, unit name; user != CI user; home chmod 700', () => {
  const s = depScript(), c = script();
  assert.match(s, /LABEL='teamwain-deploy'/); assert.match(s, /RUNNER_USER='twdeploy'/); assert.match(s, /CI_USER='twci'/);
  assert.notEqual(ROLES.deploy.dir, ROLES.ci.dir, 'separate runner directory');
  assert.ok(s.includes(`RUNNER_DIR="$HOME_DIR/${ROLES.deploy.dir}"`)); assert.ok(c.includes(`RUNNER_DIR="$HOME_DIR/${ROLES.ci.dir}"`));
  assert.match(s, /NAME="\$\(hostname\)-\$LABEL"/, 'the unit name derives from the label, which carries the role');
  assert.match(s, /\[ "\$RUNNER_USER" != "\$CI_USER" \] \|\| die/); assert.match(s, /run chmod 700 "\$HOME_DIR"/);
  assert.match(s, /chmod 0700 '\$RUNNER_DIR'/); assert.match(s, /grep -qxF "\$CI_GROUP"/, 'not in the group of the CI user');
  assert.match(s, /"runners": \{ "deploy": \["'"\$LABEL"'"\] \}/); assert.doesNotMatch(s, /"deploy": \["self-hosted"/); // --no-default-labels drops self-hosted too assert.match(s, /runners\.gate must stay a DIFFERENT label.*gate-runner-separate/);
  assert.doesNotMatch(c, /chmod 700|CI_USER/);
  assert.equal(validateOptions({ ...DEP, ciUser: 'ciuser2' }).options.ciUser, 'ciuser2');
});

test('role validation: wrong label / user / role is an error', () => {
  const errs = (o) => validateOptions({ ...OK, ...o }).errors;
  assert.ok(errs({ role: 'deploy', label: 'teamwain-ci' }).length, 'deploy with a ci label');
  assert.ok(errs({ role: 'deploy', label: 'my-ci-deploy' }).length, 'ci token inside a deploy label');
  assert.ok(errs({ role: 'deploy', label: 'other' }).length, 'deploy label must name the role');
  assert.ok(errs({ role: 'ci', label: 'teamwain-deploy' }).length, 'ci with the exact deploy label');
  assert.equal(errs({ role: 'ci', label: 'ci-deploy-check' }).length, 0, 'backward compatibility: a ci label with the token deploy still passes');
  assert.equal(errs({ label: 'ci-deploy-check' }).length, 0, 'same for the default role');
  assert.equal(errs({ role: 'ci', ciUser: 'Bad' }).length, 0, 'ciUser is not validated for the ci role');
  assert.equal(errs({ ciUser: 'Bad' }).length, 0, 'nor for the default role');
  assert.ok(errs({ role: 'deploy', ciUser: 'Bad' }).length, 'ciUser is validated for the deploy role');
  assert.ok(errs({ role: 'deploy', user: 'twci' }).length, 'mutation 1: deploy as the CI user');
  assert.ok(errs({ role: 'deploy', user: 'mine', ciUser: 'mine' }).length, 'deploy user = custom CI user');
  assert.match(errs({ role: 'x' }).join(), /role: .*allowed: ci, deploy/);
  assert.equal(errs({ role: 'deploy', label: 'my-deploy', user: 'dep' }).length, 0, 'explicit label / user still work');
  assert.throws(() => renderSimpleRunnerScript({ ...OK, role: 'x' }), /invalid options/);
});

test('deploy script: bash -n, the token is never an argument, dry-run uses own user and dir', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sr-')); writeFileSync(join(dir, 'd.sh'), depScript());
  assert.equal(spawnSync('bash', ['-n', join(dir, 'd.sh')]).status, 0);
  const s = depScript();
  assert.doesNotMatch(s, /--token/); assert.doesNotMatch(s, /as_user "[^\n]*\$TOKEN/);
  assert.equal(s.match(/ACTIONS_RUNNER_INPUT_TOKEN="\$T" \.\/config\.sh/g).length, 2);
  const r = spawnSync('bash', [join(dir, 'd.sh'), '--dry-run'], { encoding: 'utf8', env: { PATH: `${fakeBin()}:/usr/bin:/bin` } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /\[dry-run\] useradd -m -U twdeploy/); assert.match(r.stdout, /actions-runner-deploy/); assert.match(r.stdout, /\[dry-run\] chmod 700 \/srv\/users\/twdeploy/);
  assert.match(r.stdout, /"runners": \{ "deploy": \["teamwain-deploy"\] \}/); assert.doesNotMatch(r.stdout, /CI_RUNS_ON/);
  const bad = spawnSync('bash', [join(dir, 'd.sh'), 'ghp_secret'], { encoding: 'utf8', env: { PATH: `${fakeBin()}:/usr/bin:/bin` } });
  assert.notEqual(bad.status, 0); assert.match(bad.stderr, /unknown argument/);
});

test('deploy script at run time: refuses the CI user and a user in the CI group', () => {
  const run = (user, groups) => {
    const bin = fakeBin({ userExists: true });
    const put = (n, body) => { writeFileSync(join(bin, n), `#!/bin/sh\n${body}\n`); chmodSync(join(bin, n), 0o755); };
    put('id', `case "$1" in -u) [ -z "$2" ] && echo 0 || echo 1000;; -gn) echo twci;; -nG) echo ${groups};; *) exit 0;; esac`);
    const d = mkdtempSync(join(tmpdir(), 'sr-')); writeFileSync(join(d, 'd.sh'), renderSimpleRunnerScript({ ...DEP, user }));
    return spawnSync('bash', [join(d, 'd.sh'), '--dry-run'], { encoding: 'utf8', env: { PATH: `${bin}:/usr/bin:/bin` } });
  };
  const same = run('dep1', 'dep1 twci'); assert.notEqual(same.status, 0); assert.match(same.stderr, /in the group twci/);
  const ok = run('dep1', 'dep1'); assert.equal(ok.status, 0, ok.stderr); assert.match(ok.stdout, /exists, keeping/);
  // the user == CI user case is rejected already by validateOptions; the script check is the second line of defence
  const forced = depScript().replace("RUNNER_USER='twdeploy'", "RUNNER_USER='twci'"); const d2 = mkdtempSync(join(tmpdir(), 'sr-')); writeFileSync(join(d2, 'd.sh'), forced);
  const r = spawnSync('bash', [join(d2, 'd.sh'), '--dry-run'], { encoding: 'utf8', env: { PATH: `${fakeBin({ userExists: true })}:/usr/bin:/bin` } });
  assert.notEqual(r.status, 0); assert.match(r.stderr, /must differ from the CI user/);
});

test('the two roles never share user, label, directory or script name', () => {
  for (const k of ['user', 'label', 'dir', 'script']) assert.notEqual(ROLES.ci[k], ROLES.deploy[k], k);
});

test('deploy --uninstall is not blocked by the CI-group guard (the user check stays)', () => {
  const bin = fakeBin({ userExists: true });
  writeFileSync(join(bin, 'id'), '#!/bin/sh\ncase "$1" in -u) [ -z "$2" ] && echo 0 || echo 1000;; -gn) echo twci;; -nG) echo dep1 twci;; *) exit 0;; esac\n'); chmodSync(join(bin, 'id'), 0o755);
  const d = mkdtempSync(join(tmpdir(), 'sr-')); writeFileSync(join(d, 'd.sh'), renderSimpleRunnerScript({ ...DEP, user: 'dep1' }));
  const un = spawnSync('bash', [join(d, 'd.sh'), '--uninstall', '--dry-run'], { encoding: 'utf8', env: { PATH: `${bin}:/usr/bin:/bin` } });
  assert.equal(un.status, 0, un.stderr); assert.match(un.stdout, /Nothing to remove/);
  const inst = spawnSync('bash', [join(d, 'd.sh'), '--dry-run'], { encoding: 'utf8', env: { PATH: `${bin}:/usr/bin:/bin` } });
  assert.notEqual(inst.status, 0); assert.match(inst.stderr, /in the group twci/);
});

test('deploy drops the default labels (--no-default-labels), ci keeps them; the tail names the runner group and the assumed CI user', () => {
  const s = depScript();
  assert.match(s, /config\.sh --unattended --url "https:\/\/github\.com\/\$2" --no-default-labels --labels "\$3"/);
  assert.doesNotMatch(renderSimpleRunnerScript({ repo: 'a/b', sha256: { x64: 'a'.repeat(64) } }), /--no-default-labels/);
  assert.match(s, /runner group limited to protected branches/); assert.match(s, /CI runner user assumed: '"\$CI_USER"' — pass --ci-user if yours differs/);
});

test('deploy chmod 700 only for a freshly created user; an existing user gets a note and its home is untouched', () => {
  const go = (userExists) => {
    const bin = fakeBin({ userExists });
    if (userExists) { writeFileSync(join(bin, 'id'), '#!/bin/sh\ncase "$1" in -u) [ -z "$2" ] && echo 0 || echo 1000;; -gn) echo twci;; -nG) echo dep1;; *) exit 0;; esac\n'); chmodSync(join(bin, 'id'), 0o755); }
    const d = mkdtempSync(join(tmpdir(), 'sr-')); writeFileSync(join(d, 'd.sh'), depScript());
    return spawnSync('bash', [join(d, 'd.sh'), '--dry-run'], { encoding: 'utf8', env: { PATH: `${bin}:/usr/bin:/bin` } });
  };
  const fresh = go(false); assert.equal(fresh.status, 0, fresh.stderr); assert.match(fresh.stdout, /\[dry-run\] chmod 700 /);
  const old = go(true); assert.equal(old.status, 0, old.stderr); assert.doesNotMatch(old.stdout, /\[dry-run\] chmod 700 /); assert.match(old.stdout, /already existed; its home .* was NOT changed/);
});

// ---- T24g (#736): root runs and reads nothing owned by the runner user ----
/** Lines root would execute from, or read out of, the runner directory. */
const rootTouches = (s) => s.split('\n').filter((l) => !l.trimStart().startsWith('#') && (/\.\/svc\.sh/.test(l) // running it
  || /(\bcat\b|\bsource\b|<)[^\n]*\.service(?![\w])/.test(l) // reading the marker
  || /^\s*(run |cd |.*then cd )[^\n]*(\.\/|RUNNER_DIR)/.test(l))); // root running or entering it

test('install and uninstall never run ./svc.sh and never read .service (both roles)', () => {
  for (const s of [script(), depScript()]) {
    assert.deepEqual(rootTouches(s), []);
    assert.doesNotMatch(s, /\.\/svc\.sh/);
    const mutated = s.replace('  remove_unit\n  as_user', '  run ./svc.sh uninstall\n  as_user');
    assert.notEqual(mutated, s); assert.equal(rootTouches(mutated).length, 1, 'mutation: ./svc.sh uninstall in uninstall is caught');
    assert.equal(rootTouches(`${s}UNIT="$(cat "$RUNNER_DIR/.service")"`).length, 1, 'mutation: reading .service is caught');
  }
});

test('the unit name follows actions/runner and root writes the unit itself', () => {
  const bin = fakeBin({ userExists: true });
  writeFileSync(join(bin, 'hostname'), '#!/bin/sh\necho thisiskindofalongrunnerabcde\n'); chmodSync(join(bin, 'hostname'), 0o755);
  const d = mkdtempSync(join(tmpdir(), 'sr-')); writeFileSync(join(d, 'x.sh'), renderSimpleRunnerScript({ ...OK, repo: 'myorganizationexample/myrepoexample' }));
  const r = spawnSync('bash', [join(d, 'x.sh'), '--dry-run'], { encoding: 'utf8', env: { PATH: `${bin}:/usr/bin:/bin` } });
  assert.equal(r.status, 0, r.stderr);
  // Repo and host name from actions/runner src/Test/L0/ServiceControlManagerL0.cs; pattern "actions.runner.{0}.{1}.service" from SystemdControlManager.cs.
  const unit = 'actions.runner.myorganizationexample-myrepoexample.thisiskindofalongrunnerabcde-teamwain-ci.service';
  assert.ok(r.stdout.includes(`[dry-run] write /etc/systemd/system/${unit}:`), r.stdout);
  for (const line of ['Description=GitHub Actions Runner (myorganizationexample-myrepoexample.thisiskindofalongrunnerabcde-teamwain-ci)', 'After=network-online.target', 'User=twci', 'KillMode=process', 'KillSignal=SIGTERM', 'TimeoutStopSec=5min', 'WantedBy=multi-user.target'])
    assert.ok(r.stdout.split('\n').includes(line), line);
  assert.match(r.stdout, /^ExecStart=\S+\/actions-runner\/runsvc\.sh$/m); assert.match(r.stdout, /^WorkingDirectory=\S+\/actions-runner$/m);
  assert.ok(r.stdout.includes(`[dry-run] systemctl enable --now ${unit}`)); assert.ok(r.stdout.includes(`set-property ${unit} CPUWeight=50`));
  assert.match(r.stdout, /\(as twci\) cd \S+ && cp bin\/runsvc\.sh runsvc\.sh/, 'runsvc.sh is prepared by the runner user');
});

test('a unit name over 150 characters (upstream would add a random suffix) stops the install before any change', () => {
  const d = mkdtempSync(join(tmpdir(), 'sr-')); writeFileSync(join(d, 'x.sh'), renderSimpleRunnerScript({ ...OK, label: 'x'.repeat(150) }));
  const r = spawnSync('bash', [join(d, 'x.sh'), '--dry-run'], { encoding: 'utf8', env: { PATH: `${fakeBin()}:/usr/bin:/bin` } });
  assert.notEqual(r.status, 0); assert.match(r.stderr, /longer than 150/); assert.doesNotMatch(r.stdout, /useradd/);
});

/** Lines where root itself creates, changes or deletes something under the home or runner directory. */
const rootWrites = (s) => s.split('\n').filter((l) => !/^\s*(#|as_user|say |die )/.test(l)
  && (/(^\s*|[;&|]\s*|\b(run|then|else)\s+)(install|chown|chmod|rm|cp|mv|ln|mkdir|tee|touch)\b[^\n]*\$\{?(HOME_DIR|RUNNER_DIR)/.test(l) || />\s*"?\$\{?(HOME_DIR|RUNNER_DIR)/.test(l)));

test('root writes nothing under the home or runner directory (a planted symlink would redirect it)', () => {
  assert.deepEqual(rootWrites(script()), []);
  const s = depScript(), left = rootWrites(s);
  assert.equal(left.length, 1, left.join('\n')); // the only exception: the home of a just created user
  assert.match(left[0], /then say [^\n]*else run chmod 700 "\$HOME_DIR"; fi$/);
  assert.ok(s.indexOf('run useradd') < s.indexOf(left[0]) && s.indexOf(left[0]) < s.indexOf('as_user "mkdir'), 'right after useradd, before anything runs as that user');
  assert.match(script(), /as_user "mkdir -p '\$RUNNER_DIR' '\$HOME_DIR\/tmp' && chmod 0755 /);
  const mutated = script().replace(/^as_user "mkdir -p.*$/m, 'run install -d -o "$RUNNER_USER" -m 0755 "$RUNNER_DIR" "$HOME_DIR/tmp"');
  assert.equal(rootWrites(mutated).length, 1, 'mutation: root install -d is caught');
});
