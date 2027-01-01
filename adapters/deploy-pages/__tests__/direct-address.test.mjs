// T235 (#1512): a screen inside the app opens by its own address on GitHub Pages: `404.html` = `index.html` with a guard for missing previews, only for an app with one page. Relative addresses of its files: direct-address-base.test.mjs.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { addDirectAddress, directAddressLine, guard, relativeAddress } from '../lib/direct-address.mjs';
import { bundlePreviews } from '../lib/preview-bundle.mjs';
import { main } from '../lib/run.mjs';

const APP = '<!doctype html><html><head><link rel="stylesheet" href="/demo/assets/a.css"><script type="module" src="/demo/assets/a.js"></script></head><body><div id="app"></div></body></html>';
/** What `404.html` of APP must be: the guard is the first thing in the head, the rest is the same. */
const GUARDED = APP.replace('<head>', () => `<head>${guard('acme/demo')}`);
const write = (dir, files) => { for (const [rel, text] of Object.entries(files)) { mkdirSync(dirname(join(dir, rel)), { recursive: true }); writeFileSync(join(dir, rel), text); } return dir; };
const site = (files) => write(mkdtempSync(join(tmpdir(), 'direct-')), files);
const read = (dir, rel) => readFileSync(join(dir, rel), 'utf8');
const list = (dir) => readdirSync(dir, { recursive: true }).map(String).sort();

/** The real step of the workflow over a project with these files. */
async function stage(files) {
  const root = site({ 'teamwain.config.json': JSON.stringify({ schemaVersion: 1, project: { repo: 'acme/demo', language: 'en', defaultBranch: 'main' }, adapters: { deploy: 'pages' } }), ...files });
  const log = []; const err = [];
  const code = await main(['--which=stage', `--config=${join(root, 'teamwain.config.json')}`], { env: {}, fetchPage: async () => ({ status: 404 }), log: (m) => log.push(m), err: (m) => err.push(m) });
  assert.deepEqual([code, err], [0, []]);
  return { dist: join(root, 'dist'), log: log.join('\n') };
}

describe('what is published', () => {
  test('1: an app with one page gets `404.html` with the same content and the guard; `index.html` stays', async () => {
    const { dist, log } = await stage({ 'dist/index.html': APP, 'dist/assets/a.js': 'x' });
    assert.equal(read(dist, '404.html'), GUARDED);
    assert.equal(read(dist, 'index.html'), APP);
    assert.match(log, /opens by its own address too/);
    assert.doesNotMatch(log, /::notice::/);
  });
  test('an own `404.html` stays as it is, also when it is a link', async () => {
    const { dist } = await stage({ 'dist/index.html': APP, 'dist/404.html': 'mine' });
    assert.equal(read(dist, '404.html'), 'mine');
    const linked = site({ 'index.html': APP });
    symlinkSync('/nonexistent/teamwain', join(linked, '404.html'));
    assert.deepEqual(addDirectAddress(linked, 'acme/demo'), { status: 'own' });
  });
  test('2: a web with more pages keeps a real 404 (a page in the root or in a folder) and the summary of the run says why in one line', async () => {
    for (const other of ['about.html', 'OLD.HTM', 'about/index.html', 'google1a2b.html']) {
      const { dist, log } = await stage({ 'dist/index.html': APP, [`dist/${other}`]: 'x' });
      assert.equal(existsSync(join(dist, '404.html')), false, other);
      assert.equal(log.split('\n').filter((l) => l.startsWith('::notice::') && l.includes(`another page (\`${other}\`)`)).length, 1, other);
    }
  });
  test('4: only the app gets it: the dashboard and the previews keep every file, and they are not "more pages"', async () => {
    const { dist } = await stage({ 'dist/index.html': APP, '.teamwain/ui/index.html': 'desk', '.teamwain/ui/change.html': 'change' });
    assert.equal(read(dist, '404.html'), GUARDED);
    const branch = site({ 'pr-7/index.html': 'preview' });
    assert.deepEqual(bundlePreviews({ site: dist, src: branch }).bundled, ['pr-7']);
    assert.deepEqual(list(dist), ['404.html', 'index.html', 'preview', 'preview/pr-7', 'preview/pr-7/index.html', 'teamwain', 'teamwain/change.html', 'teamwain/index.html']);
    assert.deepEqual([read(dist, 'teamwain/index.html'), read(dist, 'teamwain/change.html'), read(dist, 'preview/pr-7/index.html')], ['desk', 'change', 'preview']);
  });
  test('4: a project with the dashboard only has no app to open', async () => {
    const { dist } = await stage({ '.teamwain/ui/index.html': 'desk' });
    assert.deepEqual(list(dist), ['teamwain', 'teamwain/index.html']);
  });
  test('the guard stands before everything the page has, and no other byte changes', () => {
    const g = guard('acme/demo');
    for (const [before, after] of [
      ['\uFEFF<!-- <head> -->\n<!DOCTYPE html>\n<html lang="cs" data-a="x>y">\n<!-- a --><head data-b>', '<meta charset="utf-8"><title>\u017Elu\u0165</title>'], ['<!doctype html>', '<script src="/a.js"></script>'],
      ['<html>', '<body>x'], ['', '<header>x</header><head>'], ['', ''],
    ]) {
      const dir = site({ 'index.html': before + after });
      assert.deepEqual(addDirectAddress(dir, 'acme/demo'), { status: 'added' });
      assert.equal(read(dir, '404.html'), before + g + after);
    }
  });
  test('a page that is a link is never copied', () => {
    const outside = site({ 'secret.html': 'S' });
    const dir = site({ 'a.js': 'x' });
    symlinkSync(join(outside, 'secret.html'), join(dir, 'index.html'));
    assert.deepEqual(addDirectAddress(dir, 'acme/demo'), { status: 'no-app' });
    assert.equal(existsSync(join(dir, '404.html')), false);
  });
});

