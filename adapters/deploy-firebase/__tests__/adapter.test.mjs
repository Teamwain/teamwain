// deploy-firebase adapter (T2e1): contract, project data from the config, no network and no firebase/gcloud binaries.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync, chmodSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadAdapters } from '#core/adapters/load.mjs';
import { assertDeployAdapter, probeDeployAdapter, UNIT_STATUS } from '#core/adapters/contract.mjs';
import { parseProjectConfig } from '#core/config/index.mjs';
import adapter from '../index.mjs';
import { secretsReadBy, secretNames } from '../lib/secrets-used.mjs';
import { dataPath, functionUrl, resolveOptions } from '../lib/options.mjs';
import { makeProject, CONFIG, PREFIX } from './fixture.mjs';

const ctxOf = (root, config = CONFIG) => ({ root, config: parseProjectConfig(config) });

test('loadAdapters s deploy firebase adapter načte a ověří kontraktem; deploy-none se nemění', async () => {
  const set = await loadAdapters({ adapters: { deploy: 'firebase', approve: 'none', notify: 'console' } });
  assert.equal(set.deploy.name, 'firebase');
  const none = await loadAdapters({ adapters: { deploy: 'none', approve: 'none', notify: 'console' } });
  assert.deepEqual(await none.deploy.inventory(), []);
  await probeDeployAdapter(assertDeployAdapter(adapter, 'firebase'));
});

test('inventory: registr + runtime-sa projektu; bez konfigurace prázdný seznam', async () => {
  const root = makeProject();
  const inv = await adapter.inventory(ctxOf(root));
  assert.deepEqual(inv.map((u) => [u.name, u.class, u.runtimeAccount]), [
    ['fnPublic', 'normal', `${PREFIX}web`], ['fnCallable', 'normal', `${PREFIX}web`], ['fnFrozen', 'frozen', 'compute']]);
  assert.deepEqual(await adapter.inventory({}), []);
});

test('inventory: nastavený, ale chybějící nebo rozbitý soubor je chyba (fail closed)', async () => {
  const root = makeProject({ 'deploy/registry.json': '{ broken' });
  await assert.rejects(adapter.inventory(ctxOf(root)), /not valid JSON/);
  const missing = makeProject();
  await assert.rejects(adapter.inventory(ctxOf(missing, { ...CONFIG, files: { ...CONFIG.files, runtimeSa: 'deploy/nope.json' } })), /does not exist/);
  assert.throws(() => dataPath({ root: missing, config: { files: { runtimeSa: '../outside.json' } } }, 'runtimeSa'), /outside the project root/);
});

test('planWindow bez otisků: nic se neplánuje, chyba (fail closed jako upstream plan.mjs exit 2; review PR #33)', async () => {
  const ctx = ctxOf(makeProject());
  const units = await adapter.inventory(ctx);
  for (const extra of [{}, { current: { a: '1' } }, { baseline: { a: '1' } }]) {
    const plan = await adapter.planWindow({ changedFiles: ['backend/src/util.ts', 'package.json'], units, ctx: { ...ctx, ...extra } });
    assert.deepEqual(plan.toDeploy, []);
    assert.deepEqual(plan.rows, []);
    assert.match(plan.errors[0], /needs fingerprints/);
  }
});

test('options: batchSize/discoveryTimeout v mezích, projectId povinný s configem, localPackages uvnitř projektu (review PR #33)', async () => {
  const base = ctxOf(makeProject());
  const withOpts = (o) => ({ ...base, config: { ...base.config, adapterOptions: { 'deploy-firebase': { ...(base.config.adapterOptions?.['deploy-firebase'] ?? {}), ...o } } } });
  for (const bad of [{ batchSize: 0 }, { batchSize: 51 }, { batchSize: 1.5 }, { discoveryTimeout: 0 }, { projectId: '' }, { localPackages: { '@x/y': '../../etc' } }, { localPackages: { '@x/y': '/etc' } }]) {
    await assert.rejects(adapter.httpChecks({ units: [], ctx: withOpts(bad) }).then(() => adapter.planWindow({ units: [], ctx: { ...withOpts(bad), current: {}, baseline: {} } })), /adapterOptions/, JSON.stringify(bad));
  }
});

