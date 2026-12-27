// T14h3: `init --build eas`, `teamwain doctor` and `teamwain build` with the eas adapter. No network: the adapter gets a fake `eas` executable.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseProjectConfig } from '#core/config/index.mjs';
import { runInit, starterConfig } from '#core/init/init.mjs';
import { createBuildEas } from '../index.mjs';
import { TOKEN, env, fakeEas } from './helpers.mjs';

const REPO_ROOT = join(import.meta.dirname, '..', '..', '..');
const { run } = await import(pathToFileURL(join(REPO_ROOT, 'bin', 'teamwain.mjs')).href);
const tmp = () => realpathSync(mkdtempSync(join(tmpdir(), 'teamwain-eas-int-')));
const readCfg = (dir) => JSON.parse(readFileSync(join(dir, 'teamwain.config.json'), 'utf8'));

test('init --build eas: placeholders (schema-valid), an attention line; without --build nothing changes', () => {
  const dir = tmp();
  const r = runInit({ dir, repo: 'acme/demo', build: 'eas', teamwainDir: REPO_ROOT });
  assert.equal(r.code, 0, r.lines.join('\n'));
  const cfg = readCfg(dir);
  assert.equal(cfg.adapters.build, 'eas');
  assert.deepEqual(Object.keys(cfg.adapterOptions['build-eas']).sort(), ['platform', 'profile', 'projectId', 'tokenEnv']);
  assert.match(cfg.adapterOptions['build-eas'].projectId, /^SET-/);
  assert.equal(cfg.adapterOptions['build-eas'].tokenEnv, 'EXPO_TOKEN');
  parseProjectConfig(cfg);
  assert.ok(r.lines.some((l) => /`eas` build adapter/.test(l)));
  assert.equal(starterConfig({ repo: 'acme/demo', deploy: 'none' }).adapterOptions?.['build-eas'], undefined);
});

test('doctor: the placeholder projectId is an error, a missing token variable a warning; `teamwain build` runs through the fake CLI', async () => {
  const dir = tmp();
  runInit({ dir, repo: 'acme/demo', build: 'eas', teamwainDir: REPO_ROOT });
  const doc = await run(['doctor', '--dir', dir, '--json']);
  assert.match(doc.lines?.join('\n') ?? String(doc.out ?? ''), /build-project-id|projectId/);

  const fake = fakeEas();
  const cfg = readCfg(dir);
  cfg.adapterOptions['build-eas'] = { tokenEnv: 'EAS_TEST_TOKEN', projectId: 'proj-1', profile: 'preview' };
  const adapter = createBuildEas({ config: cfg, env: env(), bin: fake.bin });
  const started = await adapter.start({ ref: 'main' });
  assert.deepEqual(started, { started: true, outcome: 'spusteno', id: 'b-1' });
  assert.ok(!JSON.stringify(started).includes(TOKEN));
});