describe('relativeAddress reads the page, it does not guess', () => {
  test('an address that changes its meaning in a deeper address', () => {
    for (const [html, address] of [
      ['<script src="./assets/a.js"></script>', './assets/a.js'], ['<script src=assets/a.js></script>', 'assets/a.js'], ["<link href='../a.css'>", '../a.css'], ['<img src="/a.png" srcset="/a.png 1x, b.png 2x">', 'b.png'],
      ['<style>body{background:url(bg.png)}</style>', 'bg.png'], ['<style>@import "x.css";</style>', 'x.css'], ['<p style="background:url(&quot;bg.png&quot;)">', 'bg.png'],
      ['<script type="module">import "./a.js"</script>', './a.js'], ['<script type="importmap">{"imports":{"a":"./a.js"}}</script>', './a.js'], ['<base href="./"><script src="/a.js"></script>', './'],
    ]) assert.equal(relativeAddress(html), address, html);
  });
  test('an address that is the same from everywhere, a comment, a text and a fixed base', () => {
    for (const html of [APP, '<script src="https://x.example/a.js"></script><link href="//x.example/a.css">', '<img src="data:image/png;base64,AA=="><a href="#top">x</a>', '<!-- <script src="./a.js"></script> -->',
      '<title><img src="a.png"></title>', '<style>a{background:url(/bg.png)}</style>', '<script>const a = "<img src=x.png>";</script>', '<base href="/demo/"><script src="./a.js"></script>', '',
      '<a href="help">x</a><area href="b"><form action="send"><button formaction="c">', '<link rel="canonical" href="./">']) assert.equal(relativeAddress(html), null, html);
  });
  test('the line for the run is one line whatever the build wrote', () => {
    const line = directAddressLine({ status: 'own-base', address: 'a\n::error::x`y' });
    assert.equal(line.split('\n').length, 1);
    assert.equal(directAddressLine({ status: 'more-pages', page: 'a\n::error::x.html' }).split('\n').length, 1);
    assert.deepEqual(['no-app', 'own'].map((status) => directAddressLine({ status })), [null, null]);
  });
});

