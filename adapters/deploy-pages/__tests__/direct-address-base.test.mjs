// T239 (#1537): an app with relative addresses of its files (the starter, `base: './'`) opens a screen by its own address too: its `404.html` also gets a `<base>`. The rest of the rules: direct-address.test.mjs.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { addDirectAddress, guard, rebase } from '../lib/direct-address.mjs';
import { main } from '../lib/run.mjs';

/** The built starter (see one-file.test.mjs). */
const STARTER = join(import.meta.dirname, 'fixtures/web-dist');
const INDEX = readFileSync(join(STARTER, 'index.html'), 'utf8');
const write = (dir, files) => { for (const [rel, text] of Object.entries(files)) { mkdirSync(dirname(join(dir, rel)), { recursive: true }); writeFileSync(join(dir, rel), text); } return dir; };
const folder = (files) => write(mkdtempSync(join(tmpdir(), 'direct-base-')), files);
const read = (dir, rel) => readFileSync(join(dir, rel), 'utf8');

/** The real step of the workflow over the built starter; `files` are added to the build. */
async function stage(files = {}) {
  const root = folder({ 'teamwain.config.json': JSON.stringify({ schemaVersion: 1, project: { repo: 'acme/demo', language: 'en', defaultBranch: 'main' }, adapters: { deploy: 'pages' } }) });
  const dist = join(root, 'dist');
  cpSync(STARTER, dist, { recursive: true });
  write(dist, files);
  const log = []; const err = [];
  const code = await main(['--which=stage', `--config=${join(root, 'teamwain.config.json')}`], { env: {}, log: (m) => log.push(m), err: (m) => err.push(m) });
  assert.deepEqual([code, err], [0, []]);
  return { dist, log: log.join('\n') };
}

describe('what is published', () => {
  test('the starter gets `404.html` with the guard and the base first in the head; `index.html` stays', async () => {
    const { dist, log } = await stage();
    assert.equal(read(dist, '404.html'), INDEX.replace('<head>', () => `<head>${guard('acme/demo')}${rebase('acme/demo')}`));
    assert.equal(read(dist, 'index.html'), INDEX);
    assert.match(log, /opens by its own address too.*`<base>`/);
    assert.doesNotMatch(log, /::notice::/);
  });
  test('an own `404.html` and a web with more pages stay as they are', async () => {
    assert.equal(read((await stage({ '404.html': 'mine' })).dist, '404.html'), 'mine');
    for (const page of ['about.html', 'about/index.html']) assert.equal(existsSync(join((await stage({ [page]: 'x' })).dist, '404.html')), false, page);
  });
  test('an app with an own `<base>` and relative files: nothing is written and the summary of the run says why in one line', async () => {
    for (const base of ['<base href="./">', '<BASE target="_blank">']) {
      const { dist, log } = await stage({ 'index.html': INDEX.replace('<head>', `<head>${base}`) });
      assert.equal(existsSync(join(dist, '404.html')), false, base);
      assert.equal(log.split('\n').filter((l) => l.startsWith('::notice::') && l.includes('has its own `<base>`')).length, 1, base);
    }
    const { dist } = await stage({ 'index.html': INDEX.replace('<head>', '<head><!-- <base href="./"> -->') });
    assert.equal(existsSync(join(dist, '404.html')), true, 'a base in a comment is no base');
  });
  test('fixed addresses: every byte is the same as before T239', () => {
    const made = (html) => { const dir = folder({ 'index.html': html }); assert.deepEqual(addDirectAddress(dir, 'acme/my.demo'), { status: 'added' }); return read(dir, '404.html'); };
    const app = '<!doctype html><html><head><link rel="stylesheet" href="/demo/assets/a.css"><script type="module" src="/demo/assets/a.js"></script></head><body><div id="app"></div></body></html>';
    assert.equal(createHash('sha256').update(made(app)).digest('hex'), '10893293774b57d769f340509cf03eddfbcf0a359980c88fa683fda23abb3256');
    assert.equal(made(`<base href="/demo/">${INDEX}`).includes(rebase('acme/my.demo')), false, 'a fixed base of the app');
  });
});

