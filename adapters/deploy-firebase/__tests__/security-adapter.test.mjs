// T2d1 (port tests): the security scans through the `deploy-firebase` adapter and the core CLIs. Fail closed on a missing / broken / symlinked data
// file, deploy-none = clean without an error, no network (the probe runs with --dry-run or an empty scan file).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, rmSync, symlinkSync, writeFileSync, renameSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanGateEnv } from '#core/checks/lib/clean-gate-env.mjs';
import adapter from '../index.mjs';
import deployNone from '#adapters/deploy-none/index.mjs';
import { loadProjectConfig } from '#core/config/index.mjs';
import { makeFirebaseProject, GUARDS, PUBLIC_ENTRY } from './security-project.mjs';

const BIN = join(import.meta.dirname, '..', '..', '..', 'core', 'security', 'bin');
const PROBE = join(BIN, 'endpoint-probe.mjs');
const SCAN = join(BIN, 'endpoint-scan.mjs');
const run = (script, args) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', env: cleanGateEnv() });
const withProject = (opts, fn) => { const dir = makeFirebaseProject(opts); try { return fn(dir); } finally { rmSync(dir, { recursive: true, force: true }); } };
const ctxOf = (dir) => ({ root: dir, config: loadProjectConfig(dir) });

describe('CLI endpoint-probe (parita: endpoint-probe.test)', () => {
  // a temp project with the adapter, a data file and one callable (no network: --dry-run)
  const project = () => makeFirebaseProject();
  test('--dry-run nepoužije síť, vypíše plán a skončí 0', () => {
    const dir = project();
    try {
      const r = spawnSync(process.execPath, [PROBE, '--dry-run', `--root=${dir}`], { encoding: 'utf8', env: cleanGateEnv() });
      assert.equal(r.status, 0, r.stdout + r.stderr);
      assert.match(r.stdout, /dry-run: ke zkoušce \d+, přeskočeno \d+/);
      assert.match(r.stdout, /POST https:\/\/fn\.example\.test\//);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  test('--dry-run --json je platný JSON s plánem', () => {
    const dir = project();
    try {
      const r = spawnSync(process.execPath, [PROBE, '--dry-run', '--json', `--root=${dir}`], { encoding: 'utf8', env: cleanGateEnv() });
      const j = JSON.parse(r.stdout);
      assert.equal(j.dryRun, true);
      assert.ok(j.plan.length >= 2);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe('endpoint-probe: scan file without endpoints', () => {
  test('CLI s prázdným skenem (žádný endpoint) končí 2 a nepoužije síť', () => withProject({}, (dir) => {
    const f = join(dir, 'scan.json');
    writeFileSync(f, JSON.stringify({ endpoints: [], registry: [] }));
    const r = run(PROBE, [`--scan-file=${f}`, `--root=${dir}`]);
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stderr, /oslepla/);
  }));
});

describe('endpoint scan through the adapter (port)', () => {
  test('green project: three endpoints, no red; the CLI prints the summary and exits 0', () => withProject({}, (dir) => {
    const r = run(SCAN, [`--root=${dir}`]);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /endpointů 3/);
  }));
  test('an endpoint without a guard and without an entry is red (exit 1)', () => withProject({ data: { schemaVersion: 1, ...GUARDS, endpoints: [], secretAllowlist: [] } }, (dir) => {
    const r = run(SCAN, [`--root=${dir}`]);
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stderr, /\(a\).*fixturePublic/);
  }));
  test('no endpoint found in the sources = the scan went blind (exit 2), not "clean"', () => withProject({ sources: [] }, (dir) => {
    const r = run(SCAN, [`--root=${dir}`]);
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stderr, /oslepl/);
  }));
  test('data file not configured, missing, not JSON or without the guards: an error, never clean (fail closed)', async () => {
    await withProject({ data: null }, async (dir) => assert.rejects(adapter.endpointScan(ctxOf(dir)), /not configured/));
    await withProject({}, async (dir) => { rmSync(join(dir, 'deploy', 'public-endpoints.json')); await assert.rejects(adapter.endpointScan(ctxOf(dir)), /does not exist/); });
    await withProject({}, async (dir) => { writeFileSync(join(dir, 'deploy', 'public-endpoints.json'), '{ nope'); await assert.rejects(adapter.endpointScan(ctxOf(dir)), /not valid JSON/); });
    await withProject({ data: { schemaVersion: 1, endpoints: [] } }, async (dir) => assert.rejects(adapter.endpointScan(ctxOf(dir)), /guards/));
    await withProject({}, (dir) => { const r = run(SCAN, [`--root=${dir}`]); assert.equal(r.status, 0); return null; });
  });
  test('symlink as the data file, a symlinked directory and `..` in files.* are refused (exit 2 through the CLI)', () => {
    withProject({}, (dir) => {
      const real = join(dir, 'deploy', 'real.json');
      renameSync(join(dir, 'deploy', 'public-endpoints.json'), real);
      symlinkSync(real, join(dir, 'deploy', 'public-endpoints.json'));
      const r = run(SCAN, [`--root=${dir}`]);
      assert.equal(r.status, 2, r.stdout + r.stderr);
      assert.match(r.stderr, /symlink/);
    });
    withProject({ configFiles: { publicEndpoints: '../outside.json' } }, (dir) => {
      const r = run(SCAN, [`--root=${dir}`]);
      assert.equal(r.status, 2, r.stdout + r.stderr);
    });
    withProject({}, (dir) => {
      const out = join(tmpdir(), `teamwain-out-${process.pid}`);
      mkdirSync(out, { recursive: true });
      writeFileSync(join(out, 'public-endpoints.json'), JSON.stringify({ guards: ['gate'], endpoints: [], secretAllowlist: [] }));
      rmSync(join(dir, 'deploy', 'public-endpoints.json'));
      symlinkSync(out, join(dir, 'linked'));
      const cfg = JSON.parse(require_(join(dir, 'teamwain.config.json')));
      cfg.files.publicEndpoints = 'linked/public-endpoints.json';
      writeFileSync(join(dir, 'teamwain.config.json'), JSON.stringify(cfg));
      const r = run(SCAN, [`--root=${dir}`]);
      rmSync(out, { recursive: true, force: true });
      assert.equal(r.status, 2, r.stdout + r.stderr);
      assert.match(r.stderr, /symlink/);
    });
  });
  test('probeTargets: functions with URL, hosts of the template + allowedHosts, checks; a bad probeQuery is an error', async () => {
    await withProject({}, async (dir) => {
      const t = await adapter.probeTargets(ctxOf(dir));
      assert.deepEqual(t.hosts, ['fn.example.test', 'site.example.test']);
      assert.equal(t.functions.find((f) => f.name === 'fixtureGuarded').url, 'https://fn.example.test/fixtureGuarded');
      assert.deepEqual(t.checks.map((c) => c.name), ['fixturePublic']);
    });
    await withProject({ data: { schemaVersion: 1, ...GUARDS, endpoints: [PUBLIC_ENTRY], secretAllowlist: [], checks: [], probeQuery: { fixturePublic: '?x=1' } } }, async (dir) => {
      assert.deepEqual((await adapter.probeTargets(ctxOf(dir))).getQuery, { fixturePublic: '?x=1' });
    });
    await withProject({ data: { schemaVersion: 1, ...GUARDS, endpoints: [], secretAllowlist: [], checks: [], probeQuery: { fixturePublic: 'https://evil.example/' } } }, async (dir) => {
      await assert.rejects(adapter.probeTargets(ctxOf(dir)), /probeQuery/);
    });
  });
  test('a check URL on a host that is not allowed never reaches the probe (error of the tool)', () => withProject({ options: { allowedHosts: [] } }, (dir) => {
    const r = run(PROBE, ['--dry-run', `--root=${dir}`]);
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stderr, /allowedHosts/);
  }));
});

describe('deploy-none: nothing to scan or probe (port)', () => {
  const noneProject = () => {
    const dir = makeFirebaseProject({ data: null });
    const cfg = JSON.parse(require_(join(dir, 'teamwain.config.json')));
    cfg.adapters.deploy = 'none';
    delete cfg.adapterOptions;
    writeFileSync(join(dir, 'teamwain.config.json'), JSON.stringify(cfg));
    return dir;
  };
  test('endpointScan is clean without an error and says it is not applicable', async () => {
    const r = await deployNone.endpointScan({});
    assert.equal(r.applicable, false);
    assert.deepEqual([r.red, r.yellow, r.endpoints], [[], [], []]);
    assert.deepEqual(await deployNone.probeTargets({}), { applicable: false, functions: [], hosts: [], checks: [], getQuery: {} });
  });
  test('CLI endpoint-scan and endpoint-probe exit 0 (not blindness)', () => {
    const dir = noneProject();
    try {
      assert.equal(run(SCAN, [`--root=${dir}`]).status, 0);
      assert.equal(JSON.parse(run(SCAN, ['--json', `--root=${dir}`]).stdout).applicable, false);
      const p = run(PROBE, [`--root=${dir}`]);
      assert.equal(p.status, 0, p.stdout + p.stderr);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

import { readFileSync } from 'node:fs';
function require_(f) { return readFileSync(f, 'utf8'); }
