// T10d: options, the staging of the site (empty build = skipped, the dashboard slot `teamwain/` is copied) and the contract of the adapter.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assertDeployAdapter, probeDeployAdapter } from '#core/adapters/contract.mjs';
import { loadAdapters } from '#core/adapters/load.mjs';
import adapter from '../index.mjs';
import { DEFAULT_DIR, DEFAULT_UI_DIR, UI_TARGET, pathProblem, resolveOptions } from '../lib/options.mjs';
import { stagePages } from '../lib/stage.mjs';

const root = () => mkdtempSync(join(tmpdir(), 'pages-'));
const put = (r, rel, text = 'x') => { mkdirSync(join(r, rel, '..'), { recursive: true }); writeFileSync(join(r, rel), text); };

describe('options', () => {
  test('defaults and a valid override', () => {
    assert.deepEqual(resolveOptions({ config: {} }), { dir: DEFAULT_DIR, uiDir: DEFAULT_UI_DIR });
    assert.deepEqual(resolveOptions({ config: { adapterOptions: { 'deploy-pages': { dir: 'site/out', uiDir: 'ui' } } } }), { dir: 'site/out', uiDir: 'ui' });
  });
  test('a path that could publish the repository itself, leave the project or hold a secret is refused', () => {
    for (const bad of ['.', '..', '../x', '/etc', 'a/../b', '.git', '.github/workflows', 'node_modules/x', '.env', 'a b', 'a;b', '', 'a//b', './dist']) assert.notEqual(pathProblem(bad, 'dir'), null, JSON.stringify(bad));
    for (const ok of ['dist', 'build', 'public/site', '.teamwain/ui']) assert.equal(pathProblem(ok, 'dir'), null, ok);
    assert.throws(() => resolveOptions({ config: { adapterOptions: { 'deploy-pages': { dir: 'x', uiDir: 'x' } } } }), /different folders/);
    assert.throws(() => resolveOptions({ config: { adapterOptions: { 'deploy-pages': { dir: '..' } } } }), /adapterOptions\.deploy-pages\.dir/);
  });
});

