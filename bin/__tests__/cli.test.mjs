// T2i: the real process `bin/teamwain.mjs` — exit codes and usage (the library is covered in core/init/__tests__).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, realpathSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const BIN = join(import.meta.dirname, '..', 'teamwain.mjs');
const run = (...args) => spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8', env: { PATH: process.env.PATH } });
const tmp = () => realpathSync(mkdtempSync(join(tmpdir(), 'teamwain-bin-')));

test('init then sync --check through the process: 0, then a conflicting init exits 1', () => {
  const dir = tmp();
  const init = run('init', '--repo', 'acme/demo', '--teamwain-dir', '/srv/pin', '--dir', dir);
  assert.equal(init.status, 0, init.stdout + init.stderr);
  assert.equal(run('sync', '--check', '--dir', dir).status, 0);
  const again = run('init', '--repo', 'acme/demo', '--dir', dir);
  assert.equal(again.status, 1);
  assert.match(again.stdout, /conflict: teamwain\.config\.json/);
});
test('usage errors exit 2 and print the usage: no command, unknown command, unknown option, option of the other command', () => {
  for (const args of [[], ['bogus'], ['doctor', '--bogus'], ['touches-scope'], ['sync', '--bogus'], ['sync', '--repo', 'a/b'], ['init', '--check'], ['init', 'extra']]) {
    const r = run(...args);
    assert.equal(r.status, 2, args.join(' '));
    assert.match(r.stdout + r.stderr, /usage:/);
  }
});
test('--dry-run writes nothing', () => {
  const dir = tmp();
  assert.equal(run('init', '--repo', 'acme/demo', '--dry-run', '--dir', dir).status, 0);
  assert.deepEqual(readdirSync(dir), []);
});
test('doctor through the process: exit 0 on a fresh project (teamwain outside it), 2 for a missing directory', () => {
  const dir = tmp();
  const root = join(import.meta.dirname, '..', '..');
  assert.equal(run('init', '--repo', 'acme/demo', '--teamwain-dir', root, '--dir', dir).status, 0);
  const ok = run('doctor', '--dir', dir);
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.match(ok.stdout, /doctor: 0 error\(s\)/);
  assert.equal(run('doctor', '--dir', join(dir, 'missing')).status, 2);
});

test('init --sessions: codex writes the Codex starter config, an unknown value fails (exit 2, nothing written), the flag is init-only', () => {
  const dir = tmp();
  const ok = run('init', '--repo', 'acme/demo', '--sessions', 'codex', '--teamwain-dir', '/srv/pin', '--dir', dir);
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  const cfg = JSON.parse(readFileSync(join(dir, 'teamwain.config.json'), 'utf8'));
  assert.equal(cfg.adapters.sessions, 'codex');
  assert.ok(cfg.adapterOptions['sessions-codex']);
  const other = tmp();
  assert.equal(run('init', '--repo', 'acme/demo', '--sessions', 'claude-routines', '--teamwain-dir', '/srv/pin', '--dir', other).status, 0);
  assert.equal(JSON.parse(readFileSync(join(other, 'teamwain.config.json'), 'utf8')).adapters.sessions, 'claude-routines');
  const bad = tmp();
  const r = run('init', '--repo', 'acme/demo', '--sessions', 'gemini', '--dir', bad);
  assert.equal(r.status, 2);
  assert.match(r.stdout + r.stderr, /--sessions must be/);
  assert.deepEqual(readdirSync(bad), []);
  assert.equal(run('sync', '--sessions', 'codex').status, 2);
});

test('init --runners: renders the self-hosted runner server templates and the `servers` config sections; without the flag nothing of it; the flag is init-only', () => {
  const dir = tmp();
  const ok = run('init', '--repo', 'acme/demo', '--runners', '--teamwain-dir', '/srv/pin', '--dir', dir);
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'teamwain.config.json'), 'utf8')).servers, { runnerPool: {}, ctlRunner: {} });
  assert.ok(existsSync(join(dir, 'deploy', 'server', 'runner-pool')) && existsSync(join(dir, 'deploy', 'server', 'ctl-runner')));
  assert.ok(!existsSync(join(dir, 'deploy', 'server', 'dispatcher')), '--runners does not render the dispatcher templates');
  const plain = tmp();
  assert.equal(run('init', '--repo', 'acme/demo', '--teamwain-dir', '/srv/pin', '--dir', plain).status, 0);
  assert.ok(!('servers' in JSON.parse(readFileSync(join(plain, 'teamwain.config.json'), 'utf8'))));
  assert.ok(!existsSync(join(plain, 'deploy', 'server')));
  assert.equal(run('sync', '--runners').status, 2);
});

test('init --release-timer --pulse: writes the `server` section and the timer (switched OFF) / the pulse probe, renders their server templates; without the flags nothing; the flags are init-only', () => {
  const dir = tmp();
  const ok = run('init', '--repo', 'acme/demo', '--release-timer', '--pulse', '--teamwain-dir', '/srv/pin', '--dir', dir);
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  const cfg = JSON.parse(readFileSync(join(dir, 'teamwain.config.json'), 'utf8'));
  assert.deepEqual(cfg.server, {}); // both run the code of the Dispatcher snapshot
  assert.deepEqual(cfg.servers, { releaseTimer: { enabled: false }, pulse: {} }); // the timer starts OFF: the crons of the workflows stay
  assert.ok(existsSync(join(dir, 'deploy', 'server', 'release-timer')) && existsSync(join(dir, 'deploy', 'server', 'pulse')));
  assert.match(readFileSync(join(dir, '.github', 'workflows', 'teamwain-captain.yml'), 'utf8').replace(/\r/g, ''), /schedule:/, 'the cron stays while the timer is off');
  const one = tmp();
  assert.equal(run('init', '--repo', 'acme/demo', '--pulse', '--teamwain-dir', '/srv/pin', '--dir', one).status, 0);
  assert.deepEqual(JSON.parse(readFileSync(join(one, 'teamwain.config.json'), 'utf8')).servers, { pulse: {} });
  assert.ok(!existsSync(join(one, 'deploy', 'server', 'release-timer')));
  const plain = tmp();
  assert.equal(run('init', '--repo', 'acme/demo', '--teamwain-dir', '/srv/pin', '--dir', plain).status, 0);
  assert.ok(!('servers' in JSON.parse(readFileSync(join(plain, 'teamwain.config.json'), 'utf8'))));
  assert.equal(run('sync', '--pulse').status, 2);
  assert.equal(run('sync', '--release-timer').status, 2);
});
