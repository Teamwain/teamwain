// Ported from <upstream> scripts/security/__tests__/deps-audit.test.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// SEC-GATE-1: dependency audit - evaluation of the npm audit output on synthetic data, validity of exceptions, exceptions in the registry.
// The product registry is replaced by a temp project (data files); nothing here touches the network or a real npm.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanGateEnv } from '#core/checks/lib/clean-gate-env.mjs';
import { allowEntryProblems, evaluateAudit } from '../deps-audit-eval.mjs';
import { loadAuditAllowlist, MAX_AUDIT_ALLOW_DAYS } from '../registry.mjs';
import { loadDepsAuditData } from '../gate-data.mjs';
import { runSelfTest } from '../deps-audit-selftest.mjs';
import { auditDirs, auditArgs, auditEnv, main, NPM_REGISTRY } from '../deps-audit.mjs';
import { makeGateProject, put } from './gate-helper.mjs';

const GHSA = 'GHSA-aaaa-bbbb-cccc';
const allow = (over = {}) => ({ dir: 'api', ghsa: GHSA, package: 'tar', reason: 'oprava čeká na upstream, nepoužité v produkci', added: '2026-10-15', expires: '2026-11-10', ...over });
const DATA = { dirs: ['api', 'ui', 'tools/mcp'], dirGlobs: ['mods/*'] };
const io = () => { const l = { out: [], err: [], warn: [] }; return { l, deps: { out: (m) => l.out.push(m), err: (m) => l.err.push(m), warn: (m) => l.warn.push(m) } }; };
const withLocks = (dir, rels) => { for (const r of rels) put(dir, `${r}/package-lock.json`, '{}'); };
const vulnJson = { auditReportVersion: 2, vulnerabilities: { tar: { name: 'tar', severity: 'high', via: [{ source: 1, name: 'tar', title: 't', url: `https://github.com/advisories/${GHSA}`, severity: 'high' }] } } };

