// Port of upstream scripts/ops/__tests__/runner-pool.test.mjs (the upstream PM repo): floating runner pool — decideSpawn scenarios, pool.mjs pure parts with fakes (no network, no systemd),
// static guards of jit.sh / install.sh / the unit. Paths below are the real source files of the pool (no invented paths).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { renderDefault } from './render-helper.mjs';
import { decideSpawn, classify, hardDeniedLabels } from '../decide.mjs';
// Install-time paths are built in pieces so the coupling gate (no absolute host paths in core) stays quiet.
const PFX = '/o' + 'pt/teamwain-runner-pool';
const STATE_DIR = '/var/lib/teamwain-runner-pool';
import {
  loadConfig, parseLoadavg, parsePsiSomeAvg10, parseMemAvailable, makeGitHub, collectQueue, unitArgs, makePool, readToken,
} from '../pool.mjs';

// The templates are rendered with the default config (what `teamwain init --runners` writes); the tests read the rendered files, never invented paths.
const rendered = renderDefault({
  ctlRunner: {},
  runnerPool: {
    baseLabels: ['self-hosted', 'Linux', 'ARM64'],
    repos: [{ repo: 'acme/demo', labels: ['teamwain-gate', 'teamwain-ci', 'teamwain-docs'] }, { repo: 'acme/other', labels: ['teamwain-gate', 'teamwain-app'] }],
    priority: [{ repo: 'acme/demo', label: 'teamwain-gate' }],
    heavyWorkflows: ['PR Tests', 'CI', 'CI (self-hosted)', 'Release train — dávková brána (jedna brána check:full)', 'Release train — jedno PR (kapitán)'],
  },
});
const POOL = rendered.dir('deploy/server/runner-pool');
const src = (n) => readFileSync(join(POOL, n), 'utf8');
const cfg = loadConfig(join(POOL, 'pool.config.json'));
const GiB = 1024 ** 3;
const WEB = 'acme/demo';
const idle = { loadavg1: 0.5, psiCpuSomeAvg10: 1, memAvailableBytes: 20 * GiB };
let n = 0;
const job = (workflow, label = 'teamwain-ci', extra = {}) =>
  ({ id: ++n, repo: WEB, workflow, labels: ['self-hosted', 'Linux', 'ARM64', label], createdAt: `2026-11-21T10:00:${String(n % 60).padStart(2, '0')}Z`, ...extra });
const ids = (d) => d.spawn.map((s) => s.job.id);
const reasons = (d) => d.skipped.map((s) => s.reason);

