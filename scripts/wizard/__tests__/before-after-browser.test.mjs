// T185 (#1391): the saved page "before and after" in a REAL browser: the pictures are shown, no script runs and nothing is loaded even if markup got in, and nothing sticks out. Skipped without Playwright.
// What gets into the page: adapters/deploy-pages/__tests__/before-after.test.mjs. SHOTS=<folder> saves pictures.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { comparePage } from '#adapters/deploy-pages/lib/before-after.mjs';
import { SIZES, pictureName } from '#adapters/deploy-pages/lib/pictures.mjs';
import { SKIP } from './three-steps-harness.mjs';

describe('the page "before and after" in a browser', { skip: SKIP }, () => {
  let browser, html; const long = `/${'dlouha-adresa'.repeat(6)}`, screens = ['/', '/sklad', long];
  /** A made-up app, drawn by the browser itself. */
  const app = async (page, size, more) => { await page.setViewportSize(size); await page.setContent(`<body style="margin:0;font:18px sans-serif"><header style="background:#0b5d4e;color:#fff;padding:20px">Zakázky</header><main style="padding:20px">${more ? '<input placeholder="Hledat zákazníka" style="width:100%;padding:12px;font:inherit">' : ''}<p>Kavárna U Lípy</p><p>Pekárna Vzor</p></main>`); return page.screenshot(); };
  before(async () => {
    browser = await createRequire(import.meta.url)('playwright').chromium.launch(); const page = await browser.newPage(), was = [], is = [];
    for (const size of SIZES) { const old = await app(page, size, false), now = await app(page, size, true); was.push(...['/', '/sklad'].map((s) => ({ name: pictureName(s, size.width), data: old }))); is.push({ name: pictureName('/', size.width), data: now }, { name: pictureName('/sklad', size.width), data: old }, { name: pictureName(long, size.width), data: now }); }
    await page.close(); html = comparePage({ before: was, after: is, screens, lang: 'cs' });
  });
  after(() => browser?.close());
  const open = async (text) => { const page = await browser.newPage(), asked = []; await page.route('http://page.test/**', (r) => { asked.push(r.request().url()); return r.request().url() === 'http://page.test/' ? r.fulfill({ contentType: 'text/html', body: text }) : r.fulfill({ contentType: 'text/javascript', body: 'window.hacked = 1' }); }); await page.goto('http://page.test/'); return { page, asked }; };
  const BAD = '<script>window.hacked = 1</script><script src="/x.js"></script><img src="x" onerror="window.hacked = 1"><iframe src="/f"></iframe><svg onload="window.hacked = 1"></svg>';

  test('all pictures are shown; markup that would get in runs nothing and loads nothing; without the rule of the page it would', async () => {
    const clean = await open(html); assert.deepEqual(await clean.page.evaluate(() => [...document.images].map((i) => i.complete && i.naturalWidth > 0)), Array(10).fill(true)); assert.deepEqual(clean.asked, ['http://page.test/']); await clean.page.close();
    const run = async (text) => { const { page, asked } = await open(text.replace('</main>', `${BAD}</main>`)); await page.waitForTimeout(200); const r = [await page.evaluate(() => window.hacked), asked.length]; await page.close(); return r; };
    assert.deepEqual(await run(html), [undefined, 1]); const [hacked, asked] = await run(html.replace(/<meta http-equiv[^>]*>/, '')); assert.ok(hacked === 1 && asked > 1, 'the attack itself works');
  });
  test('side by side on a wide display, under each other on a narrow one; nothing sticks out', async () => {
    const { page } = await open(html);
    for (const width of [320, 390, 820, 1280]) {
      await page.setViewportSize({ width, height: 900 }); assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${width} px`);
      const [a, b] = await page.evaluate(() => [...document.querySelectorAll('.pair')[0].children].map((x) => x.getBoundingClientRect().toJSON())); assert.equal(a.top === b.top, width > 700, `${width} px`); assert.ok(width > 700 ? b.left >= a.right : b.top >= a.bottom);
      if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `t185-stranka-${width}.png`), fullPage: true });
    }
    await page.close();
  });
});