describe('deps-audit', () => {
  test('sebetest: všechny případy projdou', () => {
    for (const r of runSelfTest()) assert.ok(r.ok, `${r.label}: ${r.detail}`);
  });
  test('CLI --self-test končí 0', () => {
    const r = spawnSync(process.execPath, [join(import.meta.dirname, '..', 'bin', 'deps-audit.mjs'), '--self-test'], { encoding: 'utf8', env: cleanGateEnv() });
    assert.equal(r.status, 0, r.stdout + r.stderr);
  });
  test('výjimka: přesně 30 dní platí, 31 dní ne, datum expirace včerejšku ne', () => {
    const e = (added, expires) => ({ dir: 'ui', ghsa: 'GHSA-aaaa-bbbb-cccc', package: 'p', reason: 'dostatečně dlouhý důvod', added, expires });
    assert.deepEqual(allowEntryProblems(e('2026-10-20', '2026-11-19'), '2026-10-20'), []);
    assert.ok(allowEntryProblems(e('2026-10-20', '2026-11-20'), '2026-10-20').length > 0);
    assert.ok(allowEntryProblems(e('2026-10-01', '2026-10-19'), '2026-10-20').length > 0);
    assert.ok(allowEntryProblems(e('neplatné', '2026-10-19'), '2026-10-20').length > 0);
  });
  test('prázdný objekt vulnerabilities = zelená; chybějící sekce = přeskočeno', () => {
    assert.equal(evaluateAudit('ui', { vulnerabilities: {} }, [], '2026-10-20').status, 'ok');
    assert.equal(evaluateAudit('ui', {}, [], '2026-10-20').status, 'skipped');
  });
  test('složky auditu: functions, admin, web a moduly s lockfile', () => {
    const dir = makeGateProject({ depsAudit: DATA });
    try {
      withLocks(dir, ['api', 'ui', 'tools/mcp', 'mods/mail', 'mods/crm']);
      mkdirSync(join(dir, 'mods', 'nolock'), { recursive: true });                // a module without its own lockfile is not audited
      const dirs = auditDirs(dir, loadDepsAuditData(dir));
      for (const d of ['api', 'ui', 'mods/mail', 'mods/crm', 'tools/mcp']) assert.ok(dirs.includes(d), d);
      assert.ok(!dirs.includes('mods/nolock'));
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  test('výjimky v registru jsou dobře utvořené (délka max 30 dní, důvod, datum)', () => {
    const dir = makeGateProject({ depsAudit: DATA, publicEndpoints: { auditAllowlist: [allow(), allow({ dir: 'ui', ghsa: 'GHSA-dddd-eeee-ffff' })] } });
    try {
      for (const a of loadAuditAllowlist(dir).allowlist) {
        assert.deepEqual(allowEntryProblems(a, a.added), [], `${a.dir}:${a.ghsa}`);
        assert.ok(Date.parse(a.expires) - Date.parse(a.added) <= MAX_AUDIT_ALLOW_DAYS * 86_400_000);
      }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  test('npm audit běží s pevným registrem a bez uživatelské konfigurace; npm_config_* z prostředí se zahazuje (kromě proxy a certifikátů)', () => {
    assert.ok(auditArgs.includes('--userconfig=/dev/null') || auditArgs.some((a) => a.startsWith('--userconfig=')));
    assert.ok(auditArgs.includes(`--registry=${NPM_REGISTRY}`));
    const env = auditEnv({ npm_config_registry: 'https://evil.example/', NPM_CONFIG_USERCONFIG: '/tmp/x', 'npm_config_//evil.example/:_authtoken': 't', npm_config_https_proxy: 'http://p:1', npm_config_cafile: '/c.pem', HOME: '/h' });
    assert.deepEqual(Object.keys(env).sort(), ['HOME', 'npm_config_cafile', 'npm_config_https_proxy']);
  });
  test('výjimky v registru jsou vázané na GHSA (jedno doporučení = jedna výjimka)', () => {
    const list = [allow(), allow({ dir: 'ui' }), allow({ ghsa: '12345' }), allow({ ghsa: 'pkg:orphan' })];
    const dir = makeGateProject({ depsAudit: DATA, publicEndpoints: { auditAllowlist: list } });
    try {
      const got = loadAuditAllowlist(dir).allowlist;
      assert.ok(got.length > 0);
      assert.equal(new Set(got.map((a) => `${a.dir}#${a.ghsa}`)).size, got.length, 'duplicitní výjimka');
      for (const a of got) assert.match(a.ghsa, /^(?:GHSA(?:-[a-z0-9]{4}){3}|\d{4,}|pkg:.+)$/, `${a.dir}:${a.ghsa}`);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe('deps-audit: config of the port (fail closed, no network)', () => {
  const cleanup = (dir) => rmSync(dir, { recursive: true, force: true });
  test('deps-audit: files.depsAudit not configured = tool error (exit 2), never "clean"', async () => {
    const dir = makeGateProject({});
    try {
      const { l, deps } = io();
      assert.equal(await main([`--root=${dir}`], { ...deps, audit: () => assert.fail('no audit without data') }), 2);
      assert.match(l.err.join('\n'), /files\.depsAudit is not configured/);
    } finally { cleanup(dir); }
  });
  test('deps-audit: missing file, invalid JSON, wrong shape, a symlink out of the project = tool error (exit 2)', async () => {
    const cases = {
      'missing file': (dir) => rmSync(join(dir, 'deploy', 'deps-audit.json')),
      'invalid JSON': (dir) => writeFileSync(join(dir, 'deploy', 'deps-audit.json'), '{ nope'),
      'no dirs': (dir) => put(dir, 'deploy/deps-audit.json', { dirs: [], dirGlobs: [] }),
      'absolute dir': (dir) => put(dir, 'deploy/deps-audit.json', { dirs: ['/etc'] }),
      'dir with ..': (dir) => put(dir, 'deploy/deps-audit.json', { dirs: ['../x'] }),
      'glob not one level': (dir) => put(dir, 'deploy/deps-audit.json', { dirs: ['api'], dirGlobs: ['a/**'] }),
      'symlinked data file': (dir) => { const out = mkdtempSync(join(tmpdir(), 'teamwain-out-')); put(out, 'x.json', DATA); rmSync(join(dir, 'deploy', 'deps-audit.json')); symlinkSync(join(out, 'x.json'), join(dir, 'deploy', 'deps-audit.json')); },
    };
    for (const [name, mutate] of Object.entries(cases)) {
      const dir = makeGateProject({ depsAudit: DATA });
      try {
        withLocks(dir, ['api']);
        mutate(dir);
        const { deps } = io();
        assert.equal(await main([`--root=${dir}`], { ...deps, audit: () => assert.fail(name) }), 2, name);
      } finally { cleanup(dir); }
    }
  });
  test('deps-audit: configured allowlist file without auditAllowlist array = tool error; not configured = empty allowlist', async () => {
    const dir = makeGateProject({ depsAudit: DATA, publicEndpoints: { secretAllowlist: [] } });
    try {
      withLocks(dir, ['api']);
      const { deps } = io();
      assert.equal(await main([`--root=${dir}`], { ...deps, audit: () => assert.fail('no audit with a broken allowlist') }), 2);
    } finally { cleanup(dir); }
    const dir2 = makeGateProject({ depsAudit: DATA });
    try { assert.deepEqual(loadAuditAllowlist(dir2), { allowlist: [], source: null }); } finally { cleanup(dir2); }
  });
  test('deps-audit: no folder with a lockfile = blind check (exit 2)', async () => {
    const dir = makeGateProject({ depsAudit: DATA });
    try {
      const { l, deps } = io();
      assert.equal(await main([`--root=${dir}`], { ...deps, audit: () => assert.fail('nothing to audit') }), 2);
      assert.match(l.err.join('\n'), /oslepla/);
    } finally { cleanup(dir); }
  });
  test('deps-audit: injected npm audit - a finding is red in a binding run, yellow in a non-binding one, an exception relieves it; base branch from config', async () => {
    const dir = makeGateProject({ depsAudit: DATA, defaultBranch: 'trunk', publicEndpoints: { auditAllowlist: [allow({ added: '2026-10-15', expires: '2026-11-10' })] } });
    try {
      withLocks(dir, ['api', 'ui']);
      const seen = [];
      const audit = async (cwd) => (cwd.endsWith('api') ? { json: vulnJson, err: '' } : { json: { vulnerabilities: {} }, err: '' });
      const git = (root, base) => { seen.push(base); return { hasBase: true, ahead: true, changedFiles: ['docs/a.md'] }; };
      let r = io();
      assert.equal(await main([`--root=${dir}`, '--strict', '--today=2027-01-01'], { ...r.deps, audit, git }), 1);
      assert.match(r.l.err.join('\n'), /api: tar \(high\) GHSA-aaaa-bbbb-cccc/);
      r = io();
      assert.equal(await main([`--root=${dir}`, '--no-strict', '--today=2027-01-01'], { ...r.deps, audit, git }), 0);
      assert.match(r.l.warn.join('\n'), /api: tar \(high\)/);
      r = io();
      assert.equal(await main([`--root=${dir}`, '--strict', '--today=2026-10-20'], { ...r.deps, audit, git }), 0, r.l.err.join('\n'));
      assert.deepEqual([...new Set(seen)], ['trunk']);
    } finally { cleanup(dir); }
  });
});
