// CLI ci-steps (T2g4a2): selects the steps for the deploy workflow from `plan.json`. The TSV format is UNCHANGED (T2g4b reads it). In-process, no network,
// no client (the CLI touches no GCP). Ported from the upstream server-scope CLI tests + the ci-steps mode tests.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { main } from '../bin/ci-steps.mjs';
import { planDeploy } from '../lib/plan.mjs';
import { REGISTRY, MAP } from './steps-fixture.mjs';
import { capture, project } from './cli-fixture.mjs';

const cb = Object.fromEntries(REGISTRY.functions.map((f) => [f.name, f.codebase]));
function makePlan(changed) {
  const current = {}; const baseline = {};
  for (const n of changed) { current[n] = 'new'; baseline[n] = 'old'; }
  for (const f of REGISTRY.functions) if (!(f.name in current)) { current[f.name] = 'same'; baseline[f.name] = 'same'; }
  return planDeploy({ current, baseline, registry: REGISTRY, currentCodebase: cb, baselineCodebase: cb, options: { projectId: 'acme-demo' } });
}
const sa = { ...MAP, accounts: { 'svc-web': { deployerActAs: true, status: 'exists' }, 'svc-admin': { wideRights: true, deployerActAs: false, status: 'exists' }, 'svc-copy': { deployerActAs: false, status: 'exists' } } };
const migrated = { functions: REGISTRY.functions.filter((f) => f.name !== 'web03').map((f) => f.name) };
const P = (changed = ['web00', 'web01', 'web03', 'crit0', 'adminApi', 'copyApi']) => project({ 'deploy/registry.json': REGISTRY, 'deploy/service-accounts.json': sa, 'deploy/build-migrated.json': migrated, 'plan.json': makePlan(changed) });
const run = (argv) => { const c = capture(); const code = main(argv, { stdout: c.stdout, stderr: c.stderr }); return { code, ...c }; };
const tsvOf = (p) => readFileSync(join(p.root, 'steps.tsv'), 'utf8');
const A = (p, ...rest) => ['--config', p.config, '--plan', join(p.root, 'plan.json'), '--tsv', join(p.root, 'steps.tsv'), ...rest];

test('batch mode: critical steps are skipped without --include-critical; TSV = kind, codebase, names, --only (one line per step)', () => {
  const p = P();
  const r = run(A(p));
  assert.equal(r.code, 0, r.text());
  assert.match(r.text(), /Steps to deploy: 1/);
  assert.match(r.text(), /PŘESKOČENO \(critical without --include-critical\) \[default\]: crit0/);
  assert.equal(tsvOf(p).split('\n').filter(Boolean).length, 1);
  const cols = tsvOf(p).trim().split('\t');
  assert.equal(cols.length, 4);
  assert.deepEqual(cols.slice(0, 2), ['batch', 'default']);
  assert.ok(cols[2].split(',').includes('web00') && cols[2].split(',').includes('adminApi'));
  assert.equal(cols[3], cols[2].split(',').map((n) => `functions:default:${n}`).join(','));
});

test('--include-critical true adds the critical steps; --only narrows; a typo in --only = exit 1', () => {
  const p = P();
  const r = run(A(p, '--include-critical', 'true', '--only', 'web00,crit0'));
  assert.equal(r.code, 0, r.text());
  const lines = tsvOf(p).trim().split('\n').map((l) => l.split('\t'));
  assert.deepEqual(lines.map((l) => [l[0], l[2]]).sort(), [['batch', 'web00'], ['critical', 'crit0']]);
  const typo = run(A(p, '--only', 'webXX'));
  assert.equal(typo.code, 1);
  assert.match(typo.err.join('\n'), /webXX: neither in the code nor in the plan/);
});

test('a plan error (frozen, ...) = exit 1', () => {
  const p = project({ 'deploy/registry.json': REGISTRY, 'deploy/service-accounts.json': sa, 'deploy/build-migrated.json': migrated, 'plan.json': { rows: [], steps: [], errors: ['change in frozen (1): legacy'], exitCode: 1 } });
  const r = run(A(p));
  assert.equal(r.code, 1);
  assert.match(r.err.join('\n'), /❌ change in frozen \(1\): legacy/);
});