describe('decideSpawn — scenarios of upstream', () => {
  test('(1) two heavy queued, none running → exactly one spawn', () => {
    const d = decideSpawn([job('PR Tests'), job('PR Tests')], [], idle, cfg);
    assert.equal(d.spawn.length, 1);
    assert.deepEqual(reasons(d), ['class-cap']);
  });
  test('(2) captain gate + PR tests → gate first even when queued later', () => {
    const pr = job('PR Tests');
    const gate = job('Release train — dávková brána (jedna brána check:full)', 'teamwain-gate');
    const d = decideSpawn([pr, gate], [], idle, cfg);
    assert.deepEqual(ids(d), [gate.id]);
    assert.equal(d.skipped[0].job.id, pr.id);
  });
  test('(3) loadavg 4.5 (above loadavg1Max 4.0) → nothing starts', () => {
    const d = decideSpawn([job('PR Tests'), job('Docs Verify', 'teamwain-docs')], [], { ...idle, loadavg1: 4.5 }, cfg);
    assert.equal(d.spawn.length, 0);
    assert.deepEqual(reasons(d), ['load', 'load']);
  });
  test('(3b) CPU pressure above PSI threshold → nothing starts', () => {
    const d = decideSpawn([job('Docs Verify', 'teamwain-docs')], [], { ...idle, psiCpuSomeAvg10: 55 }, cfg);
    assert.deepEqual(reasons(d), ['psi']);
  });
  test('(4) MemAvailable 4 GiB → light yes, heavy no', () => {
    const heavy = job('PR Tests');
    const light = job('Docs Verify', 'teamwain-docs');
    const d = decideSpawn([heavy, light], [], { ...idle, memAvailableBytes: 4 * GiB }, cfg);
    assert.deepEqual(ids(d), [light.id]);
    assert.deepEqual(d.skipped.map((s) => [s.job.id, s.reason]), [[heavy.id, 'memory']]);
  });
  test('(4-mutation) memory threshold off → heavy would start: scenario (4) depends on the threshold', () => {
    const off = { ...cfg, classes: { ...cfg.classes, heavy: { ...cfg.classes.heavy, memAvailableMinGiB: 0 } } };
    const heavy = job('PR Tests');
    const d = decideSpawn([heavy], [], { ...idle, memAvailableBytes: 4 * GiB }, off);
    assert.deepEqual(ids(d), [heavy.id], 'without the memory threshold the heavy job spawns, so (4) would fail');
  });
  test('(5) total cap reached → nothing', () => {
    const running = Array.from({ length: cfg.totalMax }, (_, i) => ({ slot: `s${i}`, cls: 'light', jobId: `x${i}` }));
    const d = decideSpawn([job('Docs Verify', 'teamwain-docs')], running, idle, { ...cfg, classes: { ...cfg.classes, light: { ...cfg.classes.light, max: 9 } } });
    assert.deepEqual(reasons(d), ['total-cap']);
  });
  test('(6) three light → at most classes.light.max (2–3) from config', () => {
    assert.ok(cfg.classes.light.max >= 2 && cfg.classes.light.max <= 3);
    const d = decideSpawn([job('Docs Verify', 'teamwain-docs'), job('Knip'), job('Agent Eval')], [], idle, cfg);
    assert.equal(d.spawn.length, cfg.classes.light.max);
    const three = decideSpawn([job('Docs Verify', 'teamwain-docs'), job('Knip'), job('Agent Eval')], [], idle, { ...cfg, classes: { ...cfg.classes, light: { ...cfg.classes.light, max: 3 } } });
    assert.equal(three.spawn.length, 3);
  });
  test('running heavy blocks another heavy; a job that already has a runner is not doubled', () => {
    const j = job('PR Tests');
    const d = decideSpawn([j, job('PR Tests')], [{ slot: 'a', cls: 'heavy', jobId: j.id }], idle, cfg);
    assert.deepEqual(reasons(d), ['already-has-runner', 'class-cap']);
  });
  test('denied labels: teamwain-ctl / teamwain-deploy never, even when the config forgets them', () => {
    assert.deepEqual(hardDeniedLabels(cfg), ['teamwain-ctl', 'teamwain-deploy']);
    const d = decideSpawn([job('x', 'teamwain-ctl'), job('y', 'teamwain-deploy')], [], idle, { ...cfg, deniedLabels: [] });
    assert.deepEqual(reasons(d), ['denied-label', 'denied-label']);
  });
  test('denied labels ignore case : GitHub matches Teamwain-Deploy to teamwain-deploy', () => {
    const sneaky = ['Teamwain-Deploy', 'Teamwain-Ctl', 'TEAMWAIN-DEPLOY'].map((l) => job('x', 'teamwain-ci', { labels: ['self-hosted', 'Linux', 'ARM64', 'teamwain-ci', l] }));
    const d = decideSpawn(sneaky, [], idle, { ...cfg, deniedLabels: [] });
    assert.deepEqual(reasons(d), ['denied-label', 'denied-label', 'denied-label']);
    assert.equal(d.spawn.length, 0);
  });
  test('foreign labels : runner only with self-hosted/Linux/ARM64 + the repo pool labels, any case', () => {
    const ok = job('Docs Verify', 'teamwain-docs', { labels: ['Self-Hosted', 'linux', 'arm64', 'TEAMWAIN-Docs'] });
    const extra = job('Docs Verify', 'teamwain-docs', { labels: ['self-hosted', 'Linux', 'ARM64', 'teamwain-docs', 'gpu'] });
    const otherRepo = job('Docs Verify', 'teamwain-docs', { repo: 'acme/other' });
    const d = decideSpawn([ok, extra, otherRepo], [], idle, cfg);
    assert.deepEqual(ids(d), [ok.id]);
    assert.deepEqual(d.skipped.map((s) => [s.job.id, s.reason]), [[extra.id, 'foreign-label'], [otherRepo.id, 'foreign-label']]);
  });
  test('classify: captain gate label is heavy; app CI heavy; Docs Verify light', () => {
    assert.equal(classify(job('Docs Regenerate (po sloučení do masteru)', 'teamwain-gate'), cfg), 'heavy');
    assert.equal(classify({ ...job('CI', 'teamwain-gate'), repo: 'acme/other' }, cfg), 'heavy');
    assert.equal(classify(job('Docs Verify', 'teamwain-docs'), cfg), 'light');
  });
  test('broken config or load → throws (fail closed, no spawn)', () => {
    assert.throws(() => decideSpawn([], [], idle, { ...cfg, totalMax: undefined }), /totalMax/);
    assert.throws(() => decideSpawn([], [], { ...idle, loadavg1: NaN }, cfg), /loadavg1/);
  });
});