test('planWindow s otisky: statusy jsou namapované na UNIT_STATUS a frozen se změnou je chyba', async () => {
  const ctx = { ...ctxOf(makeProject()), current: { a: '2', b: '1', c: '1', fnFrozen: '2' }, baseline: { a: '1', b: '1', gone: '1', fnFrozen: '1' } };
  const units = [{ name: 'a', class: 'normal' }, { name: 'b', class: 'normal' }, { name: 'c', class: 'normal' }, { name: 'fnFrozen', class: 'frozen' }];
  const plan = await adapter.planWindow({ units, ctx });
  const status = Object.fromEntries(plan.rows.map((r) => [r.name, r.status]));
  assert.deepEqual(status, { a: UNIT_STATUS.changed, b: UNIT_STATUS.same, c: UNIT_STATUS.new, fnFrozen: UNIT_STATUS.changed, gone: UNIT_STATUS.baselineOnly });
  assert.deepEqual(plan.toDeploy.sort(), ['a', 'c', 'fnFrozen']);
  assert.equal(plan.errors.length, 1);
});

test('buildSteps s prázdným plánem vrací prázdný seznam bez chyb; httpChecks čte files.publicEndpoints', async () => {
  const ctx = ctxOf(makeProject());
  const steps = await adapter.buildSteps({ plan: { rows: [], toDeploy: [], errors: [] }, ctx });
  assert.deepEqual([...steps], []);
  assert.deepEqual(steps.errors, []);
  const checks = await adapter.httpChecks({ units: await adapter.inventory(ctx), ctx });
  assert.deepEqual(checks.map((c) => [c.name, c.expectStatus]), [['fnPublic', 200], ['fnCallable', 401]]);
  assert.equal(checks[1].url, 'https://europe-west3-acme-demo.cloudfunctions.net/fnCallable');
  assert.deepEqual([...await adapter.httpChecks({ units: [{ name: 'fnFrozen' }], ctx })], []);
});

test('dependenciesOf a secretsUsed: uzávěra importů a klíče, které kód skutečně čte', async () => {
  const ctx = ctxOf(makeProject());
  const deps = await adapter.dependenciesOf('fnPublic', ctx);
  assert.deepEqual(deps, ['backend/src/fnPublic.ts', 'backend/src/sa.ts', 'backend/src/secrets.ts', 'backend/src/util.ts']);
  assert.deepEqual(await adapter.dependenciesOf('fnCallable', ctx), ['backend/src/fnCallable.ts', 'backend/src/sa.ts']);
  assert.deepEqual(await adapter.dependenciesOf('neexistuje', ctx), []);
  assert.deepEqual(await adapter.secretsUsed(ctx), ['MAIL_KEY']);
});

test('secretsReadBy: value(), process.env, řetězec; komentář se nepočítá', () => {
  const names = ['A_KEY', 'B_KEY', 'C_KEY', 'D_KEY'];
  const text = "const x = A_KEY.value(); const y = process.env.B_KEY; const z = process.env['C_KEY'];\n// D_KEY.value()\n";
  assert.deepEqual(secretsReadBy(text, names), ['A_KEY', 'B_KEY', 'C_KEY']);
  const root = makeProject();
  assert.deepEqual(secretNames(join(root, 'backend/src')), ['MAIL_KEY']);
});

test('options: výchozí hodnoty bez jmen projektu, hodnoty z configu je přebijí, schéma odmítne neznámé klíče', () => {
  const d = resolveOptions({});
  assert.deepEqual([d.region, d.accountPrefix, d.batchSize, d.discoveryTimeout], ['us-central1', 'fn-', 10, 300]);
  assert.equal(functionUrl({ ...d, projectId: 'p-one1' }, 'f'), 'https://us-central1-p-one1.cloudfunctions.net/f');
  assert.equal(resolveOptions({ config: CONFIG }).region, 'europe-west3');
  const bad = { ...CONFIG, adapterOptions: { 'deploy-firebase': { projectId: 'acme-demo', surprise: 1 } } };
  assert.throws(() => parseProjectConfig(bad), /unknown field/);
  const badFile = { ...CONFIG, files: { ...CONFIG.files, runtimeSa: '/etc/passwd' } };
  assert.throws(() => parseProjectConfig(badFile), /does not match/);
});

