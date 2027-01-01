// T12a4 (issue #313): the scanners deps-audit, check-process-env, semgrep, endpoint-scan and endpoint-probe read their configuration and exceptions
// from the TRUSTED copy (TEAMWAIN_TRUSTED_ROOT, set by the gate) and only scan the PR tree. Review of #309: a PR must not add an exception for itself.
// Per scanner: an exception added only in the PR does not apply · an exception from the trusted copy applies · locally (no variable) unchanged ·
// a broken trusted configuration fails closed. Temp dirs only, no network, no real npm / Semgrep.
import { test, describe, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { main as depsMain } from '../deps-audit.mjs';
import { main as procEnvMain } from '../check-process-env.mjs';
import { main as semgrepMain } from '../semgrep.mjs';
import { main as scanMain } from '../endpoint-scan.mjs';
import { main as probeMain } from '../endpoint-probe.mjs';
import { TRUSTED_ROOT_ENV } from '#core/config/index.mjs';

const dirs = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const put = (dir, rel, content) => { mkdirSync(dirname(join(dir, rel)), { recursive: true }); writeFileSync(join(dir, rel), typeof content === 'string' ? content : JSON.stringify(content)); };
/** Project tree: teamwain.config.json (`files`, `branch`) + data files `{ rel: content }`. */
function tree(label, { files = {}, data = {}, branch = 'main' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), `trusted-cfg-${label}-`));
  dirs.push(dir);
  put(dir, 'teamwain.config.json', { schemaVersion: 1, project: { repo: 'acme/demo', defaultBranch: branch, timezone: 'UTC' }, trust: { actors: ['a'] }, adapters: { deploy: 'none', approve: 'none', notify: 'console' }, files });
  for (const [rel, content] of Object.entries(data)) put(dir, rel, content);
  return dir;
}
const cap = () => { const l = { out: [], err: [], warn: [] }; return { l, io: { out: (m) => l.out.push(m), err: (m) => l.err.push(m), warn: (m) => l.warn.push(m) } }; };
const gateEnv = (trusted, pr) => ({ TEAMWAIN_PROJECT_ROOT: pr, [TRUSTED_ROOT_ENV]: trusted });
const localEnv = (pr) => ({ TEAMWAIN_PROJECT_ROOT: pr });

// ---------------------------------------------------------------------------------------------------- deps-audit
describe('deps-audit reads config + auditAllowlist from the trusted copy', () => {
  const GHSA = 'GHSA-aaaa-bbbb-cccc';
  const entry = { dir: 'api', ghsa: GHSA, package: 'tar', reason: 'fix waits for upstream, not used in production', added: '2026-10-15', expires: '2026-11-10' };
  const vuln = { auditReportVersion: 2, vulnerabilities: { tar: { name: 'tar', severity: 'high', via: [{ source: 1, name: 'tar', title: 't', url: `https://github.com/advisories/${GHSA}`, severity: 'high' }] } } };
  const files = { depsAudit: 'deploy/deps-audit.json', publicEndpoints: 'deploy/public-endpoints.json' };
  const mk = (label, allow, extra = {}) => tree(label, { files, data: { 'deploy/deps-audit.json': { dirs: ['api'] }, 'deploy/public-endpoints.json': { auditAllowlist: allow }, 'api/package-lock.json': '{}', ...extra } });
  const run = (env, root) => { const { l, io } = cap(); return depsMain(['--strict', '--today=2026-10-20'], { ...io, env, cwd: root, audit: async () => ({ json: vuln, err: '' }), git: () => ({ hasBase: false, ahead: false, changedFiles: null }) }).then((code) => ({ code, l })); };

  test('an exception added only in the PR does not apply (red)', async () => {
    const trusted = mk('t', []); const pr = mk('p', [entry]);
    assert.equal((await run(gateEnv(trusted, pr), pr)).code, 1);
  });
  test('an exception from the trusted copy applies', async () => {
    const trusted = mk('t', [entry]); const pr = mk('p', []);
    assert.equal((await run(gateEnv(trusted, pr), pr)).code, 0);
  });
  test('locally (no TEAMWAIN_TRUSTED_ROOT) the project reads itself, unchanged', async () => {
    const pr = mk('p', [entry]);
    assert.equal((await run(localEnv(pr), pr)).code, 0);
  });
  test('a PR cannot drop an audited folder from the config: the folders come from the trusted copy', async () => {
    const trusted = mk('t', []);
    const pr = tree('p', { files, data: { 'deploy/deps-audit.json': { dirs: ['other'] }, 'deploy/public-endpoints.json': { auditAllowlist: [] }, 'api/package-lock.json': '{}', 'other/package-lock.json': '{}' } });
    const { code, l } = await run(gateEnv(trusted, pr), pr);
    assert.equal(code, 1);
    assert.ok(l.err.some((m) => /api/.test(m)), 'the folder of the trusted config is audited');
  });
  test('fail closed: a broken trusted allowlist = exit 2, the PR allowlist is no substitute', async () => {
    const trusted = tree('t', { files, data: { 'deploy/deps-audit.json': { dirs: ['api'] }, 'deploy/public-endpoints.json': '{ not json' } });
    const pr = mk('p', [entry]);
    const { code, l } = await run(gateEnv(trusted, pr), pr);
    assert.equal(code, 2, l.err.join('\n'));
  });
});

