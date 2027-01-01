// Ported from <upstream> scripts/security/__tests__/deps-audit.test.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// SEC-GATE-1: dependency audit - evaluation of the npm audit output on synthetic data, validity of exceptions, exceptions in the registry.
// The product registry is replaced by a temp project (data files); nothing here touches the network or a real npm.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanGateEnv } from '#core/checks/lib/clean-gate-env.mjs';
import { allowEntryProblems, evaluateAudit } from '../deps-audit-eval.mjs';
import { loadAuditAllowlist, MAX_AUDIT_ALLOW_DAYS } from '../registry.mjs';
import { loadDepsAuditData } from '../gate-data.mjs';
import { runSelfTest } from '../deps-audit-selftest.mjs';
import { auditDirs, auditArgs, auditEnv, main, MAX_LICENCE_LINES, NPM_REGISTRY } from '../deps-audit.mjs';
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

describe('deps-audit: licences of new libraries (T206) - a notice, never red', () => {
  const lib = (license) => ({ version: '1.0.0', license });
  const lock = (libs) => ({ lockfileVersion: 3, packages: Object.fromEntries(Object.entries(libs).map(([n, l]) => [`node_modules/${n}`, lib(l)])) });
  const clean = async () => ({ json: { vulnerabilities: {} }, err: '' });
  const LICENCE = /licen[cs]e?/i;
  /** A project in git: `before` = lockfile of the base branch, `after` = of the change. */
  async function run(before, after, { env = {}, args = [], audit = clean, extra = () => {}, ...over } = {}) {
    const dir = makeGateProject({ depsAudit: { dirs: ['api'] } });
    const git = (...a) => { const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', '-c', 'commit.gpgsign=false', ...a], { cwd: dir, encoding: 'utf8', env: cleanGateEnv() }); assert.equal(r.status, 0, r.stderr); };
    try {
      if (before) put(dir, 'api/package-lock.json', before);
      git('init', '-q', '-b', 'main'); git('add', '-A'); git('commit', '-qm', 'base'); git('update-ref', 'refs/remotes/origin/main', 'HEAD');
      put(dir, 'api/package-lock.json', after);
      extra(dir);
      git('add', '-A'); git('commit', '-qm', 'change', '--allow-empty');
      const summary = join(dir, 'summary.md');
      const { l, deps } = io();
      const code = await main([`--root=${dir}`, ...args], { ...deps, audit, env: { GITHUB_STEP_SUMMARY: summary, ...env }, ...over });
      return { code, ...l, summary: existsSync(summary) ? readFileSync(summary, 'utf8') : '' };
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
  const base = lock({ old: 'MITNC-1.0' });

  test('a new library with an unusual licence: ::warning, a line in the summary, exit 0', async () => {
    const r = await run(base, lock({ old: 'MITNC-1.0', fresh: 'MITNC-1.0' }), { env: { GITHUB_ACTIONS: 'true' } });
    assert.equal(r.code, 0, r.err.join('\n'));
    const text = 'Přibyla knihovna fresh s neobvyklou licencí MITNC-1.0. Ukažte ji tomu, kdo u vás řeší smlouvy.';
    assert.deepEqual(r.warn, [`::warning::${text}`]);
    assert.equal(r.summary, `### Licence knihoven\n\n- ${text}\n`);
    assert.deepEqual((await run(base, lock({ old: 'MITNC-1.0', fresh: 'MITNC-1.0' }))).warn, [`⚠️  ${text}`]);
  });
  test('a change that does not touch the libraries, or adds a common licence, says nothing', async () => {
    for (const after of [base, lock({ old: 'MITNC-1.0', fresh: 'MIT' })]) {
      const r = await run(base, after, { extra: (dir) => put(dir, 'api/a.txt', 'x') });
      assert.equal(r.code, 0);
      assert.deepEqual(r.warn, []);
      assert.doesNotMatch(r.out.join('\n'), LICENCE);
      assert.equal(r.summary, '');
    }
  });
  test('a hostile licence or name cannot write a second command', async () => {
    const r = await run(base, lock({ old: 'MITNC-1.0', 'x\n::error::y%0A': 'A\n::error::b%0A::error::c' }), { env: { GITHUB_ACTIONS: 'true' } });
    assert.equal(r.code, 0);
    assert.equal(r.warn.length, 1);
    assert.doesNotMatch(r.warn[0], /[\n%]/);
  });
  test('many new libraries: ten notices at most, the last one only counts the rest', async () => {
    const r = await run(null, lock(Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`lib${i}`, 'MITNC-1.0']))));
    assert.equal(r.warn.length, MAX_LICENCE_LINES);
    assert.match(r.warn.at(-1), /: 21\.$/);
    assert.match(r.out.join('\n'), /lib29/);
  });
  test('Python: said once and only when its list changed, also in a project that is not a web app', async () => {
    const extra = (dir) => { put(dir, 'requirements.txt', 'made-up==1.0'); put(dir, 'api/requirements.txt', 'made-up==1.0'); };
    const python = (r) => r.warn.filter((l) => /U Pythonu licence neznáme/.test(l)).length;
    assert.equal(python(await run(base, base, { extra })), 1);
    assert.equal(python(await run(base, base)), 0);
    const other = await run(base, base, { args: ['--web-only'], extra: (dir) => { extra(dir); const f = join(dir, 'teamwain.config.json'); writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, 'utf8')), app: { profile: 'python-data' } })); }, audit: () => assert.fail('not a web app') });
    assert.equal(other.code, 0);
    assert.equal(python(other), 1);
  });
  test('the exit code is the one of the audit: a vulnerable library stays red, an unreadable base or summary changes nothing', async () => {
    const after = lock({ old: 'MITNC-1.0', fresh: 'MITNC-1.0' });
    const red = await run(base, after, { args: ['--strict'], audit: async () => ({ json: vulnJson, err: '' }) });
    assert.equal(red.code, 1);
    assert.equal(red.warn.length, 1);
    const blind = await run(base, after, { readBase: () => undefined });
    assert.equal(blind.code, 0);
    assert.deepEqual(blind.warn, ['⚠️  Licence knihoven jsme neporovnali: nejde porovnat s hlavní větví.']);
    assert.equal((await run(base, after, { readBase: () => { throw new Error('x'); } })).code, 0);
    assert.equal((await run(base, after, { env: { GITHUB_STEP_SUMMARY: join(tmpdir(), 'no-such-folder', 'x', 's.md') } })).code, 0);
  });
  test('the libraries did not change = silence, even when the base cannot be read; an unknown change says why', async () => {
    const change = (changedFiles) => ({ git: () => ({ hasBase: true, ahead: true, changedFiles }), readBase: () => undefined });
    const quiet = await run(base, base, change(['docs/a.md', 'api/package.json']));
    assert.doesNotMatch([...quiet.warn, ...quiet.out].join('\n'), LICENCE);
    assert.equal(quiet.summary, '');
    for (const files of [null, ['api/package-lock.json'], ['"api/\\303\\241/package-lock.json"']]) {
      const r = await run(base, base, change(files));
      assert.equal(r.code, 0);
      assert.equal(r.warn.filter((l) => /nejde porovnat s hlavní větví/.test(l)).length, 1, String(files));
    }
    const broken = await run(base, base, { extra: (dir) => put(dir, 'api/package-lock.json', '{ nope') });
    assert.match(broken.warn.join('\n'), /seznam knihoven nejde přečíst/);
    assert.doesNotMatch(broken.warn.join('\n'), /hlavní větví/);
  });
  test('a shallow clone (no common commit): the same list as on the base branch is silent, another one says it was not compared', async () => {
    const orphan = (dir) => { // origin/main stays, but HEAD has no history in common with it
      for (const a of [['checkout', '-q', '--orphan', 'cut'], ['add', '-A']]) assert.equal(spawnSync('git', a, { cwd: dir, env: cleanGateEnv() }).status, 0);
    };
    const same = await run(base, base, { extra: orphan });
    assert.equal(same.code, 0);
    assert.doesNotMatch([...same.warn, ...same.out].join('\n'), LICENCE);
    const other = await run(base, lock({ old: 'MITNC-1.0', fresh: 'MITNC-1.0' }), { extra: orphan });
    assert.match(other.warn.join('\n'), /nejde porovnat s hlavní větví/);
  });
  test('yarn, pnpm and bun: said once and only when their list changed', async () => {
    const said = (r) => r.warn.filter((l) => /licence neznáme: kontrola umí číst jen seznam od npm/.test(l));
    for (const [file, name] of [['yarn.lock', 'yarn'], ['ui/pnpm-lock.yaml', 'pnpm'], ['bun.lock', 'bun']]) {
      const r = await run(base, base, { extra: (dir) => put(dir, file, 'x') });
      assert.equal(r.code, 0);
      assert.equal(said(r).length, 1, file);
      assert.ok(said(r)[0].includes(name));
    }
    assert.equal(said(await run(base, base)).length, 0);
  });
  test('no network: fetch is never called and npm audit is the only injected call', async () => {
    const real = globalThis.fetch;
    globalThis.fetch = () => assert.fail('network');
    try {
      let audits = 0;
      const r = await run(base, lock({ old: 'MITNC-1.0', fresh: 'MITNC-1.0' }), { audit: async () => { audits += 1; return clean(); } });
      assert.equal(r.code, 0);
      assert.equal(audits, 1);
    } finally { globalThis.fetch = real; }
  });
});