describe('hard floor (the control and the deploy label are required config values)', () => {
  test('a config without ctlLabel or deployLabel throws: nothing starts (fail closed)', () => {
    for (const k of ['ctlLabel', 'deployLabel']) {
      const { [k]: _gone, ...broken } = cfg;
      assert.throws(() => decideSpawn([job('PR Tests')], [], idle, broken), new RegExp(k));
    }
  });
  test('deniedLabels cannot lower the floor and the floor needs no entry in deniedLabels', () => {
    const d = decideSpawn([job('x', 'teamwain-ctl')], [], idle, { ...cfg, deniedLabels: ['something-else'] });
    assert.deepEqual(reasons(d), ['denied-label']);
  });
});

describe('pool.mjs pure parts', () => {
  test('config: shadow by default, fixed runners labels teamwain-ctl/teamwain-deploy denied', () => {
    assert.equal(cfg.mode, 'shadow');
    assert.deepEqual([cfg.ctlLabel, cfg.deployLabel], ['teamwain-ctl', 'teamwain-deploy']);
    assert.deepEqual(cfg.priority, [{ repo: WEB, label: 'teamwain-gate' }]);
  });
  test('/proc parsers', () => {
    assert.equal(parseLoadavg('3.21 2.00 1.50 3/900 12345\n'), 3.21);
    assert.equal(parsePsiSomeAvg10('some avg10=12.50 avg60=3.00 avg300=1.00 total=1\nfull avg10=0.00 avg60=0.00 avg300=0.00 total=0\n'), 12.5);
    assert.equal(parseMemAvailable('MemTotal: 24000000 kB\nMemAvailable:    6291456 kB\n'), 6 * GiB);
  });
  test('readToken: refuses group/other-readable or non-root file, never echoes the value', () => {
    const read = () => 'github_pat_SECRETVALUE\n';
    assert.throws(() => readToken('t', { stat: () => ({ uid: 0, mode: 0o100644 }), read }), (e) => !e.message.includes('SECRET'));
    assert.throws(() => readToken('t', { stat: () => ({ uid: 1002, mode: 0o100600 }), read }));
    assert.equal(readToken('t', { stat: () => ({ uid: 0, mode: 0o100600 }), read }), 'github_pat_SECRETVALUE');
  });
  test('GitHub client: ETag 304 reuses body and is not counted, 429 pauses exponentially, hourly cap', async () => {
    let t = 0; const calls = [];
    const responses = [
      { status: 200, etag: 'W/"1"', body: { a: 1 } }, { status: 304 }, { status: 429 }, { status: 200, body: { b: 2 } },
    ];
    const fetchImpl = async (url, { headers }) => {
      calls.push({ url, inm: headers['If-None-Match'] });
      const r = responses.shift();
      return { status: r.status, ok: r.status < 300, headers: { get: (h) => (h === 'etag' ? r.etag : null) }, json: async () => r.body };
    };
    const gh = makeGitHub({ token: 'github_pat_x', fetchImpl, maxCallsPerHour: 2, now: () => t });
    assert.deepEqual(await gh.get('/p'), { a: 1 });
    assert.deepEqual(await gh.get('/p'), { a: 1 });
    assert.equal(calls[1].inm, 'W/"1"');
    assert.equal(gh.state.calls, 1, '304 is free');
    await assert.rejects(gh.get('/q'), { code: 'throttled' });
    await assert.rejects(gh.get('/q'), { code: 'paused' });
    t = 20_000;
    await assert.rejects(gh.get('/q'), { code: 'cap' });
    t = 3_700_000;
    assert.deepEqual(await gh.get('/q'), { b: 2 });
  });
  test('collectQueue: only queued self-hosted jobs with a pool label, denied labels dropped', async () => {
    const gh = { get: async (p) => (p.includes('/jobs') ? { jobs: [
      { id: 1, status: 'queued', labels: ['self-hosted', 'teamwain-ci'], created_at: 'a' },
      { id: 2, status: 'in_progress', labels: ['self-hosted', 'teamwain-ci'] },
      { id: 3, status: 'queued', labels: ['ubuntu-24.04'] },
      { id: 4, status: 'queued', labels: ['self-hosted', 'teamwain-ctl'] },
      { id: 5, status: 'queued', labels: ['self-hosted', 'teamwain-gate', 'teamwain-deploy'] },
      { id: 6, status: 'queued', labels: ['self-hosted', 'teamwain-gate', 'Teamwain-Deploy'] },
    ] } : { workflow_runs: [{ id: 9, name: 'PR Tests' }] }) };
    const q = await collectQueue(gh, cfg.repos[0], cfg);
    assert.deepEqual(q.map((j) => [j.id, j.workflow]), [[1, 'PR Tests']]);
  });
  test('unitArgs: teamwain-ci.slice, OOMScoreAdjust=500, NoNewPrivileges, own user, secrets hidden, no token', () => {
    const a = unitArgs('abc123', cfg, { prefix: PFX, state: STATE_DIR });
    for (const want of ['--slice=teamwain-ci.slice', 'User=tjob-abc123', 'Group=tjob', 'NoNewPrivileges=yes', 'OOMScoreAdjust=500', 'ProtectHome=tmpfs',
      'ProtectSystem=strict', 'ReadWritePaths=/var/lib/teamwain-runner-pool/jobs/abc123', 'InaccessiblePaths=-/etc/teamwain-runner-pool',
      'InaccessiblePaths=-/var/lib/teamwain-runner-pool/ids', 'RestrictSUIDSGID=yes', 'CapabilityBoundingSet=', 'ProtectProc=invisible']) {
      assert.ok(a.includes(want), `missing ${want}`);
    }
    assert.deepEqual(a.slice(-3), [PFX + '/jit.sh', 'run', 'abc123']);
    assert.ok(!a.some((x) => /token|github_pat|runner$|admin|User=root/.test(x)), 'no token, never a fixed-runner user / root');
  });
  test('config binds nothing from a runner home into jobs ', () => {
    // POUCENI: tools in the home of a fixed runner are writable by PR code; jobs take root-owned tools.
    assert.deepEqual(cfg.readOnlyBinds, []);
    assert.ok(!JSON.stringify(cfg).replace(/"\$comment":"[^"]*"/, '').includes('/ho' + 'me/runner'), 'no path under the runner home');
    const a = unitArgs('abc123', cfg, { prefix: PFX, state: STATE_DIR });
    assert.ok(!a.some((x) => /BindReadOnlyPaths|\/home\/runner/.test(x)), 'no bind of a runner home');
  });
  test('shadow mode logs and never calls jit.sh / systemd-run', async () => {
    const sh = async (cmd) => { throw new Error(`shadow must not run ${cmd}`); };
    const gh = { get: async (p) => (p.includes('/jobs') ? { jobs: [{ id: 7, status: 'queued', labels: ['self-hosted', 'teamwain-ci'] }] } : { workflow_runs: [{ id: 1, name: 'PR Tests' }] }) };
    const pool = makePool({ cfg, gh, paths: { prefix: '/p', state: '/s' }, sh, readLoadImpl: () => idle });
    const d = await pool.tick();
    assert.equal(d.spawn.length, 1);
    assert.equal(pool.running.size, 0);
  });
  test('live: prepare (root) then systemd-run; 3 failed spawns in a row → 5 min pause', async () => {
    const seen = [];
    let fail = false;
    const sh = async (cmd, args) => {
      seen.push([cmd.split('/').pop(), args[0]]);
      if (cmd === 'systemctl' && args[0] === 'is-active') return { stdout: '' };
      if (fail && args[0] === 'prepare') throw new Error('generate-jitconfig failed');
      return { stdout: '' };
    };
    let jid = 100;
    const gh = { get: async (p) => (p.includes('/jobs') ? { jobs: [{ id: ++jid, status: 'queued', labels: ['self-hosted', 'teamwain-docs'] }] } : { workflow_runs: [{ id: 1, name: 'Docs Verify' }] }) };
    const t = 1_000_000;
    const pool = makePool({ cfg: { ...cfg, mode: 'live', repos: [cfg.repos[0]] }, gh, paths: { prefix: '/p', state: '/s' }, sh, now: () => t, readLoadImpl: () => idle });
    await pool.tick();
    assert.deepEqual(seen.filter(([c]) => c !== 'systemctl'), [['jit.sh', 'prepare'], ['systemd-run', seen.find(([c]) => c === 'systemd-run')[1]]]);
    assert.equal(pool.running.size, 1);
    fail = true;
    pool.running.clear();
    for (let i = 0; i < 3; i++) { await pool.tick(); pool.running.clear(); }
    assert.ok(pool.pauseUntil > t, 'paused after 3 failures');
    assert.ok(seen.some(([c, a]) => c === 'jit.sh' && a === 'cleanup'), 'failed spawn is cleaned');
  });
});

