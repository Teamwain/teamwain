// T143 (#1306): the built app as one file - what goes in, what is refused, and that it really runs in a browser without a second request.
// fixtures/web-dist = `npm run build` (Vite 6) of templates/starter-app/web with the name "Demo app"; build it again after a bigger change of the starter.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { listSite } from '../lib/preview.mjs';
import { MAX_APP_BYTES, oneFile } from '../lib/one-file.mjs';

let chromium;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* skipped below */ }
const starter = () => new Map(listSite(join(import.meta.dirname, 'fixtures', 'web-dist')).map((f) => [f.rel, readFileSync(f.abs)]));
const PAGE = '<!doctype html><html><head><title>x</title><script type="module" crossorigin src="./assets/a.js"></script></head><body><div id="app"></div></body></html>';
const site = (files = {}) => new Map(Object.entries({ 'index.html': PAGE, 'assets/a.js': 'document.title="ok"', ...files }));
const reasonOf = (files) => { const r = oneFile(files); return r.ok ? 'ok' : r.reason; };
const inside = (html, mime) => [...html.matchAll(new RegExp(`data:${mime}[^,"]*;base64,([A-Za-z0-9+/=]*)`, 'g'))].map((m) => Buffer.from(m[1], 'base64').toString('utf8'));

describe('one file', () => {
  test('the starter: everything is inside, no manifest, no relative address, no dashboard', () => {
    const files = starter().set('teamwain/index.html', 'DASHBOARD').set('teamwain/status.json', '{"DASHBOARD":1}');
    const r = oneFile(files);
    assert.equal(r.ok, true, r.detail);
    assert.doesNotMatch(r.html, /rel="manifest"|modulepreload|(?:src|href)="(?!data:)/);
    assert.equal(inside(r.html, 'text/javascript').length, 1);
    assert.equal(inside(r.html, 'image/png').length, 2);
    assert.ok(![r.html, ...inside(r.html, 'text/javascript')].some((t) => t.includes('DASHBOARD')));
  });
  test('a link from the app to the dashboard is refused, the dashboard never goes in', () => {
    const files = site({ 'teamwain/logo.png': 'DASH', 'index.html': PAGE.replace('<div', '<img src="./teamwain/logo.png"><div') });
    assert.equal(reasonOf(files), 'other');
  });
  test('the code of the app never ends the script element and source maps stay out', () => {
    const code = 'const a="</script><b>out</b>",r=/<\\/script/;document.title=a';
    const { html } = oneFile(site({ 'assets/a.js': `${code}\n//# sourceMappingURL=data:application/json;base64,U0VDUkVU`, 'assets/a.js.map': 'SOURCES' }));
    assert.doesNotMatch(html, /<b>out/);
    assert.deepEqual(inside(html, 'text/javascript'), [code]);
  });
  test('pictures and fonts from code, styles, srcset and an absolute base', () => {
    const { ok, html, detail } = oneFile(site({
      'index.html': PAGE.replace('./assets/a.js', '/repo/assets/a.js').replace('</head>', '<link rel="stylesheet" href="/repo/assets/s.css?v=1"></head>').replace('<div', '<img srcset="p.png 1x, assets/q.png 2x"><div'),
      'assets/a.js': 'const u=""+new URL("q.png",import.meta.url).href', 'assets/s.css': '@font-face{src:url(./f.woff2)}a{background:url("../p.png")}b{background:url(#x)}', 'assets/f.woff2': 'F', 'p.png': 'P', 'assets/q.png': 'Q',
    }));
    assert.equal(ok, true, detail);
    assert.match(inside(html, 'text/javascript')[0], /new URL\("data:image\/png;base64,UQ=="\)\.href/);
    assert.match(inside(html, 'text/css')[0], /url\("data:font\/woff2;base64,Rg=="\).*url\("data:image\/png;base64,UA=="\).*url\(#x\)/);
    assert.match(html, /srcset="data:image\/png;base64,UA== 1x, data:image\/png;base64,UQ== 2x"/);
  });
  test('what cannot work is refused with its reason, never a half of the app', () => {
    const cases = {
      pages: [{ 'about.html': 'x' }, { 'index.html': PAGE.replace('<div', '<a href="about">x</a><div') }, { 'assets/a.js': 'history.pushState({},"","/a")' }, { 'index.html': PAGE.replace('<div', '<iframe src="in.html"></iframe><div'), 'in.html': '' }],
      parts: [{ 'assets/a.js': 'import("./b.js")', 'assets/b.js': '1' }, { 'data.json': '{}' }, { 'assets/a.js': 'fetch(new URL("x.wasm",import.meta.url))', 'assets/x.wasm': '' }, { '.env.production': 'KEY=1' }, { 'assets/a.js': 'f(import.meta.url)' }],
      other: [{ 'index.html': PAGE.replace('a.js', 'gone.js') }, { 'index.html': PAGE.replace('<title>', '<base href="/x/"><title>') }, { 'index.html': PAGE.replace('<title>', '<meta http-equiv="Content-Security-Policy" content="script-src \'self\'"><title>') }],
      size: [{ 'assets/a.js': 'x'.repeat(MAX_APP_BYTES) }],
      ok: [{}, { 'robots.txt': '', '404.html': '', 'favicon.ico': '', 'sw.js': '' }, { 'index.html': PAGE.replace('<div', '<a href="./">x</a><a href="https://x.example/">y</a><div') }],
    };
    for (const [reason, list] of Object.entries(cases)) for (const files of list) assert.equal(reasonOf(site(files)), reason, JSON.stringify(files).slice(0, 200));
  });
});

describe('a file that is inside, and still asked for', () => {
  const icon = { 'index.html': PAGE.replace('<title>', '<link rel="icon" href="/vite.svg"><title>'), 'vite.svg': '<svg/>' };
  const js = (code, files = icon) => reasonOf(site({ ...files, 'assets/a.js': code }));
  test('an icon of the page that code uses too: refused, or put inside where it is surely a picture', () => {
    for (const code of ['i.src="/vite.svg"', 'f({src:"/vite.svg"})', 'const u=B+"vite.svg"', 'f("\\u002fvite.svg")', 'f("%2Fvite.svg")', 'f(`/${n}.svg`)', 'f("/"+n+".svg")', 'e("img",{src:"/vite.svg"+v})']) assert.equal(js(code), 'parts', code);
    for (const code of ['e.innerHTML=`<img alt="" src="/vite.svg">`', 'e.innerHTML="<img src=\\"/vite.svg\\">"', 'j("img",{class:"l",src:"/vite.svg",alt:""})', 'e("img",{src:`/vite.svg`})']) {
      const r = oneFile(site({ ...icon, 'assets/a.js': code }));
      assert.equal(r.ok, true, `${code}: ${r.detail}`);
      assert.match(inside(r.html, 'text/javascript')[0], /src[=:]\\?["'`]data:image\/svg\+xml;base64,PHN2Zy8\+\\?["'`]/);
    }
    for (const code of ['f("https://x.example/vite.svg")', 'f("my-vite.svg","vite.svgz",o.svg)']) assert.equal(js(code), 'ok', code);
  });
  test('two modules of the page where one imports the other, and favicon.ico drawn by code', () => {
    const two = { 'index.html': PAGE.replace('</head>', '<script type="module" src="./assets/store.js"></script></head>'), 'assets/store.js': 'export const x=1' };
    assert.equal(js('import {x} from "./store.js";document.title=x', two), 'parts');
    assert.equal(js('document.title="x"', two), 'ok');
    assert.equal(js('i.src="/favicon.ico"', { 'favicon.ico': 'I' }), 'parts');
    assert.equal(js('1', { 'index.html': PAGE.replace('</head>', '<link rel="stylesheet" href="s.css"><link rel="stylesheet" href="t.css"></head>'), 's.css': '@import "t.css";', 't.css': '' }), 'parts');
    assert.equal(js('1', { ...icon, 'index.html': icon['index.html'].replace('<div', '<img data-src="/vite.svg"><div') }), 'parts');
  });
  test('a picture out of a set in another file is refused, one of the same page is not', () => {
    const use = (href) => ({ 'index.html': PAGE.replace('<div', `<svg><use href="${href}"/></svg><div`), 's.svg': '<svg/>' });
    assert.equal(js('1', use('./s.svg#r')), 'parts');
    assert.equal(reasonOf(new Map([...site(use('#r'))].filter(([f]) => f !== 's.svg'))), 'ok');
  });
  test('code that chooses the page by its address is refused, handing the address over is not', () => {
    for (const code of ['if(location.pathname==="/")a()', 'const p=window.location.pathname;', 'const{pathname:p}=location;', 'r[location.pathname]()', 'location.pathname.startsWith("/a")', 'switch(location.pathname){}']) assert.equal(js(code, {}), 'pages', code);
    assert.equal(js('k(localStorage,location.pathname)', {}), 'ok');
  });
});

describe('one file in a browser', { skip: !chromium && 'no Playwright on this machine' }, () => {
  let browser, server, base, html, headers;
  before(async () => {
    server = createServer((req, res) => res.writeHead(req.url.startsWith('/files/app.html?') ? 200 : 404, { 'Content-Type': 'text/html', ...headers }).end(html));
    await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
    base = `http://127.0.0.1:${server.address().port}/files/app.html?sig=x`;
    browser = await chromium.launch({ args: ['--no-proxy-server'] });
  });
  after(async () => { await browser?.close(); server?.close(); });
  const open = async (files, withHeaders = {}) => {
    const r = oneFile(files); assert.equal(r.ok, true, r.detail);
    html = r.html; headers = withHeaders;
    const page = await browser.newPage({ locale: 'en-US' });
    const requests = [], errors = [];
    page.on('request', (q) => { if (!q.url().startsWith('data:')) requests.push(q.url()); });
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(base, { waitUntil: 'networkidle' });
    return { page, requests, errors };
  };

  // GitHub may serve the file sandboxed: then the browser refuses the store and the app must still run
  for (const [name, h] of [['served plainly', {}], ['served sandboxed, without a store', { 'Content-Security-Policy': 'sandbox allow-scripts allow-forms' }]]) {
    test(`the starter draws itself, answers a click and asks for nothing more (${name})`, async () => {
      const { page, requests, errors } = await open(starter(), h);
      await page.fill('input', 'Buy milk');
      await page.click('button[type=submit]');
      await page.click('li input[type=checkbox]');
      assert.equal(await page.textContent('li span.done'), 'Buy milk');
      assert.deepEqual(requests, [base]);
      assert.deepEqual(errors, []);
      await page.close();
    });
  }
  test('a picture drawn by code, a closed tag inside SVG and a service worker taken for granted work', async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="7" height="7"><rect width="7" height="7"/></svg>';
    const { page, requests, errors } = await open(site({
      'index.html': PAGE.replace('<title>', '<link rel="icon" href="/vite.svg"><title>').replace('<div', '<svg width="50" height="50"><image href="/vite.svg" width="9" height="9"/><rect id="after" width="5" height="5"/></svg><div'), 'vite.svg': svg, 'sw.js': '',
      'assets/a.js': 'const r=await navigator.serviceWorker.register("./sw.js");r.addEventListener("updatefound",()=>{});navigator.serviceWorker.addEventListener("message",()=>{});document.getElementById("app").innerHTML=`<img src="/vite.svg">`',
    }));
    await page.waitForFunction(() => document.querySelector('#app img')?.naturalWidth === 7);
    assert.equal(await page.evaluate(() => document.getElementById('after').parentNode.nodeName), 'svg');
    assert.deepEqual([requests, errors], [[base], []]);
    await page.close();
  });
  test('`</script` in the code, a deferred script and a style from files work', async () => {
    const { page, errors } = await open(site({
      'index.html': PAGE.replace('</head>', '<script defer src="d.js"></script><link rel="stylesheet" href="s.css"></head>'),
      'assets/a.js': 'document.title="</script><b>ž"', 'd.js': 'document.getElementById("app").textContent="drawn"', 's.css': '#app{color:rgb(1, 2, 3)}',
    }));
    assert.equal(await page.title(), '</script><b>ž');
    assert.equal(await page.textContent('body'), 'drawn');
    assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById('app')).color), 'rgb(1, 2, 3)');
    assert.deepEqual(errors, []);
    await page.close();
  });
});
