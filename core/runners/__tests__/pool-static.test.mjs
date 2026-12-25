// Port of the "jit.sh / install.sh / unit - static guards" of upstream scripts/ops/__tests__/runner-pool.test.mjs (the upstream PM repo) against the RENDERED templates (default config).
// Only the infra-backup guards of upstream (infra/server inventory of the PM server) are not ported: they describe one server, not the template.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { renderDefault } from './render-helper.mjs';

const out = renderDefault({ runnerPool: {}, ctlRunner: {} });
const POOL = out.dir('deploy/server/runner-pool');
const src = (n) => readFileSync(join(POOL, n), 'utf8');

describe('jit.sh / install.sh / unit - static guards', () => {
  const jit = src('jit.sh');
  test('token: set +x while reading, only via stdin (-K -), never in argv or exported', () => {
    const readTok = jit.slice(jit.indexOf('read_token() {'), jit.indexOf('api() {'));
    assert.match(readTok, /^\s*local -; set \+x$/m);
    const api = jit.slice(jit.indexOf('api() {'), jit.indexOf('fw() {'));
    assert.match(api, /local -; set \+x/);
    assert.match(api, /-K -/);
    assert.match(api, /<<<"header = \\"Authorization: Bearer \$token\\""/);
    assert.ok(!/Authorization/.test(api.replace(/<<<.*$/m, '')), 'Authorization only in the here-string');
    assert.ok(!/export[^\n]*(TOKEN|token)/.test(jit), 'token never exported');
    assert.match(jit, /TOKEN_FILE="\$CONFIG\/factory-token"/);
    assert.match(jit, /root:600/);
  });
  test('job user: nologin, only its group, no sudo groups, no sudoers; the forbidden list = built-in + project groups', () => {
    assert.match(jit, /USER_NAME="tjob-\$SLOT"/);
    assert.match(jit, /useradd --system --no-create-home .*--gid "\$GROUP" --no-user-group --shell \/usr\/sbin\/nologin/);
    const forb = /FORBIDDEN_GROUPS=\(([^)]*)\)/.exec(jit)[1].split(/\s+/);
    for (const g of ['sudo', 'admin', 'wheel', 'docker', 'lxd', 'adm', 'systemd-journal']) assert.ok(forb.includes(g), g);
    assert.match(jit, /\[ "\$groups" = " \$GROUP " \] \|\| die/);
    assert.match(jit, /sudoers/);
    const extra = renderDefault({ runnerPool: { forbiddenGroups: ['svc-deploy'] } }).text('deploy/server/runner-pool/jit.sh');
    assert.ok(/FORBIDDEN_GROUPS=\(([^)]*)\)/.exec(extra)[1].split(/\s+/).includes('svc-deploy'));
  });
  test('cleanup in trap; persistence removed (cron, at, linger, processes, user)', () => {
    assert.match(jit, /trap 'cleanup_slot "\$SLOT"' EXIT/);
    const cl = jit.slice(jit.indexOf('cleanup_slot() {'), jit.indexOf('case "${1:-}" in'));
    for (const want of ['pkill -KILL -u', 'disable-linger', '/var/spool/cron/crontabs/', 'atjobs', 'fw del', 'userdel', 'rm -rf --']) assert.ok(cl.includes(want), want);
  });
  test('egress: job uid jumps into the configured chains, fail closed when they are missing', () => {
    for (const c of ['TEAMWAIN_CI_OUT', 'TEAMWAIN_CI_NAT', 'TEAMWAIN_CI_OUT6']) assert.ok(jit.includes(c), c);
    assert.match(jit, /fail closed/);
  });
  test('JIT config only in the environment of run, never argv; control and deploy labels refused; repos limited by a regex', () => {
    assert.match(jit, /export ACTIONS_RUNNER_INPUT_JITCONFIG="\$cfg"/);
    assert.ok(!/--jitconfig/.test(jit));
    assert.match(jit, /DENIED_LABELS=" teamwain-ctl teamwain-deploy "/);
    assert.match(jit, /REPO_RE='\^\(acme\/demo\)\$'/);
  });
  test('install.sh: --sha/--expected/--dry-run, root-owned source, files list includes the manager sources, never touches fixed runners', () => {
    const ins = src('install.sh');
    for (const o of ['--sha)', '--expected)', '--dry-run)', '--runner-sha256)']) assert.ok(ins.includes(o), o);
    assert.match(ins, /is not owned by root/);
    assert.match(ins, /FILES=\(decide\.mjs jit\.sh pool\.mjs pool-github\.mjs pool\.config\.json\)/);
    for (const f of ['decide.mjs', 'pool.mjs', 'pool-github.mjs', 'pool.config.json', 'jit.sh']) assert.ok(out.text(`deploy/server/runner-pool/${f}`), `${f} is rendered next to install.sh`);
    const r = spawnSync('bash', [join(POOL, 'install.sh'), '--dry-run', '--no-systemctl'], { encoding: 'utf8' });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /missing --sha/);
  });
  // POUCENI (upstream #2051): the .NET runner needs read on every parent of $JOB/runner - 711 made every pool runner exit without a job.
  test('state dirs: $STATE and $STATE/jobs 755 (readable parents), ids and slot dir stay 700', () => {
    const ins = src('install.sh');
    assert.match(ins, /^run install -d -o root -g root -m 755 "\$STATE" "\$STATE\/jobs"$/m);
    assert.match(ins, /^run install -d -o root -g root -m 700 "\$CONFIG" "\$STATE\/ids"$/m);
    assert.match(jit, /^\s*install -d -m 755 -o root -g root "\$STATE\/jobs"$/m);
    assert.match(jit, /^\s*install -d -m 700 -o root -g root "\$STATE\/ids"$/m);
    assert.match(jit, /^\s*install -d -m 700 -o "\$USER_NAME" -g "\$GROUP" "\$JOB" /m);
    for (const [name, text] of [['install.sh', ins], ['jit.sh', jit]]) assert.ok(!/-m 711[^\n]*\$STATE/.test(text.replace(/^\s*#.*$/gm, '')), `${name}: no 711 on state dirs`);
  });
  test('unit: Restart=always, root manager, KillMode=process, sandbox, no token in the unit', () => {
    const u = src('teamwain-runner-pool.service');
    for (const l of ['Restart=always', 'User=root', 'KillMode=process', 'NoNewPrivileges=yes', 'PrivateTmp=yes', 'ProtectHome=read-only', 'UMask=0077', 'CPUQuota=20%', 'MemoryMax=256M']) assert.ok(u.split('\n').includes(l), l);
    assert.match(u, /^ExecStart=@NODE@ @PREFIX@\/pool\.mjs$/m);
    assert.match(u, /^Wants=teamwain-ci-firewall\.service$/m);
    assert.ok(!/github_pat|factory-token=/.test(u));
  });
  test('the rendered pool.config.json loads (the same loadConfig the manager uses) and the rendered sources are the core/runners files byte for byte', async () => {
    const { loadConfig } = await import('../pool.mjs');
    assert.equal(loadConfig(join(POOL, 'pool.config.json')).mode, 'shadow');
    for (const f of ['decide.mjs', 'pool.mjs', 'pool-github.mjs']) assert.equal(src(f), readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'), f);
  });
});
