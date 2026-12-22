// Parity port of upstream scripts/release/__tests__/master-red-brake.test.mjs @ 8de3c40 (MASTER-RED-BRZDA-1, #2108). Same cases and names;
// the plan CLI runs in-process over --fixture (cli/plan.mjs), the gate check name is the generic one (project data `masterGateCheck`, default MASTER_GATE_CHECK).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main as planMain } from '#core/train/cli/plan.mjs';
import { applyMasterRedBrake, masterRedState, MASTER_GATE_CHECK } from '#core/train/batch-plan.mjs';
import { project, quiet, scripted } from './cli-helpers.mjs';

const NEW = 'b'.repeat(40);
const OLD = 'a'.repeat(40);
const gate = (conclusion, status = 'completed', started_at = '2026-12-03T10:00:00Z') => ({ name: MASTER_GATE_CHECK, status, conclusion, started_at });
const doc = (n) => `docs/${n}.md`;
const RED = { masterSha: NEW, masterReport: { sha: NEW, runs: [gate('failure')] } };
const PRS = [
  { number: 1, title: 'DOCS-A: a', files: [doc('a')] },
  { number: 2, title: 'DOCS-B: b', files: [doc('b')], labels: ['hotfix'] },
  { number: 3, title: 'DOCS-C: c', files: [doc('c')] },
  { number: 4, title: 'DOCS-D: d', files: [doc('d')] },
].map((p) => ({ risk: 'A', ...p }));

async function plan(extra, prs = PRS, args = []) {
  const dir = mkdtempSync(join(tmpdir(), 'brake-'));
  const proj = project();
  try {
    const f = join(dir, 'prs.json');
    writeFileSync(f, JSON.stringify({ prs, ...extra }));
    const out = join(dir, 'out');
    writeFileSync(out, '');
    const { lines } = await quiet(() => planMain({ argv: ['--fixture', f, '--assume-ready', '--github-output', ...args], env: { GITHUB_OUTPUT: out, GITHUB_STEP_SUMMARY: '' }, deps: { root: proj.dir, readRef: proj.readRef, makeGh: scripted([]).makeGh } }));
    const o = Object.fromEntries(readFileSync(out, 'utf8').trim().split('\n').map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
    return { stdout: lines.join('\n'), order: JSON.parse(o.order), deferred: JSON.parse(o.deferred) };
  } finally { rmSync(dir, { recursive: true, force: true }); proj.cleanup(); }
}

test('1: master červený + 1 hotfix + 3 běžná → jen hotfix, ostatní odložena s důvodem', async () => {
  for (const args of [[], ['--batch']]) {
    const p = await plan(RED, PRS, args);
    assert.deepEqual(p.order, [2], p.stdout);
    assert.deepEqual(p.deferred.map((d) => d.number).sort(), [1, 3, 4]);
    assert.ok(p.deferred.every((d) => /master červený — čeká na opravu \(hotfix\)/.test(d.reason)));
    assert.match(p.stdout, /🔴 Master je červený/);
  }
});

test('2: master červený, žádné hotfix PR → nic se nespouští, souhrn s důvodem', async () => {
  const p = await plan(RED, PRS.map((x) => ({ ...x, labels: [] })));
  assert.deepEqual(p.order, []);
  assert.equal(p.deferred.length, 4);
  assert.match(p.stdout, /bez PR se štítkem hotfix se nic nespouští/);
});

test('3: signál pro STARŠÍ SHA masteru (nebo jen staré issue master-red) → dnešní chování', async () => {
  const p = await plan({ masterSha: NEW, masterReport: { sha: OLD, runs: [gate('failure')] } });
  assert.deepEqual(p.order.sort(), [1, 2, 3, 4], p.stdout);
  assert.equal(masterRedState(NEW, { sha: OLD, runs: [gate('failure')] }), 'unknown');
  assert.deepEqual((await plan({ openIssues: [{ number: 2056, labels: ['master-red'] }] })).order.sort(), [1, 2, 3, 4]);
});

test('4: signál neznámý / chyba API / nejistý běh → dnešní chování', async () => {
  for (const extra of [{}, { masterSha: NEW, masterReport: null }, { masterSha: NEW, masterReport: { sha: NEW, runs: [] } },
    { masterSha: NEW, masterReport: { sha: NEW, runs: [gate(null, 'in_progress')] } }, { masterSha: NEW, masterReport: { sha: NEW, runs: [gate('cancelled')] } },
    { masterSha: NEW, masterReport: { sha: NEW, runs: [gate('success')] } }, { masterSha: NEW, masterReport: { sha: NEW, runs: [gate('failure', 'completed', '2026-12-03T10:00:00Z'), gate(null, 'in_progress', '2026-12-03T11:00:00Z')] } }]) {
    const p = await plan(extra);
    assert.deepEqual(p.order.sort(), [1, 2, 3, 4], JSON.stringify(extra));
    assert.doesNotMatch(p.stdout, /Master je červený/);
  }
  assert.equal(masterRedState(NEW, { sha: NEW, runs: [{ name: 'Jiný job', status: 'completed', conclusion: 'failure' }] }), 'unknown');
});

test('čistá funkce: stav ≠ red nic neubírá; red nechá jen hotfix', () => {
  const cfg = { labels: { hotfix: 'hotfix' } };
  assert.deepEqual(applyMasterRedBrake(PRS, cfg, 'unknown'), { kept: PRS, deferred: [] });
  assert.deepEqual(applyMasterRedBrake(PRS, cfg, 'green').kept, PRS);
  assert.deepEqual(applyMasterRedBrake(PRS, cfg, 'red').kept.map((p) => p.number), [2]);
});

test('víc běhů na jedné SHA → rozhoduje nejnovější', () => {
  const at = (c, h) => gate(c, 'completed', `2026-12-03T${h}:00:00Z`);
  const st = (runs) => masterRedState(NEW, { sha: NEW, runs });
  assert.equal(st([at('success', '10'), at('failure', '11')]), 'red');
  assert.equal(st([at('failure', '11'), at('success', '10')]), 'red');
  assert.equal(st([at('failure', '10'), at('success', '11')]), 'green');
  assert.equal(st([at('failure', '10'), at('failure', '11')]), 'red');
});

test('port: název check runu je projektová data (cfg.masterGateCheck), výchozí = název z šablony teamwain', () => {
  assert.equal(masterRedState(NEW, { sha: NEW, runs: [{ name: 'Moje brána', status: 'completed', conclusion: 'failure' }] }, 'Moje brána'), 'red');
  assert.equal(masterRedState(NEW, { sha: NEW, runs: [{ name: 'Moje brána', status: 'completed', conclusion: 'failure' }] }), 'unknown');
});

test('PR s workflow při červeném masteru bez hotfix → deferred, ne brána', async () => {
  const wf = [{ number: 5, title: 'CI-X: wf', files: ['.github/workflows/x.yml'], risk: 'A' }];
  const p = await plan(RED, wf);
  assert.ok(p.deferred.some((d) => d.number === 5 && /master červený/.test(d.reason)), JSON.stringify(p.deferred));
  assert.doesNotMatch(p.stdout, /🔐 #5/);
});
