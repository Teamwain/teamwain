// Port fixes (review PR #77): only the deploy adapter decides "nothing to probe"; no fixed teamwain path skipped in scanned projects;
// a get-safe endpoint without any URL is skipped, never probed with ''.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { main as probeMain } from '../endpoint-probe.mjs';
import { scanTree } from '../secret-scan.mjs';
import { buildPlan } from '../endpoint-probe-plan.mjs';
import { makeProject } from './project-helper.mjs';

const quiet = { out: () => {}, err: () => {} };

test('port: sken tvrdí applicable:false, ale deploy adapter má endpointy → exit 2 (ne tiché 0)', async () => {
  const root = makeProject({ checks: [] });
  const adapters = { deploy: { probeTargets: async () => ({ functions: [{ name: 'f', url: 'https://x.example/f' }], hosts: ['x.example'], checks: [], getQuery: {} }) }, notify: null };
  const rc = await probeMain([`--root=${root}`, '--dry-run'], { ...quiet, adapters, scanLoader: () => ({ applicable: false }) });
  assert.equal(rc, 2);
  const none = { deploy: { probeTargets: async () => ({ applicable: false, functions: [], hosts: [], checks: [], getQuery: {} }) }, notify: null };
  assert.equal(await probeMain([`--root=${root}`, '--dry-run'], { ...quiet, adapters: none, scanLoader: () => ({ applicable: false }) }), 0, 'deploy-none smí');
});

test('port: secret-scan nepřeskakuje cestu fixtures Teamwain v cizím projektu', () => {
  const root = makeProject();
  mkdirSync(join(root, 'core/security/__tests__/fixtures'), { recursive: true });
  writeFileSync(join(root, 'core/security/__tests__/fixtures/real.env'), `KEY=${['sk', 'ant', 'api03'].join('-')}-${'Ab3'.repeat(30)}\n`);
  const { findings } = scanTree(root, []);
  assert.ok(findings.some((f) => f.file.startsWith('core/security/__tests__/fixtures/')), 'nález v cizím projektu se nesmí přeskočit');
});

test('port: get-safe endpoint bez URL v evidenci i v kontrolách webu = skip s důvodem, ne GET na prázdnou adresu', () => {
  const scan = { endpoints: [], registry: [{ name: 'ghost', probe: 'get-safe' }] };
  const plan = buildPlan({ scan, targets: { functions: [], hosts: ['x.example'], checks: [], getQuery: {} } });
  assert.deepEqual(plan.map((p) => [p.name, p.mode]), [['ghost', 'skip']]);
});