describe('stagePages', () => {
  test('a build without a folder or with no file means no web: skipped, never an error', () => {
    const r = root();
    assert.deepEqual(stagePages({ root: r, dir: 'dist', uiDir: '.teamwain/ui' }), { deploy: false, reason: 'missing', ui: 'none', dir: 'dist' });
    mkdirSync(join(r, 'dist/sub'), { recursive: true });
    assert.equal(stagePages({ root: r, dir: 'dist', uiDir: '.teamwain/ui' }).reason, 'empty');
    assert.equal(existsSync(join(r, 'dist', UI_TARGET)), false, 'nothing is added to an empty build');
  });
  test('T10j: a project WITHOUT a web still publishes the dashboard (missing or empty build folder + a dashboard folder)', () => {
    const r = root();
    put(r, '.teamwain/ui/index.html', 'pulpit');
    assert.deepEqual(stagePages({ root: r, dir: 'dist', uiDir: '.teamwain/ui' }), { deploy: true, reason: null, ui: 'copied', dir: 'dist', webless: true });
    assert.equal(readFileSync(join(r, 'dist/teamwain/index.html'), 'utf8'), 'pulpit');
    const e = root();
    mkdirSync(join(e, 'dist/sub'), { recursive: true });
    put(e, '.teamwain/ui/index.html', 'pulpit');
    assert.deepEqual(stagePages({ root: e, dir: 'dist', uiDir: '.teamwain/ui' }), { deploy: true, reason: null, ui: 'copied', dir: 'dist', webless: true });
    // a project WITH a web is unchanged (no `webless` flag)
    const w = root();
    put(w, 'dist/index.html');
    put(w, '.teamwain/ui/index.html', 'pulpit');
    assert.equal('webless' in stagePages({ root: w, dir: 'dist', uiDir: '.teamwain/ui' }), false);
  });
  test('T10j: no web and no dashboard folder is still skipped; a dashboard folder that is a link or outside the project is not published', () => {
    const r = root();
    assert.equal(stagePages({ root: r, dir: 'dist', uiDir: '.teamwain/ui' }).deploy, false);
    const outside = root();
    put(outside, 'index.html', 'secret');
    const l = root();
    mkdirSync(join(l, '.teamwain'), { recursive: true });
    symlinkSync(outside, join(l, '.teamwain/ui'));
    const s = stagePages({ root: l, dir: 'dist', uiDir: '.teamwain/ui' });
    assert.deepEqual([s.deploy, s.reason], [false, 'missing']);
    assert.equal(existsSync(join(l, 'dist')), false, 'nothing is created for a refused slot');
  });
  test('the dashboard slot: `.teamwain/ui` is copied into the site as `teamwain/`', () => {
    const r = root();
    put(r, 'dist/index.html', '<h1>app</h1>');
    put(r, '.teamwain/ui/index.html', 'pulpit');
    put(r, '.teamwain/ui/assets/a.js', 'js');
    const s = stagePages({ root: r, dir: 'dist', uiDir: '.teamwain/ui' });
    assert.deepEqual(s, { deploy: true, reason: null, ui: 'copied', dir: 'dist' });
    assert.equal(readFileSync(join(r, 'dist/teamwain/index.html'), 'utf8'), 'pulpit');
    assert.equal(readFileSync(join(r, 'dist/teamwain/assets/a.js'), 'utf8'), 'js');
    assert.equal(readFileSync(join(r, 'dist/index.html'), 'utf8'), '<h1>app</h1>');
  });
  test('no dashboard folder = published without the slot; an own `teamwain/` of the build is never overwritten', () => {
    const r = root();
    put(r, 'dist/index.html');
    assert.equal(stagePages({ root: r, dir: 'dist', uiDir: '.teamwain/ui' }).ui, 'none');
    put(r, '.teamwain/ui/index.html', 'pulpit');
    put(r, 'dist/teamwain/own.html', 'mine');
    assert.equal(stagePages({ root: r, dir: 'dist', uiDir: '.teamwain/ui' }).ui, 'exists');
    assert.equal(existsSync(join(r, 'dist/teamwain/index.html')), false);
    assert.equal(readFileSync(join(r, 'dist/teamwain/own.html'), 'utf8'), 'mine');
  });
  test('symbolic links are not copied and a folder that is a link out of the project is not published', () => {
    const r = root();
    const outside = root();
    put(outside, 'secret.txt', 'S');
    put(r, 'dist/index.html');
    put(r, '.teamwain/ui/index.html', 'pulpit');
    symlinkSync(join(outside, 'secret.txt'), join(r, '.teamwain/ui/link.txt'));
    assert.equal(stagePages({ root: r, dir: 'dist', uiDir: '.teamwain/ui' }).ui, 'copied');
    assert.equal(existsSync(join(r, 'dist/teamwain/link.txt')), false);
    const r2 = root();
    symlinkSync(outside, join(r2, 'dist'));
    assert.deepEqual(stagePages({ root: r2, dir: 'dist', uiDir: 'ui' }).reason, 'missing', 'a link as the site folder is not a folder');
  });
});

describe('adapter contract', () => {
  test('satisfies the deploy contract, has no unit, no step and no secret (the workflow publishes, not the window)', async () => {
    await probeDeployAdapter(assertDeployAdapter(adapter, 'pages'));
    assert.deepEqual(await adapter.inventory({}), []);
    assert.deepEqual(await adapter.secretsUsed(), []);
    assert.equal((await adapter.windowPlan()).go, false);
  });
  test('the loader finds it by the name `pages`', async () => {
    const { deploy } = await loadAdapters({ adapters: { deploy: 'pages', approve: 'none', notify: 'console' } });
    assert.equal(deploy.name, 'pages');
  });
});
