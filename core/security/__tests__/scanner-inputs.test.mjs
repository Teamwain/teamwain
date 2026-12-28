// T12a5 (issue #327, REPORT #314 points 1-3): remaining PR-controlled inputs of the scanners.
// 1. semgrep scans with --no-git-ignore (a .gitignore of the PR cannot hide a tracked file) · 2. a non-binding semgrep run reads rules / baseline /
// accepted-warnings from the trusted copy · 3. check-process-env warns about a secret declared only in the PR. Temp dirs, fake Semgrep, no network.
import { test, describe, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scanArgs, SEMGREP_FLAGS, core } from '../semgrep.mjs';
import { main as procEnvMain } from '../check-process-env.mjs';
import { TRUSTED_ROOT_ENV } from '#core/config/index.mjs';
import { makeGateProject, putSemgrepConfig, put, SEMGREP_DATA, VERSION } from './gate-helper.mjs';

const dirs = [];
const track = (d) => { dirs.push(d); return d; };
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const BIN = join(import.meta.dirname, '..', 'bin', 'semgrep-run.mjs');

describe('semgrep: .gitignore of the PR cannot hide a file from the scan', () => {
  test('scanArgs carries --no-git-ignore; --test flags (SEMGREP_FLAGS) stay without it', () => {
    assert.ok(scanArgs('/cfg', ['api/src']).includes('--no-git-ignore'));
    assert.ok(!SEMGREP_FLAGS.includes('--no-git-ignore'));
  });
  test('the real argv of a run (fake Semgrep records it) contains --no-git-ignore before the targets', () => {
    const { dir, home } = setup({ fakeScan: scan([]) });
    const r = cli(dir, home, { '--use-tree': true });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const argv = readFileSync(join(home, 'argv.txt'), 'utf8').split('\n');
    assert.ok(argv.includes('--no-git-ignore'), argv.join(' '));
    assert.ok(argv.indexOf('--no-git-ignore') < argv.indexOf('api/src'));
  });
});

// ---- fake Semgrep: records its argv, prints a prepared JSON scan
const scan = (results) => ({ version: VERSION, results, errors: [], paths: { scanned: ['api/src/a.ts'] } });
const finding = [{ check_id: 'r.html-injection', path: 'api/src/a.ts', start: { line: 1 } }];
const fp = core.fingerprintLine('el.innerHTML = x;');
const baselineEntry = { rule: 'html-injection', file: 'api/src/a.ts', line: 1, fingerprint: fp, owner: 'o', reason: 'known, tracked in the backlog', added: '2026-12-01', expires: '2027-02-01' };
function setup({ fakeScan, baseline = [] }) {
  const dir = track(makeGateProject({ semgrep: SEMGREP_DATA }));
  putSemgrepConfig(dir);
  put(dir, 'api/src/a.ts', 'el.innerHTML = x;\n');
  put(dir, '.semgrep/baseline.json', baseline);
  const home = track(mkdtempSync(join(tmpdir(), 'scanner-inputs-home-')));
  const bin = join(home, '.cache', 'teamwain-semgrep', VERSION, 'bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, 'python'), `#!/bin/sh\necho ${VERSION}\n`, { mode: 0o755 });
  writeFileSync(join(bin, 'semgrep'), `#!/bin/sh\nprintf '%s\\n' "$@" > "${home}/argv.txt"\ncat <<'JSON'\n${JSON.stringify(fakeScan)}\nJSON\n`, { mode: 0o755 });
  return { dir, home };
}
function cli(dir, home, { trusted, '--use-tree': useTree } = {}) {
  const env = { ...process.env, HOME: home, USERPROFILE: home, RUNNER_ENVIRONMENT: '' };
  delete env[TRUSTED_ROOT_ENV];
  if (trusted) env[TRUSTED_ROOT_ENV] = trusted;
  return spawnSync(process.execPath, [BIN, `--root=${dir}`, '--no-strict', ...(useTree ? ['--use-tree'] : []), '--tools-dir=/nonexistent/tools', '--today=2026-12-14'], { encoding: 'utf8', env });
}

describe('semgrep: a non-binding run reads baseline / rules from the trusted copy', () => {
  test('a baseline entry added only in the PR does not hide a finding (red)', () => {
    const pr = setup({ fakeScan: scan(finding), baseline: [baselineEntry] });
    const trusted = setup({ fakeScan: scan(finding) }).dir;
    const r = cli(pr.dir, pr.home, { trusted });
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stdout, /důvěryhodná kopie/);
    assert.match(r.stderr, /NOVÝ nález html-injection/);
  });
  test('a baseline entry from the trusted copy applies', () => {
    const pr = setup({ fakeScan: scan(finding) });
    const trusted = setup({ fakeScan: scan(finding), baseline: [baselineEntry] }).dir;
    const r = cli(pr.dir, pr.home, { trusted });
    assert.equal(r.status, 0, r.stdout + r.stderr);
  });
  test('accepted-warnings come from the trusted copy too (a PR entry does not cover a warning)', () => {
    const warn = { ...scan([]), errors: [{ level: 'warn', type: ['PartialParsing', []], path: 'api/src/a.ts', message: 'x', long_msg: 'x', short_msg: 'x' }] };
    const accepted = [{ type: 'PartialParsing', path: 'api/src/a.ts', owner: 'o', reason: 'a parser limit, tracked in the backlog', added: '2026-12-01', expires: '2027-02-01' }];
    const pr = setup({ fakeScan: warn }); put(pr.dir, '.semgrep/accepted-warnings.json', accepted);
    const trusted = setup({ fakeScan: warn }).dir;
    const r = cli(pr.dir, pr.home, { trusted });
    assert.match(r.stderr + r.stdout, /neschválených varování|Semgrep hlásí/, r.stdout + r.stderr);
  });
  test('without the variable (local) and with --use-tree the project reads its own tree, unchanged', () => {
    const pr = setup({ fakeScan: scan(finding), baseline: [baselineEntry] });
    assert.equal(cli(pr.dir, pr.home).status, 0);
    const trusted = setup({ fakeScan: scan(finding) }).dir;
    assert.equal(cli(pr.dir, pr.home, { trusted, '--use-tree': true }).status, 0);
  });
  test('a trusted copy without the rules dir falls back to the tree (nothing to read there)', () => {
    const pr = setup({ fakeScan: scan(finding), baseline: [baselineEntry] });
    const trusted = track(makeGateProject({ semgrep: SEMGREP_DATA }));
    const r = cli(pr.dir, pr.home, { trusted });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /konfigurace: strom/);
  });
});

