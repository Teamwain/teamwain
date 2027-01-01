// T68: the runner pool of tovarna-dev shares a server with another pool. This test pins that the committed render of
// `servers.runnerPool` (teamwain.config.json) is current and shares no name with the other pool (names are fixtures, no host paths).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseProjectConfig } from '#core/config/index.mjs';
import { renderRunnerTemplates, runnerValues } from '#core/init/server-runners.mjs';

const ROOT = resolve(import.meta.dirname, '..', '..', '..');
const config = parseProjectConfig(JSON.parse(readFileSync(join(ROOT, 'teamwain.config.json'), 'utf8')));
const OTHER_POOL_NAMES = [ // names already taken on the shared server (case-insensitive, substring)
  'pm-runner-pool', 'pm-pool', 'pm-ci', 'pm-ctl', 'pm-deploy', 'pm-release', 'pm-tools', 'pm-arm64', 'pm-docs', 'pmci', 'pmjob', 'pmdeploy', 'pmctl', 'pmrelease', 'pmgate', 'pmsrv',
];

test('T68: the committed render equals the config (no drift)', () => {
  const r = renderRunnerTemplates(config);
  assert.deepEqual(r.errors, []);
  assert.ok(r.files.length > 0);
  for (const f of r.files) assert.equal(readFileSync(join(ROOT, f.path), 'utf8'), f.text, `${f.path} is stale: re-render it`);
});

test('T68: no rendered file or value carries a name of the other pool', () => {
  const r = renderRunnerTemplates(config);
  for (const f of r.files) for (const n of OTHER_POOL_NAMES) assert.ok(!f.text.toLowerCase().includes(n), `${f.path} contains ${n}`);
  const { pool } = runnerValues(config);
  const values = [pool.unitPrefix, pool.jobUser, pool.slice, pool.prefix, pool.stateDir, pool.configDir, pool.runtimeDir, pool.firewallUnit, ...Object.values(pool.egressChains), pool.ctlLabel, pool.deployLabel, ...pool.repos.flatMap((x) => x.labels)];
  for (const v of values) for (const n of OTHER_POOL_NAMES) assert.ok(!v.toLowerCase().includes(n), `${v} contains ${n}`);
});

test('T68: pool serves only tovarna-dev, never the control or deploy label, and only the ARM64 architecture label', () => {
  const { pool } = runnerValues(config);
  assert.deepEqual(pool.repos.map((x) => x.repo), ['FilHerCZ/tovarna-dev']);
  const served = pool.repos.flatMap((x) => x.labels.map((l) => l.toLowerCase()));
  assert.ok(!served.includes(pool.ctlLabel.toLowerCase()) && !served.includes(pool.deployLabel.toLowerCase()));
  assert.notEqual(pool.ctlLabel, pool.deployLabel);
  assert.ok(pool.baseLabels.includes('ARM64') && !pool.baseLabels.includes('X64'), 'a runner of an ARM64 host must not claim X64');
  assert.equal(pool.totalMax, 1);
});

test('T68: host files (slice, firewall) use only own names and keep a lower CPU weight than the default', () => {
  const dir = join(ROOT, 'deploy/server/runner-pool/host');
  const names = readdirSync(dir);
  assert.deepEqual(names.sort(), ['twci-firewall-apply', 'twci-firewall.service', 'twci.slice']);
  for (const n of names) {
    const text = readFileSync(join(dir, n), 'utf8').toLowerCase();
    for (const o of OTHER_POOL_NAMES) assert.ok(!text.includes(o), `${n} contains ${o}`);
  }
  assert.match(readFileSync(join(dir, 'twci.slice'), 'utf8'), /^CPUWeight=([1-9]|[1-7][0-9])$/m, 'CPUWeight below the default 100, and below the other pool');
  assert.match(readFileSync(join(dir, 'twci.slice'), 'utf8'), /^MemoryMax=/m);
  const { pool } = runnerValues(config);
  const fw = readFileSync(join(dir, 'twci-firewall-apply'), 'utf8');
  for (const c of Object.values(pool.egressChains)) assert.ok(fw.includes(c), `firewall defines ${c}`);
  assert.ok(readFileSync(join(dir, 'twci-firewall.service'), 'utf8').includes('twci-firewall-apply'));
  assert.equal(pool.slice, 'twci.slice');
});