// ------------------------------------------------------------------------------------------------ check-process-env
describe('check-process-env reads exceptions + registry from the trusted copy', () => {
  const files = { publicEndpoints: 'deploy/public-endpoints.json', functionsRegistry: 'deploy/fn-registry.json' };
  const penv = (extra = {}) => ({ sourceDirs: ['app/src'], exceptions: [], ...extra });
  const mk = (label, processEnv, registry = { functions: [] }) => tree(label, { files, data: {
    'deploy/public-endpoints.json': { secretAllowlist: [], processEnv }, 'deploy/fn-registry.json': registry, 'app/src/a.ts': 'const a = process.env.FOO_FLAG;\n' } });
  const exception = { name: 'FOO_FLAG', reason: 'a debug switch, off when the variable is unset' };
  const run = (env, pr) => { const { l, io } = cap(); return { code: procEnvMain([`--root=${pr}`], { ...io, log: io.out, env }), l }; };

  test('an exception added only in the PR does not apply', () => {
    const trusted = mk('t', penv()); const pr = mk('p', penv({ exceptions: [exception] }));
    assert.equal(run(gateEnv(trusted, pr), pr).code, 1);
  });
  test('an exception from the trusted copy applies', () => {
    const trusted = mk('t', penv({ exceptions: [exception] })); const pr = mk('p', penv());
    assert.equal(run(gateEnv(trusted, pr), pr).code, 0);
  });
  test('locally the project reads itself, unchanged', () => {
    const pr = mk('p', penv({ exceptions: [exception] }));
    assert.equal(run(localEnv(pr), pr).code, 0);
  });
  test('a secret added only to the PR functions registry does not legalise the read', () => {
    const trusted = mk('t', penv()); const pr = mk('p', penv(), { functions: [{ name: 'f', secrets: ['FOO_FLAG'] }] });
    assert.equal(run(gateEnv(trusted, pr), pr).code, 1);
    assert.equal(run(localEnv(pr), pr).code, 0, 'locally the registry of the project counts, unchanged');
  });
  test('fail closed: a broken trusted data file = exit 2', () => {
    const trusted = mk('t', penv()); put(trusted, 'deploy/public-endpoints.json', '{ not json');
    const pr = mk('p', penv({ exceptions: [exception] }));
    assert.equal(run(gateEnv(trusted, pr), pr).code, 2);
  });
});

// ---------------------------------------------------------------------------------------------------------- semgrep
describe('semgrep reads its data file (dirs, configDir, base branch, preinstall dir) from the trusted copy', () => {
  const files = { semgrep: 'deploy/semgrep.json' };
  const sem = (over = {}) => ({ scanDirs: ['src'], fixturesDir: 'fixtures', ...over });
  const mk = (label, data, branch = 'main') => tree(label, { files, branch, data: { 'deploy/semgrep.json': data, 'src/a.js': '1;\n' } });
  /** gitCtx stops the run right after the data was loaded and records what it was called with. */
  const probe = (env, pr) => {
    const seen = {};
    const { io } = cap();
    let code;
    try { code = semgrepMain([`--root=${pr}`], { ...io, env, gitCtx: (root, base) => { seen.base = base; throw new Error('stop-after-data'); } }); } catch (e) { seen.stopped = e.message; }
    return { seen, code };
  };

  test('the base branch comes from the trusted config, not from the PR config', () => {
    const trusted = mk('t', sem(), 'main'); const pr = mk('p', sem(), 'evil-base');
    assert.deepEqual(probe(gateEnv(trusted, pr), pr).seen, { base: 'main', stopped: 'stop-after-data' });
  });
  test('locally the project reads itself, unchanged', () => {
    const pr = mk('p', sem(), 'evil-base');
    assert.equal(probe(localEnv(pr), pr).seen.base, 'evil-base');
  });
  test('fail closed: the trusted copy has no semgrep data = exit 2, the PR data is no substitute', () => {
    const trusted = tree('t'); const pr = mk('p', sem());
    const r = probe(gateEnv(trusted, pr), pr);
    assert.equal(r.code, 2);
    assert.equal(r.seen.base, undefined, 'the run stopped before anything was scanned');
  });
  test('fail closed: an invalid trusted data file = exit 2', () => {
    const trusted = mk('t', sem({ fixturesDir: '../outside' })); const pr = mk('p', sem());
    assert.equal(probe(gateEnv(trusted, pr), pr).code, 2);
  });
});