test('bez firebase a gcloud v PATH adapter funguje a nevolá síť (spuštění s prázdným PATH a trapem na binárky)', () => {
  const root = makeProject();
  const bin = mkdtempSync(join(tmpdir(), 'teamwain-bin-'));
  const marker = join(bin, 'called');
  for (const name of ['firebase', 'gcloud']) {
    writeFileSync(join(bin, name), `#!/bin/sh\necho ${name} >> ${marker}\nexit 99\n`);
    chmodSync(join(bin, name), 0o755);
  }
  const script = `
    import adapter from ${JSON.stringify(new URL('../index.mjs', import.meta.url).href)};
    import net from 'node:net'; import http from 'node:http'; import https from 'node:https';
    for (const m of [net.Socket.prototype, ]) m.connect = () => { throw new Error('network is forbidden'); };
    http.request = https.request = () => { throw new Error('network is forbidden'); };
    const config = ${JSON.stringify(CONFIG)};
    const ctx = { root: ${JSON.stringify(root)}, config };
    const units = await adapter.inventory(ctx);
    await adapter.planWindow({ changedFiles: ['backend/src/util.ts'], units, ctx });
    // Review of PR #41: a plan that really builds a step (fnFrozen would stop everything before the step builder runs).
    const live = units.filter((u) => u.name !== 'fnFrozen');
    const plan = { rows: live.map((u) => ({ name: u.name, status: 'changed', class: u.class, codebase: u.codebase })), toDeploy: live.map((u) => u.name), errors: [] };
    const steps = await adapter.buildSteps({ plan, ctx });
    if (!steps.length) throw new Error('no step was built: ' + steps.errors.join('; '));
    await adapter.httpChecks({ units, ctx }); await adapter.dependenciesOf('fnPublic', ctx); await adapter.secretsUsed(ctx);
    console.log('ok');`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], { env: { PATH: bin }, encoding: 'utf8', cwd: root });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /ok/);
  assert.throws(() => readFileSync(marker), /ENOENT/, 'firebase/gcloud were never executed');
});

test('adaptér ani jeho lib nevolá síť ani neprocesy (zdroj neobsahuje child_process, fetch ani http)', () => {
  // Every lib file (glob, not a hand list); bin/smoke.mjs is the one place that injects the global fetch into lib/smoke.mjs.
  const files = ['index.mjs', ...readdirSync(new URL('../lib/', import.meta.url)).filter((f) => f.endsWith('.mjs')).map((f) => `lib/${f}`)];
  const net = /child_process|\bfetch\b|\b(from|import|require\()\s*['"](node:)?(https?|net|tls|dns|dgram|http2)['"]|\bspawn\(|(?<![.\w])exec(File)?(Sync)?\(|import\(|globalThis|createRequire|\bFunction\(|\beval\(|worker_threads|WebSocket|undici/;
  // Verifier of PR #41: drop only whole `//` lines and `*` doc lines without `*/` (code after a closing comment is still scanned).
  const code = (src) => src.replace(/^\s*\/\/.*$/gm, '').replace(/^\s*(?!.*\*\/)\*.*$/gm, '');
  for (const f of files) assert.doesNotMatch(code(readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')), net, f);
  // T2e3a: git/ (the `git` binary, read-only) and host/ (the project's build via `node`, module lookup) are the only folders that start
  // a process; they are excluded from the scan above on purpose and have their own scan in baseline-cli.test.mjs. lib/ and index.mjs stay clean.
  assert.deepEqual(readdirSync(new URL('../git/', import.meta.url)).sort(), ['baseline-git.mjs', 'record-git.mjs']);
  assert.deepEqual(readdirSync(new URL('../host/', import.meta.url)).sort(), ['endpoints-loader.mjs', 'require-from.mjs', 'run-cmd.mjs']);
  const bin = code(readFileSync(new URL('../bin/smoke.mjs', import.meta.url), 'utf8'));
  assert.deepEqual(bin.match(/\bfetch\b/g), ['fetch'], 'bin/smoke.mjs only injects fetch once');
  assert.doesNotMatch(bin, /child_process|['"](node:)?(https?|net|tls|dns)['"]|\bspawn\(/);
});

test('codebaseRoots: koncové /* rozbalí podsložky (jeden codebase na modul)', async () => {
  const root = makeProject({
    'mods/a/src/index.ts': "export { fnA } from './fnA';\n", 'mods/a/src/fnA.ts': 'export const fnA = 1;\n',
    'mods/b/src/index.ts': "export { fnB } from './fnB';\n", 'mods/b/src/fnB.ts': 'export const fnB = 1;\n',
  });
  const config = { ...CONFIG, adapterOptions: { 'deploy-firebase': { ...CONFIG.adapterOptions['deploy-firebase'], codebaseRoots: ['mods/*'] } } };
  const ctx = ctxOf(root, config);
  assert.deepEqual(await adapter.dependenciesOf('fnB', ctx), ['mods/b/src/fnB.ts']);
  assert.deepEqual(await adapter.dependenciesOf('fnPublic', ctx), []);
});

test('inventory: funkce bez záznamu v runtime-sa je chyba, ne tiché nasazení pod výchozím účtem (upstream window-plan; review PR #33)', async () => {
  const { readFileSync, writeFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  const ctx = ctxOf(makeProject());
  const p = join(ctx.root, 'deploy/service-accounts.json');
  const sa = JSON.parse(readFileSync(p, 'utf8'));
  const first = Object.keys(sa.functions)[0];
  delete sa.functions[first];
  writeFileSync(p, JSON.stringify(sa));
  await assert.rejects(adapter.inventory(ctx), /no runtime account for/);
});
