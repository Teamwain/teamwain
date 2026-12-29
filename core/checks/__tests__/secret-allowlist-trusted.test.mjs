// T12a3 (issue #308): the secret scanner reads its configuration (teamwain.config.json + the allowlist file) from the TRUSTED copy in the gate,
// never from the PR tree it scans. Review of #306: a PR must not add an exception for its own key. Temp dirs only, no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fakeKeys } from '#core/security/secret-scan.mjs';
import { scanText } from '#core/security/secrets.mjs';
import { protectedProjectPaths } from '#core/config/index.mjs';

const LOCAL = fileURLToPath(new URL('../bin/local-checks.mjs', import.meta.url));
const SCAN = fileURLToPath(new URL('../../security/bin/secret-scan.mjs', import.meta.url));
const STARTER = join(fileURLToPath(new URL('../../../templates/starter/', import.meta.url)), 'local-checks.json');
const ALLOW = 'deploy/public-endpoints.json';
const KEY = Object.values(fakeKeys())[0];
const FILE = 'src/app.js';
const CODE = `const k = "${KEY}";\n`;
const [FINDING] = scanText(CODE);
const entry = { file: FILE, type: FINDING.type, fingerprint: FINDING.fp, reason: 'public test value, reviewed' };

/** Project tree: config (optionally pointing at the allowlist file), the secret-scan check list, the allowlist file and the code with the key. */
function tree(dir, { allowlist = null } = {}) {
  mkdirSync(join(dir, 'deploy'), { recursive: true });
  mkdirSync(join(dir, 'src'), { recursive: true });
  const files = allowlist ? { publicEndpoints: ALLOW } : {};
  writeFileSync(join(dir, 'teamwain.config.json'), JSON.stringify({ schemaVersion: 1, project: { repo: 'acme/demo', defaultBranch: 'main', timezone: 'UTC' }, trust: { actors: ['a'] }, adapters: { deploy: 'none', approve: 'none', notify: 'console' }, files }));
  const starter = JSON.parse(readFileSync(STARTER, 'utf8'));
  writeFileSync(join(dir, 'deploy', 'local-checks.json'), JSON.stringify({ ...starter, checks: starter.checks.filter((c) => c.name === 'secret-scan') }));
  if (allowlist) writeFileSync(join(dir, ALLOW), JSON.stringify({ secretAllowlist: allowlist }));
  writeFileSync(join(dir, FILE), CODE);
  return dir;
}
const cleanEnv = () => { const env = { ...process.env }; for (const k of Object.keys(env)) if (/^(GIT_|GITHUB_|ACTIONS_|RUNNER_|TEAMWAIN_)/.test(k)) delete env[k]; return env; };
const gate = (trusted, pr) => spawnSync(process.execPath, [LOCAL, '--full', '--gate', '--root', pr], { encoding: 'utf8', env: { ...cleanEnv(), TEAMWAIN_PROJECT_ROOT: trusted }, timeout: 120_000 });
const withTmp = (fn) => { const base = mkdtempSync(join(tmpdir(), 'secret-trusted-')); try { fn(base); } finally { rmSync(base, { recursive: true, force: true }); } };

test('gate: a PR that adds its own allowlist entry (and the config line for it) for its own key does NOT pass', () => {
  withTmp((base) => {
    const trusted = tree(join(base, 'trusted'));
    const pr = tree(join(base, 'pr'), { allowlist: [entry] });
    const r = gate(trusted, pr);
    const out = r.stdout + r.stderr;
    assert.notEqual(r.status, 0, out);
    assert.ok(!out.includes(KEY), 'the key must not be printed');
    // Counter-test: the same PR tree scanned locally (no gate) honours its own allowlist - unchanged local behaviour.
    const local = spawnSync(process.execPath, [SCAN], { encoding: 'utf8', cwd: pr, env: { ...cleanEnv(), TEAMWAIN_PROJECT_ROOT: pr } });
    assert.equal(local.status, 0, local.stdout + local.stderr);
  });
});

test('gate: a PR that only edits the allowlist file the trusted config already names does NOT pass either', () => {
  withTmp((base) => {
    const trusted = tree(join(base, 'trusted'), { allowlist: [] });
    const pr = tree(join(base, 'pr'), { allowlist: [entry] });
    const r = gate(trusted, pr);
    assert.notEqual(r.status, 0, r.stdout + r.stderr);
  });
});

test('gate: an exception that is in the TRUSTED copy (default branch) applies to the PR tree', () => {
  withTmp((base) => {
    const trusted = tree(join(base, 'trusted'), { allowlist: [entry] });
    const pr = tree(join(base, 'pr'));
    const r = gate(trusted, pr);
    assert.equal(r.status, 0, r.stdout + r.stderr);
  });
});

test('gate: a broken allowlist in the trusted copy fails closed (exit != 0), the PR copy is not used instead', () => {
  withTmp((base) => {
    const trusted = tree(join(base, 'trusted'), { allowlist: [] });
    writeFileSync(join(trusted, ALLOW), '{ not json');
    const pr = tree(join(base, 'pr'), { allowlist: [entry] });
    assert.notEqual(gate(trusted, pr).status, 0);
  });
});

test('local run without the gate: the project itself is the source of config and allowlist (unchanged)', () => {
  withTmp((base) => {
    const dir = tree(join(base, 'p'), { allowlist: [entry] });
    const r = spawnSync(process.execPath, [SCAN], { encoding: 'utf8', cwd: dir, env: cleanEnv() });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const bare = tree(join(base, 'q'));
    assert.equal(spawnSync(process.execPath, [SCAN], { encoding: 'utf8', cwd: bare, env: cleanEnv() }).status, 1);
  });
});

test('TEAMWAIN_TRUSTED_ROOT never reaches a check outside the gate (a stray value in the caller env cannot redirect the scanner)', () => {
  withTmp((base) => {
    const other = tree(join(base, 'other'), { allowlist: [entry] });
    const dir = tree(join(base, 'p'));
    const r = spawnSync(process.execPath, [LOCAL, '--full', '--root', dir], { encoding: 'utf8', cwd: dir, env: { ...cleanEnv(), TEAMWAIN_PROJECT_ROOT: dir, TEAMWAIN_TRUSTED_ROOT: other }, timeout: 120_000 });
    assert.notEqual(r.status, 0, 'the stray variable must not turn the finding into an allowed one: ' + r.stdout + r.stderr);
  });
});

test('risk B: the allowlist file named by files.publicEndpoints is a protected path (a PR touching it is risk B)', () => {
  withTmp((base) => {
    const dir = tree(join(base, 'p'), { allowlist: [] });
    const paths = protectedProjectPaths(dir);
    assert.ok(paths.includes(ALLOW), paths.join(', '));
    assert.ok(paths.includes('teamwain.config.json'));
  });
});

test('starter risk.json lists the conventional allowlist file among the risk B paths', () => {
  const risk = JSON.parse(readFileSync(fileURLToPath(new URL('../../../templates/starter/risk.json', import.meta.url)), 'utf8'));
  assert.ok(risk.b.paths.includes(ALLOW), risk.b.paths.join(', '));
});
