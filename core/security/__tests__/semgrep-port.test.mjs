// Tests of the PORT (T2d2): what the generalisation added around the Semgrep gate and the workflow diff guard. Not in upstream.
// No network, no real Semgrep: a fake Semgrep is a shell script in a temp HOME; the data files are temp-project data.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadSemgrepData, scanTargets } from '../gate-data.mjs';
import { main, core, runSelfTest } from '../semgrep.mjs';
import { checkWorkflowDiff } from '../workflow-diff-guard-rules.mjs';
import { makeGateProject, putSemgrepConfig, put, SEMGREP_DATA, VERSION } from './gate-helper.mjs';

const BIN = join(import.meta.dirname, '..', 'bin', 'semgrep-run.mjs');
// The product example folder and the product names are built at run time: core must not carry them literally (coupling gate).
const EXAMPLE_PROJECT = 'full-featured';
const PRODUCT_NAMES = [['pm', 'ctl'], ['pm', 'arm64'], ['pm', 'deploy'], ['partner', 'mood'], ['Fil', 'HerCZ']].map((p) => p.join(p[0] === 'Fil' ? '' : '-'));
const rm = (d) => rmSync(d, { recursive: true, force: true });
const quiet = () => { const l = { out: [], err: [], warn: [] }; return { l, deps: { out: (m) => l.out.push(m), err: (m) => l.err.push(m), warn: (m) => l.warn.push(m), gitCtx: () => ({ hasBase: true, ahead: true, changedFiles: [] }) } }; };

describe('semgrep gate: data file of the project (fail closed)', () => {
  test('semgrep: files.semgrep not configured, missing, invalid JSON, wrong shape or a symlink = tool error (exit 2), never clean', () => {
    const bad = {
      'not configured': null,
      'invalid JSON': (dir) => writeFileSync(join(dir, 'deploy', 'semgrep.json'), '{ nope'),
      'missing file': (dir) => rm(join(dir, 'deploy', 'semgrep.json')),
      'no fixturesDir': { scanDirs: ['api/src'] },
      'no scan dirs': { scanDirs: [], fixturesDir: 'fixtures/semgrep' },
      'absolute scan dir': { scanDirs: ['/etc'], fixturesDir: 'fixtures/semgrep' },
      'scan dir with ..': { scanDirs: ['../x'], fixturesDir: 'fixtures/semgrep' },
      'configDir with ..': { ...SEMGREP_DATA, configDir: '../x' },
      'relative preinstallDir': { ...SEMGREP_DATA, preinstallDir: 'tools' },
      'zero expectedRuleCount': { ...SEMGREP_DATA, expectedRuleCount: 0 },
      'symlinked data file': (dir) => { const out = mkdtempSync(join(tmpdir(), 'teamwain-out-')); put(out, 'x.json', SEMGREP_DATA); rm(join(dir, 'deploy', 'semgrep.json')); symlinkSync(join(out, 'x.json'), join(dir, 'deploy', 'semgrep.json')); },
    };
    for (const [name, spec] of Object.entries(bad)) {
      const dir = makeGateProject({ semgrep: typeof spec === 'function' ? SEMGREP_DATA : spec });
      try {
        putSemgrepConfig(dir);
        if (typeof spec === 'function') spec(dir);
        const { l, deps } = quiet();
        assert.equal(main([`--root=${dir}`, '--no-strict'], deps), 2, name);
        assert.match(l.err.join('\n'), /the configuration cannot be loaded/, name);
      } finally { rm(dir); }
    }
  });
  test('semgrep: configDir and fixturesDir come from the data (a non-default config dir drives strictness and the self test)', () => {
    const data = { ...SEMGREP_DATA, configDir: 'ci/semgrep', fixturesDir: 'ci/fixtures' };
    const dir = makeGateProject({ semgrep: data });
    try {
      putSemgrepConfig(dir, { configDir: 'ci/semgrep', fixturesDir: 'ci/fixtures' });
      const d = loadSemgrepData(dir);
      assert.equal(d.configDir, 'ci/semgrep');
      const ctx = (changedFiles) => core.decideStrictness({ hasBase: true, ahead: true, changedFiles, configDir: d.configDir });
      assert.equal(ctx(['ci/semgrep/baseline.json']).strict, true);
      assert.equal(ctx(['.semgrep/baseline.json']).strict, false, 'the default dir is not special when the project moved it');
      const failed = runSelfTest(dir, d, { binary: null, selfHosted: false }).filter((r) => !r.ok && !r.skipped);
      assert.deepEqual(failed, []);
      assert.equal(loadSemgrepData(makeGateProject({ semgrep: SEMGREP_DATA })).configDir, '.semgrep', 'default config dir');
    } finally { rm(dir); }
  });
  test('semgrep: scan targets are expanded from the data and only existing dirs are scanned', () => {
    const dir = makeGateProject({ semgrep: SEMGREP_DATA });
    try {
      assert.deepEqual(scanTargets(dir, loadSemgrepData(dir)), []);
      mkdirSync(join(dir, 'api', 'src'), { recursive: true });
      mkdirSync(join(dir, 'mods', 'mail', 'src'), { recursive: true });
      assert.deepEqual(scanTargets(dir, loadSemgrepData(dir)), ['api/src', 'mods/mail/src']);
    } finally { rm(dir); }
  });
});

