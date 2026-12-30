// T4b: the rendered server templates of the release-train timer and the pulse probe (units, install.sh, README), the cron switch of the caller workflows, `init` options.
// install.sh is run ONLY with --dry-run (or a refused user): nothing is installed, no systemd is touched.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseProjectConfig } from '#core/config/index.mjs';
import { buildPlan } from '../plan.mjs';
import { runInit, starterConfig } from '../init.mjs';
import { renderTimerTemplates } from '../server-timer.mjs';
import { renderPulseTemplates } from '../server-pulse.mjs';
import { stripTimerCrons } from '../workflows.mjs';

const cfg = (servers, patch = (c) => c) => parseProjectConfig(patch({ ...starterConfig({ repo: 'acme/demo', deploy: 'none' }), server: {}, servers }));
const render = (servers, patch) => { const r = renderTimerTemplates(cfg(servers, patch)); assert.deepEqual(r.errors, []); return Object.fromEntries(r.files.map((f) => [f.path.replace('deploy/server/release-timer/', ''), f])); };
const WIN32 = process.platform === 'win32';

describe('release-timer templates', () => {
  const files = render({ releaseTimer: {} });
  test('the seven units, install.sh and README are rendered, nothing is left over', () => {
    assert.deepEqual(Object.keys(files).sort(), ['README.md', 'install.sh', 'teamwain-release-captain-event.service', 'teamwain-release-captain-event.timer', 'teamwain-release-captain.service', 'teamwain-release-captain.timer', 'teamwain-release-notify@.service', 'teamwain-release-window.service', 'teamwain-release-window.timer']);
    for (const f of Object.values(files)) assert.deepEqual([...f.text.matchAll(/@([A-Z][A-Z0-9_]*)@/g)].map((m) => m[1]).filter((k) => k !== 'NODE'), [], f.template);
    assert.equal(files['install.sh'].mode, 0o755);
  });
  test('hardening of the units is 1:1 with upstream; the code runs from the Dispatcher snapshot', () => {
    for (const n of ['captain', 'window', 'captain-event']) {
      const t = files[`teamwain-release-${n}.service`].text;
      for (const l of ['Type=oneshot', 'NoNewPrivileges=yes', 'PrivateTmp=yes', 'ProtectSystem=strict', 'ProtectHome=read-only', 'ProtectKernelTunables=yes', 'ProtectControlGroups=yes', 'TimeoutStartSec=120', 'OnFailure=teamwain-release-notify@%n.service']) assert.ok(t.includes(l), `${n}: ${l}`);
      assert.match(t, /^ExecStart=@NODE@ \/opt\/teamwain-dispatch\/core\/ops\/release-timer-cli\.mjs /m);
      assert.doesNotMatch(t, /TOKEN|PAT|ghp_/); // no secret in a unit
    }
    assert.match(files['teamwain-release-notify@.service'].text, /notify-failure\.mjs %i/);
  });
  test('calendars: hourly slot, window hours and event minutes come from the config (time zone in OnCalendar)', () => {
    assert.match(files['teamwain-release-captain.timer'].text, /^OnCalendar=\*-\*-\* 00\.\.23:30:00 UTC$/m);
    assert.equal([...files['teamwain-release-window.timer'].text.matchAll(/^OnCalendar=\*-\*-\* (\d\d):00:00 UTC$/gm)].map((m) => m[1]).join(','), '07,08,10,12,14,16,18,20');
    assert.match(files['teamwain-release-captain-event.timer'].text, /^OnCalendar=\*-\*-\* \*:00,10,20,40,50:00 UTC$/m);
    const custom = render({ releaseTimer: { windowHours: [9, 15], captainSlotMinute: 45, captainEventMinutes: [5, 25] } }, (c) => ({ ...c, project: { ...c.project, timezone: 'Europe/Prague' } }));
    assert.match(custom['teamwain-release-captain.timer'].text, /00\.\.23:45:00 Europe\/Prague/);
    assert.equal([...custom['teamwain-release-window.timer'].text.matchAll(/^OnCalendar=\*-\*-\* (\d\d):00:00/gm)].map((m) => m[1]).join(','), '09,15');
    assert.match(custom['teamwain-release-captain-event.timer'].text, /\*:05,25:00 Europe\/Prague/);
  });
  test('values: unit prefix and user follow `server`, an own value wins; bad configs fail closed', () => {
    const own = render({ releaseTimer: { unitPrefix: 'acme', user: 'acme-rel', configDir: '/etc/acme-rel' } }, (c) => ({ ...c, server: { unitPrefix: 'srv', user: 'srvuser' } }));
    assert.ok('acme-release-captain.service' in own);
    assert.match(own['acme-release-captain.service'].text, /^User=acme-rel$/m);
    assert.match(own['install.sh'].text, /^CONFIG_DIR=\/etc\/acme-rel$/m);
    const inherited = render({ releaseTimer: {} }, (c) => ({ ...c, server: { unitPrefix: 'srv', user: 'srvuser' } }));
    assert.match(inherited['srv-release-captain.service'].text, /^User=srvuser$/m);
    const bad = (servers, c = (x) => x) => renderTimerTemplates(cfg(servers, c)).errors.join();
    assert.match(bad({ releaseTimer: { user: 'runner' } }), /forbidden user runner/);
    assert.match(bad({ releaseTimer: { captainEventMinutes: [30, 10] } }), /must not contain captainSlotMinute/);
    assert.match(renderTimerTemplates({ ...cfg({ releaseTimer: {} }), server: undefined }).errors.join(), /needs `server`/);
    assert.deepEqual(renderTimerTemplates(cfg({ ctlRunner: {} })).files, []); // no section = nothing
  });
  test('README: the user is never the runner user; the token mode 600', () => {
    assert.match(files['README.md'].text, /never runner/);
    assert.match(files['README.md'].text, /useradd/);
    assert.match(files['README.md'].text, /mode \*\*600\*\*/);
  });
});

