// T12a2 (issue #300): reserved placeholder {TEAMWAIN} + the starter's secret-scan check in the gate. Temp dirs only, no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateChecksFile } from '../checks-file.mjs';
import { substitute } from '../run.mjs';
import { teamwainRoot } from '../lib/teamwain-root.mjs';
import { fakeKeys } from '#core/security/secret-scan.mjs';
import { classifyFailure, explainError } from '#core/human/errors.mjs';

const LOCAL = fileURLToPath(new URL('../bin/local-checks.mjs', import.meta.url));
const STARTER = join(fileURLToPath(new URL('../../../templates/starter/', import.meta.url)), 'local-checks.json');
const ok = { name: 'a', kind: 'fast', argv: ['node', '-e', '0'] };
const base = (checks, extra = {}) => ({ schemaVersion: 1, checks, ...extra });

test('{TEAMWAIN} resolves to the teamwain code root (secret-scan lives there); the project siblings cannot override it', () => {
  const root = teamwainRoot();
  assert.ok(existsSync(join(root, 'core', 'security', 'bin', 'secret-scan.mjs')), root);
  assert.deepEqual(substitute(['x', '{TEAMWAIN}/core/y.mjs'], {}), ['x', `${root}/core/y.mjs`]);
  assert.equal(substitute(['{TEAMWAIN}'], { TEAMWAIN: '/evil' })[0], root);
});

test('validation: {TEAMWAIN} allowed in arguments of any kind, never in the command; the sibling name TEAMWAIN is reserved; other unknown placeholders still fail', () => {
  assert.doesNotThrow(() => validateChecksFile(base([{ ...ok, argv: ['node', '{TEAMWAIN}/x.mjs'] }])));
  assert.throws(() => validateChecksFile(base([{ ...ok, argv: ['{TEAMWAIN}/node', 'x'] }])), /not allowed in the command/);
  assert.throws(() => validateChecksFile(base([ok], { siblings: { TEAMWAIN: { path: '../x' } } })), /reserved/);
  assert.throws(() => validateChecksFile(base([{ ...ok, argv: ['node', '{OTHER}/x'] }])), /placeholder \{OTHER\}/);
});

test('the starter ships the secret-scan check (secGate) and it is valid', () => {
  const cfg = validateChecksFile(JSON.parse(readFileSync(STARTER, 'utf8')));
  const c = cfg.checks.find((x) => x.name === 'secret-scan');
  assert.ok(c && c.kind === 'fast' && c.secGate === true);
  assert.deepEqual(c.argv, ['node', '{TEAMWAIN}/core/security/bin/secret-scan.mjs']);
  const risk = JSON.parse(readFileSync(STARTER.replace('local-checks', 'gate-risk'), 'utf8'));
  assert.deepEqual(risk.areas.checks['secret-scan'], ['*']);
});

// --- gate run over a trusted project (the starter list) and a PR tree ---------------------------------------------
const git = (cwd, ...a) => spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd, encoding: 'utf8' });
function tree(dir, files) {
  mkdirSync(join(dir, 'deploy'), { recursive: true });
  writeFileSync(join(dir, 'teamwain.config.json'), JSON.stringify({ schemaVersion: 1, project: { repo: 'acme/demo', defaultBranch: 'main', timezone: 'UTC' }, trust: { actors: ['a'] }, adapters: { deploy: 'none', approve: 'none', notify: 'console' } }));
  const starter = JSON.parse(readFileSync(STARTER, 'utf8'));
  // only the secret-scan check: `npm run check` has no package.json in the temp tree
  writeFileSync(join(dir, 'deploy', 'local-checks.json'), JSON.stringify({ ...starter, checks: starter.checks.filter((c) => c.name === 'secret-scan') }));
  for (const [f, text] of Object.entries(files)) { mkdirSync(join(dir, f, '..'), { recursive: true }); writeFileSync(join(dir, f), text); }
  git(dir, 'init', '-q'); git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'x');
  return dir;
}
function gate(trusted, pr) {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (/^(GIT_|GITHUB_|ACTIONS_|RUNNER_)/.test(k)) delete env[k];
  return spawnSync(process.execPath, [LOCAL, '--full', '--gate', '--root', pr], { encoding: 'utf8', env: { ...env, TEAMWAIN_PROJECT_ROOT: trusted }, timeout: 120_000 });
}

test('gate: a clean PR passes, a PR with a key fails with the scanner output and a human explanation (the value is never printed)', () => {
  const base = mkdtempSync(join(tmpdir(), 'secret-gate-'));
  try {
    const key = Object.values(fakeKeys())[0];
    const trusted = tree(join(base, 'trusted'), { 'README.md': 'clean\n' });
    const clean = tree(join(base, 'clean'), { 'README.md': 'clean\n' });
    const dirty = tree(join(base, 'dirty'), { 'src/app.js': `const k = "${key}";\n` });
    const r1 = gate(trusted, clean);
    assert.equal(r1.status, 0, r1.stdout + r1.stderr);
    assert.match(r1.stdout, /secret-scan/);
    const r2 = gate(trusted, dirty);
    const out = r2.stdout + r2.stderr;
    assert.notEqual(r2.status, 0, out);
    assert.ok(!out.includes(key), 'the key must not be printed');
    assert.equal(classifyFailure(out), 'secretInCode');
    for (const lang of ['en', 'cs']) assert.ok(explainError('secretInCode', lang).title.length > 5);
    assert.match(explainError('secretInCode', 'cs').title, /klíč/);
  } finally { rmSync(base, { recursive: true, force: true }); }
});