// ---------------------------------------------------------------------------------- endpoint-scan / endpoint-probe
describe('endpoint-scan and endpoint-probe read config + registry from the trusted copy', () => {
  const files = { publicEndpoints: 'deploy/public-endpoints.json' };
  const mk = (label, repo) => { const d = tree(label, { files, data: { 'deploy/public-endpoints.json': { guards: ['gate'], endpoints: [] } } }); put(d, 'teamwain.config.json', { schemaVersion: 1, project: { repo, defaultBranch: 'main', timezone: 'UTC' }, trust: { actors: ['a'] }, adapters: { deploy: 'none', approve: 'none', notify: 'console' }, files }); return d; };
  const spyAdapters = (seen) => ({ deploy: {
    endpointScan: async (ctx) => { Object.assign(seen, ctx); return { applicable: false }; },
    probeTargets: async (ctx) => { Object.assign(seen, ctx); return { applicable: false }; },
  }, notify: null });

  test('endpoint-scan: the config and dataRoot are the trusted copy, root stays the scanned PR tree', async () => {
    const trusted = mk('t', 'acme/trusted'); const pr = mk('p', 'acme/pr'); const seen = {};
    const { io } = cap();
    assert.equal(await scanMain([], { ...io, env: gateEnv(trusted, pr), adapters: spyAdapters(seen) }), 0);
    assert.equal(seen.root, pr);
    assert.equal(seen.dataRoot, trusted);
    assert.equal(seen.config.project.repo, 'acme/trusted');
  });
  test('endpoint-scan locally: no dataRoot, the project reads itself', async () => {
    const pr = mk('p', 'acme/pr'); const seen = {};
    const { io } = cap();
    await scanMain([], { ...io, env: localEnv(pr), adapters: spyAdapters(seen) });
    assert.equal(seen.root, pr);
    assert.equal(seen.dataRoot, undefined);
    assert.equal(seen.config.project.repo, 'acme/pr');
  });
  test('endpoint-scan fail closed: a broken trusted config = exit 2', async () => {
    const trusted = mk('t', 'acme/trusted'); put(trusted, 'teamwain.config.json', '{ not json'); const pr = mk('p', 'acme/pr');
    const { io } = cap();
    assert.equal(await scanMain([], { ...io, env: gateEnv(trusted, pr), adapters: spyAdapters({}) }), 2);
  });
  test('endpoint-probe: the whole plan (config, registry, targets) is the trusted copy; locally unchanged', async () => {
    const trusted = mk('t', 'acme/trusted'); const pr = mk('p', 'acme/pr');
    const seen = {}; const { io } = cap();
    assert.equal(await probeMain([], { ...io, env: gateEnv(trusted, pr), cwd: pr, adapters: spyAdapters(seen) }), 0);
    assert.equal(seen.root, trusted);
    assert.equal(seen.config.project.repo, 'acme/trusted');
    const local = {};
    await probeMain([], { ...io, env: localEnv(pr), cwd: pr, adapters: spyAdapters(local) });
    assert.equal(local.root, pr);
    assert.equal(local.config.project.repo, 'acme/pr');
  });
  test('endpoint-probe fail closed: a broken trusted config = exit 2', async () => {
    const trusted = mk('t', 'acme/trusted'); put(trusted, 'teamwain.config.json', '{ not json'); const pr = mk('p', 'acme/pr');
    const { io } = cap();
    assert.equal(await probeMain([], { ...io, env: gateEnv(trusted, pr), cwd: pr, adapters: spyAdapters({}) }), 2);
  });
});
