// T5e: `init --build`, `teamwain doctor` and `teamwain build` with the codemagic adapter. No network: the adapter gets a fake fetch through `deps.adapters`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseProjectConfig } from '#core/config/index.mjs';
import { runDoctor } from '#core/doctor/run.mjs';
import { runInit, starterConfig } from '#core/init/init.mjs';
import { pathToFileURL } from 'node:url';
import { createBuildCodemagic } from '../index.mjs';

const REPO_ROOT = join(import.meta.dirname, '..', '..', '..');
const { run } = await import(pathToFileURL(join(REPO_ROOT, 'bin', 'teamwain.mjs')).href); // the CLI entry (bin is not an import alias)
const tmp = () => realpathSync(mkdtempSync(join(tmpdir(), 'teamwain-build-int-')));
const TOKEN = `cm${'z'.repeat(30)}`;
const readCfg = async (dir) => JSON.parse((await import('node:fs')).readFileSync(join(dir, 'teamwain.config.json'), 'utf8'));

test('init --build codemagic: placeholders (schema-valid), an attention line; without --build nothing changes', async () => {
  const dir = tmp();
  const r = runInit({ dir, repo: 'acme/demo', build: 'codemagic', teamwainDir: REPO_ROOT });
  assert.equal(r.code, 0, r.lines.join('\n'));
  const cfg = await readCfg(dir);
  assert.equal(cfg.adapters.build, 'codemagic');
  assert.deepEqual(Object.keys(cfg.adapterOptions['build-codemagic']).sort(), ['appId', 'tokenEnv', 'workflowId']);
  assert.match(cfg.adapterOptions['build-codemagic'].appId, /^SET-/);
  parseProjectConfig(cfg);
  assert.ok(r.lines.some((l) => /`codemagic` build adapter/.test(l)));
  const plain = starterConfig({ repo: 'acme/demo', deploy: 'none' });
  assert.equal(plain.adapters.build, undefined);
  assert.equal(plain.adapterOptions?.['build-codemagic'], undefined);
});

test('init --build: unknown / none / unsafe names → exit 2, nothing written', () => {
  for (const build of ['jenkins', 'none', '../x', '']) {
    const dir = tmp();
    assert.equal(runInit({ dir, repo: 'acme/demo', build, teamwainDir: REPO_ROOT }).code, 2, build);
  }
  const via = run(['init', '--repo', 'acme/demo', '--dir', tmp(), '--build', 'jenkins']);
  return via.then((r) => assert.equal(r.code, 2));
});

test('doctor: the placeholders written by init are errors; a filled config + a set token is clean; a missing token is a warning', async () => {
  const dir = tmp();
  assert.equal(runInit({ dir, repo: 'acme/demo', build: 'codemagic', teamwainDir: REPO_ROOT }).code, 0);
  const first = JSON.parse((await runDoctor({ dir, env: {}, json: true })).lines[0]).findings.filter((f) => f.id.startsWith('build'));
  assert.deepEqual(first.map((f) => f.id).sort(), ['build-app-id', 'build-token-missing', 'build-workflow-id']);
  const fs = await import('node:fs');
  const cfg = await readCfg(dir);
  cfg.adapterOptions['build-codemagic'] = { tokenEnv: 'CODEMAGIC_API_TOKEN', appId: 'app123', workflowId: 'ios-release' };
  fs.writeFileSync(join(dir, 'teamwain.config.json'), JSON.stringify(cfg, null, 2));
  const ok = JSON.parse((await runDoctor({ dir, env: { CODEMAGIC_API_TOKEN: TOKEN }, json: true })).lines[0]);
  assert.deepEqual(ok.findings.filter((f) => f.id.startsWith('build')), []);
  const warn = JSON.parse((await runDoctor({ dir, env: {}, json: true })).lines[0]).findings.filter((f) => f.id.startsWith('build'));
  assert.deepEqual(warn.map((f) => `${f.level}:${f.id}`), ['warn:build-token-missing']);
  assert.ok(!JSON.stringify(warn).includes(TOKEN));
});

test('teamwain build start|status: fake fetch, exit codes, no token in the output', async () => {
  const dir = tmp();
  assert.equal(runInit({ dir, repo: 'acme/demo', build: 'codemagic', teamwainDir: REPO_ROOT }).code, 0);
  const fs = await import('node:fs');
  const cfg = await readCfg(dir);
  cfg.adapterOptions['build-codemagic'] = { tokenEnv: 'CODEMAGIC_API_TOKEN', appId: 'app123', workflowId: 'ios-release' };
  fs.writeFileSync(join(dir, 'teamwain.config.json'), JSON.stringify(cfg, null, 2));
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push(`${init.method} ${url}`); return { ok: true, status: 200, text: async () => JSON.stringify(init.method === 'POST' ? { buildId: 'b42' } : { build: { status: 'building' } }) }; };
  const env = { CODEMAGIC_API_TOKEN: TOKEN };
  const deps = { env, adapters: { build: createBuildCodemagic({ fetchImpl }) } };
  const s = await run(['build', 'start', '--dir', dir, '--ref', 'main', '--label', 'manual'], deps);
  assert.equal(s.code, 0, s.lines.join('\n'));
  assert.match(s.lines[0], /id b42/);
  const t = await run(['build', 'status', '--dir', dir, '--id', 'b42'], deps);
  assert.equal(t.code, 0);
  assert.match(t.lines[0], /building/);
  assert.deepEqual(calls, ['POST https://codemagic.io/api/v3/apps/app123/builds', 'GET https://codemagic.io/api/v3/builds/b42']);
  assert.ok(![...s.lines, ...t.lines].join('\n').includes(TOKEN));
  assert.equal((await run(['build', 'start', '--dir', dir], deps)).code, 2);
  assert.equal((await run(['build', 'start', '--dir', dir, '--ref', 'main', '--bogus'], deps)).code, 2);
  assert.equal((await run(['build'], deps)).code, 2);
  const none = await run(['build', 'start', '--dir', dir, '--ref', 'main'], { env: {} , adapters: { build: createBuildCodemagic({ fetchImpl }) } });
  assert.equal(none.code, 1);
  assert.match(none.lines.join('\n'), /CODEMAGIC_API_TOKEN/);
  assert.equal(calls.length, 2);
});

test('teamwain build with no adapters.build (the default) starts nothing: exit 1, outcome vypnuto', async () => {
  const dir = tmp();
  assert.equal(runInit({ dir, repo: 'acme/demo', teamwainDir: REPO_ROOT }).code, 0);
  const r = await run(['build', 'start', '--dir', dir, '--ref', 'main'], { env: {} });
  assert.equal(r.code, 1);
  assert.match(r.lines[0], /vypnuto/);
});