const chrome = ['/usr/bin/google-chrome', '/usr/bin/chromium'].find((f) => existsSync(f));
describe('a real Chrome over a site that answers like GitHub Pages', { skip: chrome ? false : 'no Chrome on this machine' }, () => {
  // The app says it runs in two ways: it draws, and it asks the server for `/ran`.
  const RUN = 'fetch("/ran");document.body.append(Object.assign(document.createElement("main"),{id:"app-"+"runs"}));';
  const page = (base, head = '') => `<!doctype html><html><head>${head}<script type="module" src="${base}a.js"></script></head><body><script src="${base}b.js"></script></body></html>`;

  /** Opens an address of the published site; `change` = a mutation of the made `404.html`. */
  async function open(address, { base = '/demo/', repo = 'acme/demo', head = '', change = (html) => html } = {}) {
    const dir = site({ 'index.html': page(base, head), 'a.js': RUN, 'b.js': RUN, 'preview/pr-7/a.txt': 'x' });
    assert.deepEqual(addDirectAddress(dir, repo), { status: 'added' });
    let ran = false;
    const server = createServer((req, res) => {
      if (req.url === '/ran') { ran = true; res.end(); return; }
      const rel = req.url.startsWith(base) ? req.url.slice(base.length) || 'index.html' : '404.html';
      const found = rel !== '404.html' && lstatSync(join(dir, rel), { throwIfNoEntry: false })?.isFile() === true; // a folder without a page is a 404 on Pages too
      const body = found ? readFileSync(join(dir, rel)) : change(read(dir, '404.html'));
      res.writeHead(found ? 200 : 404, { 'content-type': rel.endsWith('.js') ? 'text/javascript' : 'text/html; charset=utf-8' }).end(body);
    });
    await new Promise((ok) => { server.listen(0, '127.0.0.1', ok); });
    const profile = mkdtempSync(join(tmpdir(), 'direct-chrome-'));
    try {
      const { stdout } = await promisify(execFile)(chrome, ['--headless', '--disable-gpu', '--no-first-run', '--disable-dev-shm-usage', '--disable-background-networking', `--user-data-dir=${profile}`, ...(process.getuid?.() === 0 ? ['--no-sandbox'] : []),
        '--virtual-time-budget=3000', '--dump-dom', `http://127.0.0.1:${server.address().port}${address}`], { timeout: 60_000, maxBuffer: 1e7 });
      return { app: ran || stdout.includes('id="app-runs"'), sentence: stdout.replace(/<script>.*?<\/script>/gs, '').includes('<p>This page is not here.') };
    } finally { server.closeAllConnections(); server.close(); }
  }
  const APP_OPENS = { app: true, sentence: false };
  const NOT_HERE = { app: false, sentence: true };

  test('a missing preview and a missing dashboard say that the page is not here and the app never starts', async () => {
    for (const address of ['/demo/preview/pr-12/', '/demo/preview/pr-12', '/demo/preview/pr-12/stock?a=1', '/demo/teamwain/', '/demo/teamwain/change.html']) assert.deepEqual(await open(address), NOT_HERE, address);
    for (const address of ['/preview/pr-12/', '/teamwain/']) assert.deepEqual(await open(address, { base: '/' }), NOT_HERE, `own domain ${address}`);
  });
  test('a screen of the app opens, also one with a similar name', async () => {
    for (const address of ['/demo/stock/3', '/demo/preview', '/demo/preview/pr-x', '/demo/teamwainer', '/demo/a/preview/pr-1', '/demo/stock?from=/preview/pr-1/']) assert.deepEqual(await open(address), APP_OPENS, address);
    assert.deepEqual(await open('/preview', { base: '/' }), APP_OPENS);
    assert.deepEqual(await open('/teamwain/stock', { base: '/teamwain/', repo: 'acme/teamwain' }), APP_OPENS, 'a repository named like the dashboard');
    assert.deepEqual(await open('/teamwain/teamwain/', { base: '/teamwain/', repo: 'acme/teamwain' }), NOT_HERE);
  });
  test('a strict CSP of the app does not switch the guard off: it stands before the rule', async () => {
    const head = `<meta http-equiv="Content-Security-Policy" content="script-src 'self'; require-trusted-types-for 'script'">`;
    assert.deepEqual(await open('/demo/preview/pr-12/', { head }), NOT_HERE);
    assert.deepEqual(await open('/demo/stock', { head }), APP_OPENS);
  });
  test('the check sees the fault: without the guard, or without its end, the app runs on the address of a preview', async () => {
    assert.deepEqual(await open('/demo/preview/pr-12/', { change: (html) => html.replace(guard('acme/demo'), '') }), APP_OPENS);
    assert.deepEqual(await open('/demo/preview/pr-12/', { change: (html) => html.replace('<plaintext hidden>', '') }), { app: true, sentence: true });
  });
});