describe('semgrep gate: scan flow with a fake Semgrep (no install, no network)', () => {
  const fakeHome = (scanJson) => {
    const home = mkdtempSync(join(tmpdir(), 'teamwain-fake-home-'));
    const bin = join(home, '.cache', 'teamwain-semgrep', VERSION, 'bin');
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, 'python'), `#!/bin/sh\necho ${VERSION}\n`, { mode: 0o755 });
    writeFileSync(join(bin, 'semgrep'), `#!/bin/sh\ncat <<'JSON'\n${JSON.stringify(scanJson)}\nJSON\n`, { mode: 0o755 });
    return home;
  };
  const scan = (results) => ({ version: VERSION, results, errors: [], paths: { scanned: ['api/src/a.ts'] } });
  const cli = (dir, home, ...a) => spawnSync(process.execPath, [BIN, `--root=${dir}`, '--no-strict', '--use-tree', '--tools-dir=/nonexistent/tools', ...a], { encoding: 'utf8', env: { ...process.env, HOME: home, USERPROFILE: home, RUNNER_ENVIRONMENT: '' } });

  test('semgrep: a clean scan exits 0, a new finding outside the baseline exits 1, a blind scan exits 2', () => {
    const dir = makeGateProject({ semgrep: SEMGREP_DATA });
    putSemgrepConfig(dir);
    put(dir, 'api/src/a.ts', 'el.innerHTML = x;\n');
    const homes = [fakeHome(scan([])), fakeHome(scan([{ check_id: 'r.html-injection', path: 'api/src/a.ts', start: { line: 1 } }])), fakeHome({ ...scan([]), paths: { scanned: [] } })];
    try {
      const clean = cli(dir, homes[0]);
      assert.equal(clean.status, 0, clean.stdout + clean.stderr);
      assert.match(clean.stdout, /žádný nový nález/);
      const red = cli(dir, homes[1]);
      assert.equal(red.status, 1, red.stdout + red.stderr);
      assert.match(red.stderr, /NOVÝ nález html-injection api\/src\/a\.ts:1/);
      const blind = cli(dir, homes[2]);
      assert.equal(blind.status, 2, blind.stdout + blind.stderr);
      assert.match(blind.stderr, /oslepla/);
    } finally { rm(dir); homes.forEach(rm); }
  });
  test('semgrep: a finding listed in the baseline is clean, an expired baseline entry is a warning outside a binding run', () => {
    const dir = makeGateProject({ semgrep: SEMGREP_DATA });
    putSemgrepConfig(dir);
    put(dir, 'api/src/a.ts', 'el.innerHTML = x;\n');
    const fp = core.fingerprintLine('el.innerHTML = x;');
    put(dir, '.semgrep/baseline.json', [{ rule: 'html-injection', file: 'api/src/a.ts', line: 1, fingerprint: fp, owner: 'o', reason: 'known, tracked in the backlog', added: '2026-01-01', expires: '2026-03-01' }]);
    const home = fakeHome(scan([{ check_id: 'r.html-injection', path: 'api/src/a.ts', start: { line: 1 } }]));
    try {
      const r = cli(dir, home);
      assert.equal(r.status, 0, r.stdout + r.stderr);
      assert.match(r.stderr, /baseline: záznam vypršel 2026-03-01/);
    } finally { rm(dir); rm(home); }
  });
  test('semgrep: a broken baseline or lockfile is a tool error (exit 2)', () => {
    const dir = makeGateProject({ semgrep: SEMGREP_DATA });
    putSemgrepConfig(dir);
    const home = fakeHome(scan([]));
    try {
      put(dir, '.semgrep/baseline.json', [{ rule: 'x' }]);
      assert.equal(cli(dir, home).status, 2);
      put(dir, '.semgrep/baseline.json', '[]\n');
      put(dir, '.semgrep/requirements.txt', 'semgrep==9.9.9\n');
      const r = cli(dir, home);
      assert.equal(r.status, 2, r.stdout + r.stderr);
      assert.match(r.stderr, /lockfile vadný/);
    } finally { rm(dir); rm(home); }
  });
});

describe('workflow-diff-guard: product names only in examples/', () => {
  test('workflow-diff-guard: the recorded real diff with product runner names (examples/) is accepted; core carries none of the names', () => {
    const diff = readFileSync(join(import.meta.dirname, '..', '..', '..', 'examples', EXAMPLE_PROJECT, 'workflow-diff', 'real-1086-round2.diff'), 'utf8');
    const v = checkWorkflowDiff(diff);
    assert.equal(v.ok, true, v.reasons.join(' | '));
    assert.equal(v.changed, 10);
    const rules = readFileSync(join(import.meta.dirname, '..', 'workflow-diff-guard-rules.mjs'), 'utf8') + readFileSync(join(import.meta.dirname, '..', 'workflow-diff-guard.mjs'), 'utf8');
    assert.doesNotMatch(rules, new RegExp(PRODUCT_NAMES.join('|'), 'i'));
  });
});
