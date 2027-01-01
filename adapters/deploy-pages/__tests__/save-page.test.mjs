// CH43: the page that saves the finished app on the computer. The browser part saves the file for real and opens it from the disk.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { LANGUAGES, missingKeys } from '#core/i18n/index.mjs';
import { appName, fileName, keptApp, savePage } from '../lib/save-page.mjs';
import { stageApp, APP_FILE } from '../lib/app-link.mjs';

let chromium;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* skipped below */ }

const APP = '<!doctype html><html lang="cs"><head><meta charset="utf-8"><title>Deník &amp; „knihy“: 1/2</title></head><body><output id="o"></output><script>var n=Number(localStorage.getItem("app:n")||0)+1;localStorage.setItem("app:n",String(n));document.getElementById("o").textContent="žluť "+n</script></body></html>';
const inside = (page) => Buffer.from(/id="app">([A-Za-z0-9+/=]*)</.exec(page)[1], 'base64').toString('utf8');

describe('the page', () => {
  test('the app lies inside its loader byte for byte, its title is the name, nothing of it becomes markup', () => {
    const page = savePage({ html: APP, repo: 'denik', lang: 'cs' });
    assert.equal(inside(inside(page)), APP); assert.equal(inside(page), keptApp({ html: APP, name: 'Deník & „knihy“: 1/2', lang: 'cs' }));
    assert.ok(page.includes('download="Deník &#38; „knihy“ 1 2.html"'), page.slice(0, 2500));
    const evil = savePage({ html: '<title>&lt;img src=x onerror=alert(1)&gt;"\'</title></script><script>alert(1)</script>', repo: 'x', lang: 'en' });
    assert.ok(!evil.includes('<img') && !evil.includes('alert(1)</script>'));
    assert.equal((evil.match(/<script/g) ?? []).length, 2);
  });
  test('without a usable title the name of the project is taken; a file name never leads elsewhere', () => {
    assert.equal(appName('<p>x</p>', 'proj'), 'proj'); assert.equal(appName('<title> \n </title>', 'proj'), 'proj');
    assert.equal(appName(`<title>${'a'.repeat(200)}</title>`, 'p').length, 60); assert.equal(appName('<title>&#9999999;&#65;</title>', 'p'), '&#9999999;A');
    assert.equal(appName('<title>A &ndash; &#x17d;&#8230;</title>', 'p'), 'A – Ž…'); assert.equal(appName(`<title>${'😀'.repeat(80)}</title>`, 'p'), '😀'.repeat(60));
    for (const [name, want] of [['../../etc/passwd', 'etc passwd.html'], ['a:b*c?', 'a b c.html'], ['...', 'p.html'], ['C:\\x', 'C x.html']]) assert.equal(fileName(name, 'p'), want);
  });
  test('every sentence is there in every language, and no word a person does not know', () => {
    assert.deepEqual(missingKeys().filter((k) => k.startsWith('cli.save') || k.startsWith('cli.app')), []);
    for (const lang of LANGUAGES) {
      const words = savePage({ html: APP, repo: 'denik', lang }).replace(/<style>[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/g, '').replace(/<[^>]*>/g, ' ');
      assert.doesNotMatch(words, /cli\.|\{\w+\}|artifact|localStorage|repo\b|token|HTML\b/);
    }
  });
  test('only the finished app gets the page; a preview of a change opens at once', () => {
    const root = mkdtempSync(join(tmpdir(), 'save-')); const config = { project: { repo: 'acme/denik', language: 'cs' }, app: { profile: 'web-pwa' }, adapterOptions: { 'deploy-pages': { dir: 'web' } } };
    mkdirSync(join(root, 'web')); writeFileSync(join(root, 'web', 'index.html'), APP);
    for (const keep of [true, false]) {
      assert.deepEqual(stageApp({ root, config, keep }), { target: APP_FILE });
      assert.equal(readFileSync(join(root, APP_FILE), 'utf8').includes('id="save"'), keep);
    }
  });
});

describe('in a browser', { skip: !chromium && 'no Playwright on this machine' }, () => {
  test('the button saves the app, the saved file works and keeps its entries when a new version replaces it; "try" opens it too', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'save-')), html = savePage({ html: APP, repo: 'denik', lang: 'cs' });
    const server = createServer((q, r) => { r.writeHead(200, { 'content-type': 'text/html', 'content-disposition': 'inline; filename="app.html"' }); r.end(html); }).listen(0, '127.0.0.1'); await new Promise((ok) => server.once('listening', ok)); // as GitHub serves it
    const browser = await chromium.launch(); try {
      const ctx = await browser.newContext({ acceptDownloads: true }), page = await ctx.newPage(), errors = []; page.on('pageerror', (e) => errors.push(String(e)));
      await page.goto(`http://127.0.0.1:${server.address().port}/`); if (process.env.SHOTS) for (const [kind, width] of [['pocitac', 1280], ['telefon', 390]]) { await page.setViewportSize({ width, height: 900 }); await page.screenshot({ path: join(process.env.SHOTS, `ulozit-${kind}.png`), fullPage: true }); } assert.equal(await page.isVisible('#saved'), false);
      const [got] = await Promise.all([page.waitForEvent('download'), page.click('#save')]), saved = join(dir, 'denik.html');
      assert.equal(got.suggestedFilename(), 'Deník & „knihy“ 1 2.html'); await got.saveAs(saved); assert.equal(inside(readFileSync(saved, 'utf8')), APP); assert.equal(await page.isVisible('#saved'), true);
      const open = async () => { const p = await ctx.newPage(); await p.goto(pathToFileURL(saved).href); await p.waitForSelector('#o:not(:empty)'); const text = await p.textContent('#o'); await p.waitForTimeout(100); await p.close(); return text; };
      for (let i = 1; i <= 25; i += 1) { // without the loader about one opening of thirteen shows an app without its entries
        if (i === 12) writeFileSync(saved, keptApp({ html: APP.replace('</body>', '<p>new</p></body>'), name: 'x', lang: 'cs' }));
        assert.equal(await open(), `žluť ${i}`);
      }
      const [tried] = await Promise.all([ctx.waitForEvent('page'), page.click('#try')]); await tried.waitForSelector('#o:not(:empty)'); assert.match(await tried.textContent('#o'), /^žluť/); assert.equal(await tried.evaluate(() => `${document.documentElement.lang} ${document.scripts.length} ${document.compatMode}`), 'cs 1 CSS1Compat'); // the app alone, nothing of the loader left assert.deepEqual(errors, []);
    } finally { await browser.close(); server.close(); }
  });
});
