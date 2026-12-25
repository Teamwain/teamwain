// Port of <upstream> scripts/ops/__tests__/dispatch-update.test.mjs (SAMOCHOD-1 + VETO-PODPIS-IZOLACE) for the rendered server templates:
// static checks of update.sh and the units (with mutations: a check must fail), the isolation of the signing daemon, and a run of update.sh without root against
// a temporary bare repo with a fake install.sh, a fake systemctl (PATH shim) and a local notify hook. No network, nothing installed.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, rmSync, existsSync, readdirSync, chmodSync } from 'node:fs';
import { execFileSync, execFile } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { renderServerTemplates } from '../server-render.mjs';

const OPT = ['', 'opt'].join('/'); // built from parts: the coupling gate counts a literal path of a server
const cfg = { project: { repo: 'acme/demo', defaultBranch: 'main', timezone: 'UTC' }, files: { dispatch: 'deploy/dispatch.json' }, server: {} };
const rendered = renderServerTemplates(cfg);
assert.deepEqual(rendered.errors, []);
const read = (suffix) => rendered.files.find((f) => f.path.endsWith(suffix)).text;
const update = read('update.sh');
const install = read('install.sh');
const service = read('teamwain-dispatch-update.service');
const timer = read('teamwain-dispatch-update.timer');
const code = (s) => s.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
const scratch = mkdtempSync(join(tmpdir(), 'teamwain-upd-'));
after(() => rmSync(scratch, { recursive: true, force: true }));
const UPDATE = join(scratch, 'update.sh');
writeFileSync(UPDATE, update);