describe('check-process-env: a secret declared only in the PR is a warning', () => {
  const files = { publicEndpoints: 'deploy/public-endpoints.json', functionsRegistry: 'deploy/fn-registry.json' };
  const mk = (src, registry = { functions: [] }) => {
    const dir = track(mkdtempSync(join(tmpdir(), 'scanner-inputs-env-')));
    put(dir, 'teamwain.config.json', { schemaVersion: 1, project: { repo: 'acme/demo', defaultBranch: 'main', timezone: 'UTC' }, trust: { actors: ['a'] }, adapters: { deploy: 'none', approve: 'none', notify: 'console' }, files });
    put(dir, 'deploy/public-endpoints.json', { secretAllowlist: [], processEnv: { sourceDirs: ['app/src'], exceptions: [] } });
    put(dir, 'deploy/fn-registry.json', registry);
    for (const [rel, text] of Object.entries(src)) put(dir, rel, text);
    return dir;
  };
  const read = 'export const v = process.env.NEW_KEY;\n';
  const run = (pr, trusted) => {
    const l = { log: [], err: [], warn: [] };
    const env = { TEAMWAIN_PROJECT_ROOT: pr, ...(trusted ? { [TRUSTED_ROOT_ENV]: trusted } : {}) };
    const code = procEnvMain([`--root=${pr}`], { log: (m) => l.log.push(m), err: (m) => l.err.push(m), warn: (m) => l.warn.push(m), env });
    return { code, l };
  };
  test('new defineSecret in the PR: read is legal, but exit 0 with a warning "nový secret X — ověř v review"', () => {
    const trusted = mk({ 'app/src/secrets.ts': "defineSecret('OLD_KEY');\n", 'app/src/a.ts': 'export const v = 1;\n' });
    const pr = mk({ 'app/src/secrets.ts': "defineSecret('OLD_KEY');\ndefineSecret('NEW_KEY');\n", 'app/src/a.ts': read });
    const { code, l } = run(pr, trusted);
    assert.equal(code, 0, l.err.join('\n'));
    assert.equal(l.warn.length, 1);
    assert.match(l.warn[0], /nový secret NEW_KEY — ověř v review/);
  });
  test('a secret that exists in the trusted copy or in the functions registry gives no warning', () => {
    const trusted = mk({ 'app/src/secrets.ts': "defineSecret('NEW_KEY');\n", 'app/src/a.ts': 'export const v = 1;\n' });
    const pr = mk({ 'app/src/secrets.ts': "defineSecret('NEW_KEY');\n", 'app/src/a.ts': read });
    assert.deepEqual(run(pr, trusted).l.warn, []);
    const trustedReg = mk({ 'app/src/a.ts': 'export const v = 1;\n' }, { functions: [{ name: 'f', secrets: ['NEW_KEY'] }] });
    assert.deepEqual(run(pr, trustedReg).l.warn, []);
  });
  test('`secrets: [..]` declaration in the PR warns as well; locally (no trusted copy) there is no baseline, so no warning', () => {
    const trusted = mk({ 'app/src/a.ts': 'export const v = 1;\n' });
    const pr = mk({ 'app/src/a.ts': `${read}export const o = { secrets: ['NEW_KEY'] };\n` });
    assert.match(run(pr, trusted).l.warn[0], /NEW_KEY/);
    assert.deepEqual(run(pr, null).l.warn, []);
  });
  test('an undeclared read is still an error (exit 1)', () => {
    const trusted = mk({ 'app/src/a.ts': 'export const v = 1;\n' });
    const pr = mk({ 'app/src/a.ts': read });
    assert.equal(run(pr, trusted).code, 1);
  });
});
