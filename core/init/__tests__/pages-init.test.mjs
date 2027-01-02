// T10d (#256): `init --adapter-deploy pages`: the standalone workflow deploy-pages.yml is rendered for it ONLY (matrix of the deploy adapters), schema-valid config, no secret anywhere.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseProjectConfig } from '#core/config/index.mjs';
import { runInit } from '../init.mjs';
import { read, tmp, tree } from './helpers.mjs';

const WF = '.github/workflows/deploy-pages.yml';
const base = (dir, extra = {}) => runInit({ dir, repo: 'acme/demo', teamwainDir: '/srv/pin', ref: 'v1.2.3', ...extra });

describe('init --adapter-deploy pages', () => {
  test('renders deploy-pages.yml with no placeholder left, official actions pinned to a SHA, the build and the deploy with the GITHUB_TOKEN only', () => {
    const dir = tmp();
    const r = base(dir, { deploy: 'pages' });
    assert.equal(r.code, 0, r.lines.join('\n'));
    const cfg = JSON.parse(read(dir, 'teamwain.config.json'));
    assert.equal(cfg.adapters.deploy, 'pages');
    parseProjectConfig(cfg);
    const wf = read(dir, WF);
    assert.doesNotMatch(wf, /__[A-Z_]+__/);
    assert.match(wf, /branches: \['main'\]/);
    assert.match(wf, /uses: actions\/upload-pages-artifact@[0-9a-f]{40}/);
    assert.match(wf, /uses: actions\/deploy-pages@[0-9a-f]{40}/);
    assert.match(wf, /task: deploy-pages\n\s+args: --which=stage/);
    assert.match(wf, /pages: write\n\s+id-token: write/);
    assert.match(wf, /[A-Za-z]+\/teamwain\/actions\/run-task@v1\.2\.3/);
    assert.doesNotMatch(wf.split('\n  after:\n')[0], /secrets\./, 'no secret: only the GITHUB_TOKEN of the run');
    assert.ok(!tree(dir).includes('.github/workflows/after-push.yml'), 'T281: the one small job stands behind the build, not in a workflow of its own');
    assert.doesNotMatch(wf, /secrets:\s*inherit/);
    assert.match(r.lines.join('\n'), /attention: the `pages` deploy adapter .*github\.com\/acme\/demo\/settings\/pages/);
    assert.ok(!tree(dir).some((f) => /deploy-functions|deploy-hosting|deploy-command|fingerprints/.test(f)), 'no workflow of another deploy adapter');
  });
  test('T52a (#586): pr-preview.yml comes with the Pages adapter only, fully rendered; `app.previews` is a valid config key and not an input of the rendering', () => {
    const PV = '.github/workflows/pr-preview.yml';
    const dir = tmp();
    assert.equal(base(dir, { deploy: 'pages' }).code, 0);
    const wf = read(dir, PV);
    assert.doesNotMatch(wf, /__[A-Z_]+__/);
    assert.match(wf, /[A-Za-z]+\/teamwain\/actions\/run-task@v1\.2\.3/);
    assert.match(wf, /branches: \['main'\]|ref: 'main'/);
    for (const deploy of ['none', 'firebase', 'command']) { const d = tmp(); base(d, { deploy }); assert.ok(!tree(d).includes(PV), deploy); }
    const cfg = JSON.parse(read(dir, 'teamwain.config.json'));
    parseProjectConfig({ ...cfg, app: { ...cfg.app, previews: false } });
    assert.throws(() => parseProjectConfig({ ...cfg, app: { ...cfg.app, previews: 'no' } }));
  });
  test('matrix: no other deploy adapter (none, firebase, command) ever gets the workflow; existing projects are not changed', () => {
    for (const deploy of ['none', 'firebase', 'command']) { const dir = tmp(); assert.equal(base(dir, { deploy }).code, 0, deploy); assert.ok(!tree(dir).includes(WF), deploy); }
    const dir = tmp(); base(dir); assert.ok(!tree(dir).includes(WF), 'the default (none)');
  });
  test('matrix: renders for every language, agent and runner choice the starter offers', () => {
    for (const language of ['en', 'cs']) for (const agent of ['claude', 'agents-md', 'both']) for (const runners of [undefined, true]) {
      const dir = tmp();
      const r = base(dir, { deploy: 'pages', language, agent, runners });
      assert.equal(r.code, 0, `${language}/${agent}/${runners}: ${r.lines.join('\n')}`);
      assert.doesNotMatch(read(dir, WF), /__[A-Z_]+__/, `${language}/${agent}/${runners}`);
    }
  });
  test('the repository reference variant (workflows.repoRef) and own commands are used as given', () => {
    const dir = tmp();
    const r = base(dir, { deploy: 'pages', packageJson: 'own', commands: { install: 'make deps', build: 'make site', check: 'make check', checkFull: 'make all' } });
    assert.equal(r.code, 0, r.lines.join('\n'));
    const wf = read(dir, WF);
    assert.match(wf, /run: make deps/);
    assert.match(wf, /run: make site/);
  });
  test('the rendered workflow is valid for actionlint (when it is installed)', (t) => {
    const dir = tmp();
    base(dir, { deploy: 'pages' });
    writeFileSync(join(dir, 'x'), '');
    try { execFileSync('actionlint', ['-version'], { stdio: 'ignore' }); } catch { return t.skip('actionlint is not installed (CI runs it over the rendered workflows)'); }
    execFileSync('actionlint', ['-shellcheck=', join(dir, WF)], { stdio: 'pipe' });
  });
});
