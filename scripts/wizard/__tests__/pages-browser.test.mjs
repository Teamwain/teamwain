// T85h (#1101): the card "Show your app to the world" in a REAL browser: the person opens the settings, comes back, and the card ticks itself; without a proof the button does it. Skipped (and says so) without Playwright.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { json } from './helpers.mjs';
import { catalogOf } from '../file-page.mjs';
import { stageWizard } from '../stage.mjs';

let chromium;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* skipped below */ }
const cs = catalogOf('cs');
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const DONE = ['repo', 'issue', 'install', 'ai'].map((id) => ({ id, state: 'done' }));

describe('the address of the app, in a browser', { skip: !chromium && 'no Playwright on this machine' }, () => {
  let browser, server, dir, base, look, begun = false;
  before(async () => {
    dir = mkdtempSync(join(tmpdir(), 'wiz-pages-'));
    stageWizard(dir);
    server = createServer((req, res) => {
      const path = new URL(req.url, 'http://x').pathname;
      const say = (data) => res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(data));
      if (path === '/api/me') return say({ login: 'jana' });
      if (path === '/api/projects') {
        if (begun) return res.writeHead(409, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: 'already-started' }));
        begun = true;
        return say({ url: 'https://github.com/jana/my-shop/issues/1' });
      }
      if (path.endsWith('/progress')) return say({ steps: DONE, pulpitUrl: '' });
      if (path.startsWith('/api/')) return say(look);
      if (path === '/config.json') return say({ ...json('wizard/config.json'), backendUrl: '', pollMs: 50 });
      try { return res.writeHead(200, { 'Content-Type': MIME[extname(path)] ?? MIME['.html'] }).end(readFileSync(join(dir, path === '/' ? 'index.html' : path.slice(1)))); } catch { return res.writeHead(404).end(); }
    });
    await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
    base = `http://127.0.0.1:${server.address().port}/`;
    browser = await chromium.launch({ args: ['--no-proxy-server'] });
  });
  after(async () => { await browser?.close(); server?.close(); if (dir) rmSync(dir, { recursive: true, force: true }); });

  async function walk(page) {
    await page.click('#screen-project [data-action="next"]:not([disabled])');
    await page.waitForSelector('.card.pages', { state: 'attached' });
    if (!(await page.isVisible('.card.pages'))) await page.click('#project-more > summary'); // a private project: folded
  }

  /** The page of a project whose AI is connected; `site` = what GitHub says about Pages (null = 404). */
  async function open({ isPrivate = false, width = 390, site = () => null } = {}) {
    look = { exists: true, fromTemplate: true, appInstalled: true, scope: 'selected', installationId: 7, private: isPrivate };
    const ctx = await browser.newContext({ locale: 'cs-CZ', viewport: { width, height: 900 }, reducedMotion: 'reduce', deviceScaleFactor: 2 });
    ctx.setDefaultTimeout(10_000);
    const asked = [];
    await ctx.route((url) => !url.href.startsWith(base), (route) => {
      const url = route.request().url();
      if (!url.startsWith('https://api.github.com/')) return route.fulfill({ status: 200, contentType: 'text/html', body: 'GitHub' });
      asked.push([url, route.request().headers().authorization]);
      const body = site();
      return route.fulfill({ status: body ? 200 : 404, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify(body ?? { message: 'Not Found' }) });
    });
    await ctx.addInitScript(() => {
      if (sessionStorage.getItem('teamwain.wizard.draft')) return; // a reload keeps what the page stored
      sessionStorage.setItem('teamwain.wizard.session', 'signed-session');
      sessionStorage.setItem('teamwain.wizard.draft', JSON.stringify({ solo: true, screen: 'project', projectName: 'my-shop', build: { kind: 'web', description: 'Prodej svíček' }, aiChoice: 'claude', aiWindow: 'day' }));
    });
    const page = await ctx.newPage(), errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    begun = false;
    await page.goto(base);
    await walk(page);
    if (process.env.PAGES_SHOTS) await page.screenshot({ path: join(process.env.PAGES_SHOTS, `pages-${isPrivate ? 'private' : 'public'}-${width}.png`), fullPage: true });
    return { ctx, page, asked, errors };
  }
  const back = (page) => page.evaluate(() => window.dispatchEvent(new Event('focus')));

  test('public: nobody is asked before the settings were opened; "off" changes nothing; "GitHub Actions" ticks the card and shows the address', async () => {
    let site = null;
    const { ctx, page, asked, errors } = await open({ site: () => site });
    await back(page);
    assert.equal(asked.length, 0);
    const [tab] = await Promise.all([ctx.waitForEvent('page'), page.click('[data-action="open-pages"]')]);
    assert.equal(tab.url(), 'https://github.com/jana/my-shop/settings/pages');
    await tab.close();
    const answer = page.waitForResponse('https://api.github.com/repos/jana/my-shop/pages');
    await back(page);
    await answer;
    assert.equal(await page.locator('[data-action="pages-done"]').count(), 1);
    site = { build_type: 'workflow' };
    await back(page);
    await page.waitForSelector('.card.pages a[href="https://jana.github.io/my-shop/"]');
    assert.ok((await page.textContent('.card.pages')).includes(cs['building.pages.on']));
    assert.ok(asked.every(([, auth]) => auth === undefined), 'no sign-in is sent');
    assert.deepEqual(errors, []);
    await ctx.close();
  });

  test('after a reload the ticked card is still ticked, also when only the answer of GitHub ticked it', async () => {
    for (const byGithub of [true, false]) {
      const { ctx, page, errors } = await open({ site: () => (byGithub ? { build_type: 'workflow' } : null) });
      if (byGithub) {
        const [tab] = await Promise.all([ctx.waitForEvent('page'), page.click('[data-action="open-pages"]')]);
        await tab.close();
        await back(page);
      } else await page.click('[data-action="pages-done"]');
      await page.waitForSelector('.card.pages a[href="https://jana.github.io/my-shop/"]');
      await page.reload();
      await page.waitForSelector('.card.pages'); // the last page is there again by itself
      assert.equal(await page.locator('.card.pages a[href="https://jana.github.io/my-shop/"]').count(), 1, `byGithub ${byGithub}`);
      assert.equal(await page.locator('[data-action="pages-done"]').count(), 0);
      assert.deepEqual(errors, []);
      await ctx.close();
    }
  });

  test('private: the warning stands above the button, GitHub is not asked, the person ticks it; nothing is wider than the phone or the screen', async () => {
    for (const width of [390, 1280]) {
      const { ctx, page, asked, errors } = await open({ isPrivate: true, width });
      assert.ok((await page.textContent('.card.pages')).includes(cs['building.pages.private']));
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${width} px`);
      const [tab] = await Promise.all([ctx.waitForEvent('page'), page.click('[data-action="open-pages"]')]);
      await tab.close();
      await back(page);
      await page.click('[data-action="pages-done"]');
      await page.waitForSelector('.card.pages a[href="https://jana.github.io/my-shop/"]');
      assert.deepEqual([asked, errors], [[], []]);
      await ctx.close();
    }
  });
});