describe('install.sh (--dry-run / refused user only)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'timer-install-'));
  const t = render({ releaseTimer: {} });
  const sh = join(dir, 'install.sh');
  writeFileSync(sh, t['install.sh'].text, { mode: 0o755 });
  for (const [n, f] of Object.entries(t)) if (n.endsWith('.service') || n.endsWith('.timer')) writeFileSync(join(dir, n), f.text);
  const install = (args, env = {}) => { const r = spawnSync('bash', [sh, ...args], { encoding: 'utf8', env: { PATH: process.env.PATH, ...env } }); return { code: r.status, stdout: r.stdout, stderr: r.stderr }; };
  test('bash syntax is valid', { skip: WIN32 }, () => assert.equal(spawnSync('bash', ['-n', sh]).status, 0));
  test('install.sh the forbidden user → exit 1 with a clear message, nothing is installed', { skip: WIN32 }, () => {
    for (const extra of [['--dry-run'], ['--no-systemctl'], []]) {
      const r = install(['--user', 'x', ...extra]); // `--user` is not an option any more: the user is fixed by the config
      assert.equal(r.code, 1, extra.join(' '));
    }
    const forbidden = join(dir, 'forbidden.sh');
    writeFileSync(forbidden, t['install.sh'].text.replace(/^RUN_USER=.*$/m, 'RUN_USER=runner'), { mode: 0o755 });
    for (const extra of [['--dry-run'], ['--no-systemctl'], []]) {
      const r = spawnSync('bash', [forbidden, ...extra], { encoding: 'utf8', env: { PATH: process.env.PATH } });
      assert.equal(r.status, 1, extra.join(' '));
      assert.match(r.stderr, /user runner is forbidden/);
      assert.match(r.stderr, /Nothing was installed/);
    }
  });
  test('a user that owns a runner with the label → exit 1; a runner without the label does not block him', { skip: WIN32 }, () => {
    const units = join(dir, 'units'); mkdirSync(units);
    const rdir = join(dir, 'runner-ci'); mkdirSync(rdir);
    writeFileSync(join(rdir, '.runner'), '{"agentName":"x","labels":["self-hosted","teamwain-runner"]}');
    writeFileSync(join(units, 'actions.runner.acme-demo.ci.service'), `[Service]\nUser=teamwain\nWorkingDirectory=${rdir}\n`);
    for (const extra of [['--dry-run'], []]) {
      const r = install([...extra, '--runner-units-dir', units]);
      assert.equal(r.code, 1, extra.join(' '));
      assert.match(r.stderr, /owns an actions-runner with the label teamwain-runner/);
    }
    writeFileSync(join(rdir, '.runner'), '{"agentName":"x","labels":["self-hosted","other"]}');
    const ok = install(['--dry-run', '--runner-units-dir', units]);
    assert.doesNotMatch(ok.stderr, /forbidden|owns an actions-runner/);
  });
  test('--dry-run prints what it would do and writes nothing', { skip: WIN32 }, () => {
    const units = join(dir, 'units2'); mkdirSync(units);
    const r = install(['--dry-run', '--no-systemctl', '--unit-dir', units, '--node', process.execPath], {});
    // the user `teamwain` normally does not exist on a test machine: the run ends at the existence check, never at a write
    assert.ok(r.code === 0 || /does not exist/.test(r.stderr), r.stderr);
    assert.doesNotMatch(r.stdout, /^(?!\[dry-run\])\s*install -m/m);
  });
});