test('--server true (batch): a function the server must not deploy is skipped (exit 0, the marker word), in --only = exit 1; without --server nothing changes', () => {
  const p = P();
  const ok = run(A(p, '--server', 'true', '--appcopy-account', 'svc-copy'));
  assert.equal(ok.code, 0, ok.text());
  const names = tsvOf(p).trim().split('\t')[2].split(',');
  assert.ok(names.includes('web00') && !names.includes('adminApi') && !names.includes('copyApi') && !names.includes('web03'));
  assert.match(ok.text(), /PŘESKOČENO \(goes another way: deploy-admin\) \[default\]: adminApi - /);
  assert.match(ok.text(), /PŘESKOČENO \(goes another way: appcopy\) \[default\]: copyApi - /);
  assert.match(ok.text(), /PŘESKOČENO \(goes another way: new function\) \[default\]: web03 - /);
  const bad = run(A(p, '--server', 'true', '--only', 'adminApi'));
  assert.equal(bad.code, 1);
  assert.match(bad.err.join('\n'), /only: adminApi cannot be deployed from this workflow/);
  const legacy = run(A(p));
  assert.equal(legacy.code, 0);
  assert.ok(tsvOf(p).trim().split('\t')[2].split(',').includes('adminApi'));
});

test('--server true without the build-account list = exit 1 (fail closed)', () => {
  const p = project({ 'deploy/registry.json': REGISTRY, 'deploy/service-accounts.json': sa, 'deploy/build-migrated.json': { functions: [] }, 'plan.json': makePlan(['web00']) });
  const r = run(A(p, '--server', 'true'));
  assert.equal(r.code, 1);
  assert.match(r.err.join('\n'), /build-account list \(files\.buildMigrated\) is missing or empty.*fail closed/);
});

test('--mode fast converts the plan statuses and groups by account; --server true keeps only accounts with actAs', () => {
  const p = P(['web00', 'web01', 'crit0', 'adminApi', 'copyApi']);
  const r = run(A(p, '--mode', 'fast', '--server', 'true', '--include-critical', 'true'));
  assert.equal(r.code, 0, r.text());
  const lines = tsvOf(p).trim().split('\n').map((l) => l.split('\t'));
  assert.ok(lines.length >= 2, 'a batch and a critical step');
  const all = lines.flatMap((l) => l[2].split(','));
  assert.deepEqual(all.sort(), ['crit0', 'web00', 'web01']);
  const noServer = run(A(p, '--mode', 'fast', '--include-critical', 'true'));
  assert.equal(noServer.code, 0, noServer.text());
  assert.ok(tsvOf(p).includes('adminApi'), 'without --server the admin function is in the steps');
  assert.match(r.text(), /\] (batch|critical)\/(callable|critical)/);
});

test('--mode fast: the batch sizes come from adapterOptions (batchSize 10 by default: 12 web functions = 2 commands)', () => {
  const twelve = Array.from({ length: 12 }, (_, i) => `web${String(i).padStart(2, '0')}`);
  const p = P(twelve);
  assert.equal(run(A(p, '--mode', 'fast')).code, 0);
  assert.deepEqual(tsvOf(p).trim().split('\n').map((l) => l.split('\t')[2].split(',').length), [10, 2]);
});

test('--check-only: a blocked function = exit 1 with the text, empty / allowed = exit 0; it does not combine with --plan', () => {
  const p = P();
  const base = ['--config', p.config, '--appcopy-account', 'svc-copy'];
  const bad = run([...base, '--check-only', 'web00, adminApi']);
  assert.equal(bad.code, 1);
  assert.match(bad.err.join('\n'), /❌ only: adminApi cannot be deployed from this workflow/);
  assert.equal(run([...base, '--check-only', '']).code, 0);
  assert.equal(run([...base, '--check-only', 'web00']).code, 0);
  assert.match(run([...base, '--check-only', 'web00']).out.join('\n'), /✅ only \(1\)/);
  assert.equal(run([...base, '--check-only', 'web00', '--plan', 'x']).code, 2);
  assert.equal(run([...base, '--check-only']).code, 2);
});

test('usage: no --plan, a bad --mode, a missing config = exit 2', () => {
  const p = P();
  assert.equal(run(['--config', p.config]).code, 2);
  assert.equal(run(A(p, '--mode', 'slow')).code, 2);
  assert.equal(run(['--config', '/nonexistent/c.json', '--plan', 'x']).code, 2);
  assert.equal(run(['--config', p.config, '--plan', join(p.root, 'missing.json')]).code, 1, 'an unreadable plan file is a failure, not a usage error');
});
