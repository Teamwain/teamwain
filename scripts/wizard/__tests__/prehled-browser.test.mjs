// T86b5 (#978): the signed-in overview in a REAL browser, from the stranger to the approval, with the keyboard only. The server is the real Worker with a made-up GitHub.
// Runs where Playwright is on the machine (as soubor-browser.test.mjs), otherwise it is skipped and says so.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { stageWizard } from '../stage.mjs';
import { PULL, returnDesk, setup } from './desk-harness.mjs';
import { codeOf, ORIGIN } from './worker-harness.mjs';

let chromium;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* skipped below */ }
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const LONG = { ...PULL, title: 'Upozornění, když chtějí volno dva lidé naráz a-velmi-dlouhé-slovo-bez-mezer-které-se-musí-zalomit' };

describe('the overview in a browser', { skip: !chromium && 'no Playwright on this machine' }, () => {
  let browser, server, dir, base, h;
  before(async () => {
    dir = mkdtempSync(join(tmpdir(), 'prehled-'));
    stageWizard(dir);
    server = createServer((req, res) => {
      const { pathname, search } = new URL(req.url, 'http://x'), chunks = [];
      req.on('data', (c) => chunks.push(c)).on('end', async () => {
        if (pathname === '/api/login') { res.writeHead(302, { Location: `/prehled/#code=${codeOf(await returnDesk(h))}` }).end(); return; } // GitHub said yes
        if (pathname.startsWith('/api/')) {
          const body = Buffer.concat(chunks);
          const r = await h.app(new Request(`https://api.example.test${pathname}${search}`, { method: req.method, headers: { Origin: ORIGIN, ...(req.headers.authorization && { Authorization: req.headers.authorization }), ...(body.length && { 'Content-Type': 'application/json' }) }, body: body.length ? body : undefined }), h.env);
          res.writeHead(r.status, { 'Content-Type': 'application/json' }).end(Buffer.from(await r.arrayBuffer())); return;
        }
        if (pathname === '/config.json') { res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"backendUrl":""}'); return; }
        if (pathname === '/frame') { res.writeHead(200, { 'Content-Type': 'text/html' }).end('<iframe src="/prehled/" width="600" height="400"></iframe>'); return; }
        const file = pathname.endsWith('/') ? `${pathname}index.html` : pathname;
        try { const text = readFileSync(join(dir, file)); res.writeHead(200, { 'Content-Type': MIME[extname(file)] ?? 'text/plain' }).end(text); } catch { res.writeHead(404).end(); }
      });
    });
    await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
    base = `http://127.0.0.1:${server.address().port}/`;
    browser = await chromium.launch();
  });
  after(async () => { await browser?.close(); server?.close(); if (dir) rmSync(dir, { recursive: true, force: true }); });

  async function visit(st, { env, width = 1280, path = 'prehled/#repo=proj' } = {}) {
    h = setup(st, env);
    const ctx = await browser.newContext({ locale: 'cs-CZ', viewport: { width, height: 900 } });
    ctx.setDefaultTimeout(10_000);
    const page = await ctx.newPage(), errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => { if (/Content Security Policy/.test(m.text())) errors.push(m.text()); });
    await page.goto(base + path);
    return { ctx, page, errors };
  }
  const tabTo = async (page, id) => { for (let i = 0; i < 40; i += 1) { if (await page.evaluate(() => document.activeElement.id) === id) return; await page.keyboard.press('Tab'); } assert.fail(`the keyboard does not reach ${id}`); };
  const heard = (page, text) => page.waitForFunction((t) => document.getElementById('live').textContent.includes(t), text);
  const fits = async (page) => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'nothing sticks out');

  for (const width of [390, 1280]) {
    test(`${width} px, keyboard only: sign in, approve after the question, send an idea; every result is read out`, async () => {
      const { ctx, page, errors } = await visit({ pull: LONG }, { width });
      await page.waitForSelector('#b-signin');
      assert.equal(await page.title(), 'Teamwain'); await fits(page);
      await tabTo(page, 'b-signin'); await page.keyboard.press('Enter');
      await page.waitForSelector('#b-approve');
      assert.equal(new URL(page.url()).hash, '', 'the code does not stay in the address');
      assert.match(await page.title(), /^proj/); await fits(page);
      await tabTo(page, 'b-approve'); await page.keyboard.press('Enter');
      await page.waitForFunction(() => document.activeElement.id === 'ask'); await fits(page);
      assert.equal(await page.locator('.btn.main').count(), 1);
      await page.keyboard.press('Escape'); assert.equal(await page.locator('#ask').count(), 0);
      await tabTo(page, 'b-approve'); await page.keyboard.press('Enter');
      await tabTo(page, 'b-approve-yes'); await page.keyboard.press('Enter');
      await heard(page, 'v appce ještě není');
      assert.ok(await page.evaluate(() => document.getElementById('app').contains(document.activeElement)), 'the place on the page is not lost');
      await tabTo(page, 'idea-text'); await page.keyboard.type('Tisk štítků');
      await tabTo(page, 'b-idea-send'); await page.keyboard.press('Enter');
      await heard(page, 'Nápad je v projektu'); await fits(page);
      assert.deepEqual(h.calls.filter((c) => c.method === 'POST' && /\/(comments|issues)$/.test(c.path)).length, 2);
      assert.deepEqual(errors, []);
      await ctx.close();
    });
  }
  test('the sign-in expires while writing: after a new one the text is there', async () => {
    const { ctx, page } = await visit();
    await page.click('#b-signin'); await page.click('#b-note');
    await page.fill('#note-text', 'větší tlačítko');
    h.kv.store.clear();
    await page.click('#b-note-send'); await heard(page, 'Přihlášení vypršelo');
    assert.doesNotMatch(await page.content(), /větší tlačítko|proj<|Export/);
    await page.click('#b-signin'); await page.waitForSelector('#note-text');
    assert.equal(await page.inputValue('#note-text'), 'větší tlačítko');
    await ctx.close();
  });
  test('switched off: a sentence, no sign-in', async () => {
    const { ctx, page } = await visit({}, { env: { DESK: 'off' } });
    await heard(page, 'ještě není zapnutý');
    assert.equal(await page.locator('#b-signin').count(), 0);
    await ctx.close();
  });
  test('inside another page it does not start', async () => {
    const { ctx, page } = await visit({}, { path: 'frame' });
    const inner = page.frameLocator('iframe');
    await inner.getByText('Tuhle stránku nejde ukázat').waitFor();
    assert.equal(await inner.locator('a, #app button').count(), 0); assert.deepEqual(h.calls, []);
    await ctx.close();
  });
});