const chrome = ['/usr/bin/google-chrome', '/usr/bin/chromium'].find((f) => existsSync(f));
describe('a real Chrome over a site that answers like GitHub Pages', { skip: chrome ? false : 'no Chrome on this machine' }, () => {
  /** What the person sees, written into the page for `--dump-dom`; `act` = what the person does after the page is loaded. */
  const probe = (act) => `addEventListener("load",()=>setTimeout(async()=>{const wait=()=>new Promise((ok)=>setTimeout(ok,100));${act};await wait();
    const css=[...document.styleSheets].some((s)=>s.href&&s.cssRules.length>0),img=document.querySelector("#pic");
    document.documentElement.setAttribute("data-seen",JSON.stringify({app:document.querySelector("#app").childElementCount>0,css,picture:img.naturalWidth>0,at:location.pathname+location.search+location.hash,...window.more}));},200));`;

  /** The built starter with one picture and the probe, opened at `address`. */
  async function open(address, { base = '/demo/', repo = 'acme/demo', act = '', body = '', change = (html) => html } = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'direct-base-site-'));
    cpSync(STARTER, dir, { recursive: true });
    write(dir, { 'index.html': INDEX.replace('</body>', () => `<img id="pic" src="./icons/icon-192.png">${body}<script src="./probe.js"></script></body>`), 'probe.js': probe(act) });
    assert.deepEqual(addDirectAddress(dir, repo), { status: 'added', based: true });
    const types = { js: 'text/javascript', css: 'text/css', png: 'image/png', html: 'text/html; charset=utf-8' };
    const server = createServer((req, res) => {
      const path = req.url.split('?')[0];
      const rel = path.startsWith(base) ? path.slice(base.length) || 'index.html' : '404.html';
      const found = rel !== '404.html' && lstatSync(join(dir, rel), { throwIfNoEntry: false })?.isFile() === true;
      res.writeHead(found ? 200 : 404, { 'content-type': found ? types[rel.split('.').at(-1)] ?? 'application/json' : types.html }).end(found ? readFileSync(join(dir, rel)) : change(read(dir, '404.html')));
    });
    await new Promise((ok) => { server.listen(0, '127.0.0.1', ok); });
    try {
      const { stdout } = await promisify(execFile)(chrome, ['--headless', '--disable-gpu', '--no-first-run', '--disable-dev-shm-usage', '--disable-background-networking', `--user-data-dir=${mkdtempSync(join(tmpdir(), 'direct-chrome-'))}`,
        ...(process.getuid?.() === 0 ? ['--no-sandbox'] : []), '--virtual-time-budget=5000', '--dump-dom', `http://127.0.0.1:${server.address().port}${address}`], { timeout: 60_000, maxBuffer: 1e7 });
      if (stdout.replace(/<script>.*?<\/script>/gs, '').includes('<p>This page is not here.')) return 'not here';
      const seen = /<html[^>]* data-seen="([^"]*)"/.exec(stdout)?.[1];
      return seen ? JSON.parse(seen.replaceAll('&quot;', '"').replaceAll('&amp;', '&')) : 'nothing runs';
    } finally { server.closeAllConnections(); server.close(); }
  }
  /** One click for the whole visit: a link may load the page (and this script) again. */
  const CLICK_ONCE = 'if(!sessionStorage.done){sessionStorage.done=1;document.querySelector("#go").click();await wait()}';
  const whole = (at, more = {}) => ({ app: true, css: true, picture: true, at, ...more });

  test('a screen opens with its script, style and picture: below `/<repo>/` and on an own domain', async () => {
    for (const at of ['/demo/', '/demo/stock', '/demo/stock/new/3?a=1', '/demo/demo/x']) assert.deepEqual(await open(at), whole(at), at);
    for (const at of ['/', '/stock/new', '/demos/new']) assert.deepEqual(await open(at, { base: '/' }), whole(at), `own domain ${at}`);
    assert.deepEqual(await open('/my.app/stock/new', { base: '/my.app/', repo: 'acme/my.app' }), whole('/my.app/stock/new'));
  });
  test('two slashes at the start never make another website of the base', async () => {
    assert.deepEqual(await open('//demo/stock', { act: 'window.more={base:new URL(document.baseURI).pathname,same:new URL(document.baseURI).origin===location.origin}', base: '/demo/' }), whole('//demo/stock', { base: '/demo/', same: true }));
  });
  test('a missing preview and a missing dashboard still never start the app', async () => {
    for (const at of ['/demo/preview/pr-12/', '/demo/preview/pr-12/stock', '/demo/teamwain/']) assert.equal(await open(at), 'not here', at);
    assert.equal(await open('/preview/pr-12/', { base: '/' }), 'not here');
  });
  test('a link to a place on the page, to `?…` and an empty one stay on the open screen, and keep their text', async () => {
    const at = '/demo/stock/new?a=1';
    const act = `${CLICK_ONCE};window.more={href:document.querySelector("#go").getAttribute("href")}`;
    for (const [href, to] of [['#part', `${at}#part`], ['?tab=2', '/demo/stock/new?tab=2'], ['', at], ['stock/4', '/demo/stock/4']]) {
      assert.deepEqual(await open(at, { body: `<a id="go" href="${href}">x</a>`, act }), whole(to, { href }), href);
    }
  });
  test('a router of the app sees the link as it was written, and a link it handled stays alone', async () => {
    // The router handles the click and draws the link again with another address right after it.
    const act = 'const go=document.querySelector("#go");addEventListener("click",(e)=>{window.more={saw:go.getAttribute("href")};e.preventDefault();Promise.resolve().then(()=>go.setAttribute("href","#next"))});go.click();await wait();window.more.href=go.getAttribute("href")';
    assert.deepEqual(await open('/demo/stock/new', { body: '<a id="go" href="#part">x</a>', act }), whole('/demo/stock/new', { saw: '#part', href: '#next' }));
  });
  test('the check sees the fault: without the base nothing runs, without the care for links the person leaves the screen', async () => {
    assert.equal(await open('/demo/stock/new', { change: (html) => html.replace(rebase('acme/demo'), '') }), 'nothing runs');
    assert.equal((await open('/demo/stock/new', { body: '<a id="go" href="#part">x</a>', act: CLICK_ONCE, change: (html) => html.replace('a.setAttribute("href",new URL', '(0,new URL') })).at, '/demo/#part');
  });
});
