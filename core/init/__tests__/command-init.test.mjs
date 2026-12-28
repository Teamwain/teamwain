// T5d: `init --adapter-deploy command`: the placeholders of the config (schema-valid), the caller workflow rendered only for it, the workflows of the other deploy adapter not rendered.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { parseProjectConfig } from '#core/config/index.mjs';
import { runInit } from '../init.mjs';
import { read, tmp, tree } from './helpers.mjs';

const base = (dir, extra = {}) => runInit({ dir, repo: 'acme/demo', teamwainDir: '/srv/pin', ref: 'v1.2.3', ...extra });

describe('init --adapter-deploy command', () => {
  test('config placeholders are schema-valid; deploy-command.yml is rendered with no placeholder left; no workflow of the other adapter', () => {
    const dir = tmp();
    const r = base(dir, { deploy: 'command' });
    assert.equal(r.code, 0, r.lines.join('\n'));
    const cfg = JSON.parse(read(dir, 'teamwain.config.json'));
    assert.equal(cfg.adapters.deploy, 'command');
    const o = cfg.adapterOptions['deploy-command'];
    assert.match(o.deployCommand[0], /^SET-/);
    assert.equal(o.environment, 'deploy-command');
    parseProjectConfig(cfg);
    const wf = read(dir, '.github/workflows/deploy-command.yml');
    assert.doesNotMatch(wf, /__[A-Z_]+__/);
    assert.match(wf, /teamwain-lib-deploy-command\.yml@v1\.2\.3/);
    assert.match(wf, /approval-environment: 'deploy-command'/);
    assert.match(wf, /token-secret: 'DEPLOY_TOKEN'/);
    const files = tree(dir);
    assert.ok(!files.some((f) => /deploy-functions|deploy-hosting|fingerprints/.test(f)), files.join('\n'));
    assert.match(r.lines.join('\n'), /attention: .*`command` deploy adapter/);
  });
  test('the other adapters do not get the workflow; a wrong value is refused with exit 2', () => {
    for (const deploy of ['none', 'firebase']) { const dir = tmp(); base(dir, { deploy }); assert.ok(!tree(dir).includes('.github/workflows/deploy-command.yml'), deploy); }
    const r = base(tmp(), { deploy: 'vercel' });
    assert.equal(r.code, 2);
    assert.match(r.lines.join('\n'), /--adapter-deploy must be/);
  });
});