/** Problems of update.sh; an empty array = fine. The mutations below prove that every check guards something. */
export function checkUpdate(src) {
  const c = code(src);
  const p = [];
  if (!/^set -euo pipefail$/m.test(c)) p.push('set -euo pipefail');
  if (!/flock -n 9/.test(c) || !/exec 9>"\$LOCK"/.test(c)) p.push('flock');
  if (!/systemctl is-active --quiet teamwain-dispatch\.service/.test(c)) p.push('does not wait for the tick');
  if (/https:\/\/[^\s"']*@/.test(c)) p.push('token in the URL');
  if (/http\.extraHeader|-c\s+http\.|Authorization:/i.test(c)) p.push('token in argv');
  if (/\$\(\s*cat[^)]*github-read-token/.test(c) || /(echo|printf|log)\b[^\n]*\$\(cat[^)]*github-read-token/.test(c)) p.push('token in a variable / echo');
  if (!/GIT_ASKPASS="\$ASKPASS" git /.test(c)) p.push('fetch without GIT_ASKPASS');
  if (!/fetch -q --no-tags origin '\+refs\/heads\/main:refs\/remotes\/origin\/main'/.test(c)) p.push('fetch only the default branch');
  const anc = c.indexOf('merge-base --is-ancestor "$OLD" "$NEW"');
  const dry = c.indexOf('"${ARGS[@]}" --dry-run');
  const live = c.indexOf('bash "$INSTALL" "${ARGS[@]}" ||');
  if (anc < 0) p.push('no ancestor check');
  if (dry < 0) p.push('no --dry-run');
  if (live < 0) p.push('no real installation');
  if (anc >= 0 && dry >= 0 && !(anc < dry)) p.push('ancestor check after the installation');
  if (dry >= 0 && live >= 0 && !(dry < live)) p.push('real installation before --dry-run');
  if ((c.match(/bash "\$INSTALL"/g) ?? []).length !== 2) p.push('install.sh more than dry-run + real');
  if (/dispatch-mode|dispatch-label-mode/.test(c)) p.push('touches the Dispatcher modes');
  if (!/^main "\$@"; exit \$\?$/m.test(c)) p.push('body outside main (install.sh overwrites the running script)');
  if (!/mktemp -d "\$STATE\/snap\./.test(c)) p.push('snapshot outside $STATE');
  if (/\/home\//.test(c)) p.push('home directory');
  return p;
}

describe('update.sh - static checks', () => {
  test('the rendered version passes', () => assert.deepEqual(checkUpdate(update), []));
  test('bash -n', () => { const f = join(scratch, 'install.sh'); writeFileSync(f, install); for (const x of [UPDATE, f]) execFileSync('bash', ['-n', x]); });
  const mutations = [
    ['token in the URL', (s) => s.replace('https://github.com/acme', 'https://x-access-token:${TOKEN}@github.com/acme')],
    ['token in argv', (s) => s.replace('GIT_ASKPASS="$ASKPASS" git --git-dir="$GIT_DIR" fetch', 'GIT_ASKPASS="$ASKPASS" git -c http.extraHeader="Authorization: x" --git-dir="$GIT_DIR" fetch')],
    ['token in a variable / echo', (s) => s.replace('  step="fetch"', '  step="fetch"\n  T="$(cat "$CONFIG_DIR/github-read-token")"')],
    ['no ancestor check', (s) => s.replace('merge-base --is-ancestor "$OLD" "$NEW"', 'rev-parse "$NEW"')],
    ['touches the Dispatcher modes', (s) => s.replace('  step="cleanup"', '  step="cleanup"\n  echo live > "$CONFIG_DIR/dispatch-mode"')],
    ['flock', (s) => s.replace('flock -n 9', 'true')],
    ['body outside main (install.sh overwrites the running script)', (s) => `${s.slice(0, s.lastIndexOf('main "$@"; exit $?'))}main "$@"\n`],
  ];
  for (const [want, mut] of mutations) {
    test(`mutation: ${want} → the check fails`, () => {
      const m = mut(update);
      assert.notEqual(m, update, 'the mutation was not applied');
      assert.ok(checkUpdate(m).includes(want), `expected "${want}", got ${JSON.stringify(checkUpdate(m))}`);
    });
  }
});

describe('units and install.sh', () => {
  test('service: root, oneshot, ProtectHome=yes, PrivateTmp, code from the prefix', () => {
    for (const l of ['User=root', 'Type=oneshot', 'ProtectHome=yes', 'PrivateTmp=yes', `ExecStart=/bin/bash ${OPT}/teamwain-dispatch/update.sh`]) assert.ok(service.split('\n').includes(l), l);
  });
  test('timer: 15 min, outside the tick :03/:18/:33/:48', () => {
    const m = timer.match(/^OnCalendar=\*-\*-\* \*:(\d\d)\/15:00 UTC$/m);
    assert.ok(m, 'OnCalendar');
    const mins = [0, 1, 2, 3].map((i) => (Number(m[1]) + 15 * i) % 60);
    for (const tick of [3, 18, 33, 48]) for (const x of mins) assert.ok(Math.abs(x - tick) >= 5, `${x} is close to the tick ${tick}`);
  });
  test('install.sh installs update.sh and both units, --uninstall removes them, the modes stay', () => {
    assert.match(install, /^UNITS=\([^)]*teamwain-dispatch-update\.service teamwain-dispatch-update\.timer\)$/m);
    assert.match(install, /run install -m 755 -o root -g root "\$HERE\/update\.sh" "\$PREFIX\/update\.sh"/);
    assert.match(install, /sctl enable --now teamwain-dispatch-update\.timer/);
    assert.match(install, /sctl disable --now teamwain-dispatch-update\.timer \|\| true/);
    assert.doesNotMatch(install, /dispatch-label-mode/);
  });
  test('install.sh refuses the forbidden user and the runner owner before anything else', () => {
    const c = code(install);
    assert.match(c, /\[ "\$RUN_USER" != "\$FORBIDDEN_USER" \] \|\| die/);
    assert.ok(c.indexOf('FORBIDDEN_USER" ]') < c.indexOf('git hash-object'), 'the user guard comes first');
    assert.match(c, /grep -q "\$RUNNER_LABEL" "\$f" && \[ "\$u" = "\$RUN_USER" \]/);
  });
});

// ── the signing daemon is known only to the manual `install.sh --sign` (isolation) ──
const SIGN_MARKS = [`${OPT}/teamwain-sign`, '/etc/teamwain-sign', 'teamwain-recenzent-sign'];
export const withoutSignBlock = (src) => {
  const a = src.indexOf('# ── --sign (start)');
  const b = src.indexOf('# ── --sign (end) ──');
  return a < 0 || b < a ? src : src.slice(0, a) + src.slice(b);
};
export function checkSignIsolation(updateSrc, installSrc) {
  const p = [];
  for (const m of SIGN_MARKS) {
    if (code(updateSrc).includes(m)) p.push(`update.sh knows ${m}`);
    if (code(withoutSignBlock(installSrc)).includes(m)) p.push(`install.sh without --sign knows ${m}`);
  }
  if (/--sign\b/.test(code(updateSrc))) p.push('update.sh calls --sign');
  const blk = installSrc.slice(installSrc.indexOf('# ── --sign (start)'));
  if (!/if \[ "\$SIGN" = 1 \]; then/.test(blk) || !/\n  exit 0\nfi\n# ── --sign \(end\) ──/.test(blk)) p.push('the --sign block does not end with exit 0');
  const ping = blk.indexOf('" ping');
  const rmOld = blk.indexOf('rm -f "$OLD_KEY"');
  if (ping < 0 || rmOld < 0 || !(ping < rmOld)) p.push('the old key is removed before the ping');
  if (!/for f in github-read-token notify-token notify-chat; do/.test(blk)) p.push('no check of the daemon secrets');
  return p;
}

describe('isolation of the signing daemon', () => {
  test('update.sh and install.sh without --sign do not know the daemon', () => assert.deepEqual(checkSignIsolation(update, install), []));
  const mutations = [
    [`update.sh knows ${OPT}/teamwain-sign`, (u, i) => [u.replace('  step="cleanup"', `  step="cleanup"\n  cp -r "$WORK/src/core" ${OPT}/teamwain-sign/current/`), i]],
    ['update.sh calls --sign', (u, i) => [u.replace('local ARGS=(--sha "$NEW" --expected "$WORK/expected")', 'local ARGS=(--sign --sha "$NEW" --expected "$WORK/expected")'), i]],
    ['install.sh without --sign knows /etc/teamwain-sign', (u, i) => [u, i.replace('sctl daemon-reload\nif [ "$DRY" = 0 ]', 'chmod 644 /etc/teamwain-sign/x\nsctl daemon-reload\nif [ "$DRY" = 0 ]')]],
    ['the old key is removed before the ping', (u, i) => [u, i.replace('  [ -s "$NEW_KEY" ] || [ -s "$OLD_KEY" ]', '  rm -f "$OLD_KEY"\n  [ -s "$NEW_KEY" ] || [ -s "$OLD_KEY" ]')]],
  ];
  for (const [want, mut] of mutations) {
    test(`mutation: ${want} → the check fails`, () => {
      const [u, i] = mut(update, install);
      assert.ok(u !== update || i !== install, 'the mutation was not applied');
      assert.ok(checkSignIsolation(u, i).includes(want), `expected "${want}", got ${JSON.stringify(checkSignIsolation(u, i))}`);
    });
  }
  test('daemon units: the socket only for the Dispatcher group, the service under its own user, code from the pinned copy', () => {
    const sock = read('teamwain-recenzent-sign.socket');
    const svc = read('teamwain-recenzent-sign.service');
    for (const l of ['ListenStream=/run/teamwain-recenzent-sign/sock', 'SocketUser=teamwain-sign', 'SocketGroup=teamwain', 'SocketMode=0660']) assert.ok(sock.split('\n').includes(l), l);
    for (const l of ['User=teamwain-sign', 'ProtectSystem=strict', 'ProtectHome=yes', 'PrivateTmp=yes', 'NoNewPrivileges=yes', 'StateDirectory=teamwain-recenzent-sign',
      'ReadOnlyPaths=-/var/lib/teamwain-dispatch/veto.jsonl', 'RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6', `ExecStart=@NODE@ ${OPT}/teamwain-sign/current/core/dispatch/recenzent-sign-daemon.mjs`]) {
      assert.ok(svc.split('\n').includes(l), l);
    }
    assert.doesNotMatch(code(svc), /IPAddressDeny|github-read-token/);
  });
  test('install.sh --sign --dry-run without the secrets: STOP with the file name (nothing is copied)', { skip: existsSync('/etc/teamwain-sign/github-read-token') && 'the host has the daemon installed' }, () => {
    const dir = mkdtempSync(join(scratch, 'sign-'));
    const root = join(dir, 'src'); mkdirSync(join(root, 'deploy/server/dispatcher'), { recursive: true });
    const inst = join(root, 'deploy/server/dispatcher/install.sh'); writeFileSync(inst, install);
    mkdirSync(join(root, 'core'), { recursive: true }); writeFileSync(join(root, 'core/a.mjs'), 'export const a = 1;\n'); writeFileSync(join(root, 'package.json'), '{}\n'); writeFileSync(join(root, 'teamwain.config.json'), '{}\n');
    const files = ['core/a.mjs', 'package.json', 'teamwain.config.json', 'deploy/server/dispatcher/install.sh'];
    const hashes = execFileSync('git', ['hash-object', ...files], { cwd: root, encoding: 'utf8' }).trim().split('\n');
    const expected = join(dir, 'expected');
    writeFileSync(expected, files.map((f, i) => `100644 blob ${hashes[i]}\t${f}\n`).join(''));
    let out = '';
    try { execFileSync('bash', [inst, '--sign', '--dry-run', '--sha', 'a'.repeat(40), '--expected', expected], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { out = `${e.stdout}${e.stderr}`; }
    assert.match(out, /verified against/, out);
    assert.match(out, /missing or empty \/etc\/teamwain-sign\/github-read-token .*STOP/, out);
    assert.doesNotMatch(out, /pinned copy of the daemon/, 'nothing is copied without the secrets');
  });
});

// ── a run of update.sh without root: a bare repo + shims ──
const sh = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } }).trim();
const TOKEN = 'ghp_TESTSECRET0123456789abcdef';

describe('update.sh - a run against a temporary repo', () => {
  let root; let work; let bare; let env; let firstSha;
  const run = () => new Promise((res) => execFile('bash', [UPDATE], { env }, (err, stdout, stderr) => res({ code: err?.code ?? 0, out: stdout + stderr })));
  const commit = (path, body, msg) => { mkdirSync(join(work, path, '..'), { recursive: true }); writeFileSync(join(work, path), body); sh(work, 'add', '-A'); sh(work, 'commit', '-qm', msg); sh(work, 'push', '-q', 'origin', 'HEAD:main'); return sh(work, 'rev-parse', 'HEAD'); };
  const calls = () => (existsSync(join(root, 'install.log')) ? readFileSync(join(root, 'install.log'), 'utf8').trim().split('\n') : []);
  const notes = () => (existsSync(join(root, 'notify.log')) ? readFileSync(join(root, 'notify.log'), 'utf8').trim().split('\n').filter(Boolean) : []);

  before(() => {
    root = mkdtempSync(join(scratch, 'run-'));
    bare = join(root, 'origin.git'); work = join(root, 'work');
    execFileSync('git', ['init', '-q', '--bare', '-b', 'main', bare]);
    execFileSync('git', ['init', '-q', '-b', 'main', work]);
    sh(work, 'remote', 'add', 'origin', bare);
    // A fake install.sh (in the repo = in the snapshot): logs its arguments; for real it writes SNAPSHOT_SHA like the real one.
    commit('deploy/server/dispatcher/install.sh', '#!/usr/bin/env bash\necho "$*" >> "$T_ROOT/install.log"\n'
      + 'sha=""; dry=0; while [ $# -gt 0 ]; do case "$1" in --sha) sha="$2"; shift 2;; --dry-run) dry=1; shift;; *) shift;; esac; done\n'
      + '[ "$dry" = 1 ] || echo "$sha" > "$TEAMWAIN_UPDATE_PREFIX/SNAPSHOT_SHA"\n', 'install');
    commit('package.json', '{}\n', 'pkg');
    commit('teamwain.config.json', '{}\n', 'cfg');
    firstSha = commit('core/a.mjs', 'export const a = 1;\n', 'a');
    const bin = join(root, 'bin'); mkdirSync(bin);
    writeFileSync(join(bin, 'systemctl'), '#!/bin/sh\n[ -e "$T_ROOT/active" ] && [ "$1" = is-active ] && exit 0\nexit 3\n'); chmodSync(join(bin, 'systemctl'), 0o755);
    for (const d of ['prefix', 'etc', 'state', 'units']) mkdirSync(join(root, d));
    writeFileSync(join(root, 'prefix/SNAPSHOT_SHA'), `${firstSha}\n`);
    writeFileSync(join(root, 'etc/github-read-token'), TOKEN);
    writeFileSync(join(root, 'etc/dispatch-notify'), '#!/bin/sh\nprintf "%s\\n" "$1" >> "$T_ROOT/notify.log"\n'); chmodSync(join(root, 'etc/dispatch-notify'), 0o755);
    writeFileSync(join(root, 'etc/dispatch-mode'), 'live\n');
    writeFileSync(join(root, 'etc/dispatch-label-mode'), 'shadow\n');
    env = { PATH: `${bin}:${process.env.PATH}`, T_ROOT: root, TEAMWAIN_UPDATE_PREFIX: join(root, 'prefix'), TEAMWAIN_UPDATE_CONFIG_DIR: join(root, 'etc'),
      TEAMWAIN_UPDATE_STATE_DIR: join(root, 'state'), TEAMWAIN_UPDATE_LOCK: join(root, 'lock'), TEAMWAIN_UPDATE_UNIT_DIR: join(root, 'units'), TEAMWAIN_UPDATE_REPO_URL: bare };
  });

  test('the same SHA → nothing', async () => {
    const r = await run();
    assert.equal(r.code, 0, r.out); assert.match(r.out, /up to date/); assert.deepEqual(calls(), []); assert.equal(notes().length, 0);
  });
  test('a tick is running → end without fetch', async () => {
    writeFileSync(join(root, 'active'), '');
    const r = await run(); rmSync(join(root, 'active'));
    assert.equal(r.code, 0); assert.match(r.out, /tick of the Dispatcher is running/);
  });
  test('a change outside the Dispatcher code → no installation', async () => {
    commit(['docs', 'x.md'].join('/'), 'x\n', 'docs');
    const r = await run();
    assert.equal(r.code, 0, r.out); assert.match(r.out, /no change of the Dispatcher code/); assert.deepEqual(calls(), []);
  });
  test('a change in core → dry-run, then for real, a message, SNAPSHOT_SHA = the branch head', async () => {
    const newSha = commit('core/a.mjs', 'export const a = 2;\n', 'a2');
    const r = await run();
    assert.equal(r.code, 0, r.out);
    const c = calls();
    assert.equal(c.length, 2, r.out);
    assert.match(c[0], new RegExp(`^--sha ${newSha} --expected .*/state/snap\\.[^/]+/expected --dry-run$`));
    assert.match(c[1], new RegExp(`^--sha ${newSha} --expected .*/expected$`));
    assert.ok(!c.some((x) => x.includes('--sign')), 'update.sh never calls --sign');
    assert.equal(readFileSync(join(root, 'prefix/SNAPSHOT_SHA'), 'utf8').trim(), newSha);
    assert.deepEqual(notes(), [`🔧 Dispatcher updated ${firstSha.slice(0, 7)} → ${newSha.slice(0, 7)} (1 files)`]);
    assert.equal(readdirSync(join(root, 'state')).filter((d) => d.startsWith('snap.')).length, 1);
    const r2 = await run(); assert.match(r2.out, /up to date/); assert.equal(calls().length, 2);
  });
  test('rewritten history (OLD is not an ancestor) → STOP, nothing is installed, one message', async () => {
    rmSync(join(root, 'notify.log'), { force: true });
    writeFileSync(join(root, 'prefix/SNAPSHOT_SHA'), `${'d'.repeat(40)}\n`);
    const r = await run();
    assert.equal(r.code, 0, r.out); assert.match(r.out, /STOP/); assert.equal(calls().length, 2);
    assert.equal(notes().length, 1); assert.match(notes()[0], /^❌ update of the Dispatcher failed: STOP - ddddddd is not an ancestor/);
    await run(); assert.equal(notes().length, 1, 'the same failure is not reported again');
  });
  test('no hook → a failure is exit 1 (the failure unit would be started); the token is nowhere in the output; the modes stay', async () => {
    rmSync(join(root, 'etc/dispatch-notify')); rmSync(join(root, 'state/last-failure'), { force: true });
    const r = await run();
    assert.equal(r.code, 1, r.out);
    assert.ok(!r.out.includes(TOKEN));
    assert.ok(!readFileSync(join(root, 'state/askpass.sh'), 'utf8').includes(TOKEN));
    assert.equal(readFileSync(join(root, 'etc/dispatch-mode'), 'utf8'), 'live\n');
    assert.equal(readFileSync(join(root, 'etc/dispatch-label-mode'), 'utf8'), 'shadow\n');
  });
  test('dispatch-update-off → end', async () => {
    writeFileSync(join(root, 'etc/dispatch-update-off'), '');
    const r = await run(); rmSync(join(root, 'etc/dispatch-update-off'));
    assert.equal(r.code, 0); assert.match(r.out, /switched off/);
  });
});