describe('the cron switch of the caller workflows', () => {
  const plan = (servers, patch) => buildPlan(cfg(servers, patch), { vars: { teamwainDir: '/srv/pin' }, ref: 'v0.1.0' });
  const get = (p, name) => p.files.find((f) => f.path === `.github/workflows/${name}`)?.text;
  test('default (enabled: false or no section): the crons stay (T74f: in the time zone of the project, here UTC)', () => {
    for (const p of [plan({ releaseTimer: {} }), plan({ releaseTimer: { enabled: false } }), plan(undefined, (c) => { const { servers, ...rest } = c; return rest; })]) {
      assert.equal(p.errors.length, 0);
      assert.match(get(p, 'teamwain-captain.yml'), /^ {2}schedule:\n {4}- cron: '30 11 \* \* \*'/m);
      assert.match(get(p, 'teamwain-window.yml'), /^ {2}schedule:/m);
    }
  });
  test('enabled: true → no `schedule:` in the captain and the window, workflow_dispatch stays, other crons stay', () => {
    const p = plan({ releaseTimer: { enabled: true } });
    assert.deepEqual(p.errors, []);
    for (const n of ['teamwain-captain.yml', 'teamwain-window.yml']) {
      const t = get(p, n);
      assert.doesNotMatch(t.replace(/^\s*#.*$/gm, ''), /schedule:|cron:/, n);
      assert.match(t, /^ {2}workflow_dispatch:/m);
      assert.doesNotMatch(t, /TIMER-CRON/);
    }
    assert.match(get(p, 'teamwain-nightly.yml'), /cron:/); // a cron that is not the timer's job stays
  });
  test('stripTimerCrons needs the markers (the cron must not silently stay)', () => {
    assert.throws(() => stripTimerCrons('on:\n  schedule:\n    - cron: x\n', 'w'), /markers are missing/);
  });
});

describe('pulse templates and init options', () => {
  test('the pulse units: shadow (no OnFailure), read-only mount of the Dispatcher state, own state directory', () => {
    const r = renderPulseTemplates(cfg({ pulse: {} }));
    assert.deepEqual(r.errors, []);
    const svc = r.files.find((f) => f.path.endsWith('pulse-probe.service')).text;
    assert.doesNotMatch(svc.replace(/^#.*$/gm, ''), /OnFailure/);
    for (const l of ['StateDirectory=teamwain-pulse', 'RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX', 'ProtectSystem=strict', 'NoNewPrivileges=yes']) assert.ok(svc.includes(l), l);
    assert.match(svc, /^BindReadOnlyPaths=\/var\/lib\/teamwain-dispatch:\S+\/\.teamwain\/state$/m);
    assert.match(r.files.find((f) => f.path.endsWith('.timer')).text, /^OnCalendar=\*-\*-\* \*:07\/10:00 UTC$/m);
    assert.deepEqual(renderPulseTemplates(cfg({ ctlRunner: {} })).files, []);
  });
  test('runInit with releaseTimer / pulse writes `server` + the sections (the timer starts OFF) and the files; repeated plan is stable', () => {
    const dir = mkdtempSync(join(tmpdir(), 'timer-init-'));
    const r = runInit({ dir, repo: 'acme/demo', teamwainDir: join(import.meta.dirname, '..', '..', '..'), releaseTimer: true, pulse: true });
    assert.equal(r.code, 0, r.lines.join('\n'));
    const c = JSON.parse(readFileSync(join(dir, 'teamwain.config.json'), 'utf8'));
    assert.deepEqual(c.servers, { releaseTimer: { enabled: false }, pulse: {} });
    assert.deepEqual(c.server, {});
    for (const f of ['deploy/server/release-timer/install.sh', 'deploy/server/release-timer/teamwain-release-window.timer', 'deploy/server/pulse/teamwain-pulse-probe.timer', 'deploy/server/dispatcher/install.sh']) assert.ok(readFileSync(join(dir, f), 'utf8').length > 0, f);
    assert.match(readFileSync(join(dir, '.github/workflows/teamwain-captain.yml'), 'utf8'), /^ {2}schedule:/m, 'the timer starts switched off: the cron stays');
  });
});
