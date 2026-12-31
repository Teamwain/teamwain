// T156c (#1351): both overviews (ui/ and deploy/start/prehled/) speak by the rules of the website, have at most one orange button and take their buttons, fields and logo from brand/. The sizes are measured in a real browser.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { copyUi } from '#core/ui/stage.mjs';
import { SKIP_IN_SNAPSHOT } from '../../release/__tests__/dev-repo.mjs';
import { json, ROOT } from './helpers.mjs';
import { orange, S } from './prehled-page.mjs';

const require = createRequire(import.meta.url);
const UI = require(join(ROOT, 'ui', 'js', 'strings.js')), R = require(join(ROOT, 'ui', 'js', 'render.js'));
const DEMO = json('ui/demo-status.json');
const copy = () => structuredClone(DEMO);

describe('the overviews speak by the rules of the website', { skip: SKIP_IN_SNAPSHOT }, () => {
  const problems = async (lang, ui) => (await import('../../../site/build/wording.mjs')).wordingProblems(lang, { pages: new Map(), ui }, json('site/content/rules.json'));
  /** One text of the old kind per language. */
  const PLANTED = { cs: 'To je tvoje appka.', de: 'Das ist dein Projekt.' };
  for (const [name, texts] of [['ui', UI], ['prehled', S]]) for (const lang of ['cs', 'de']) test(`${name}, ${lang}: no text breaks them, a planted one does`, async () => {
    assert.deepEqual(await problems(lang, texts[lang]), []);
    const key = Object.keys(texts[lang])[0];
    assert.deepEqual((await problems(lang, { ...texts[lang], [key]: `${texts[lang][key]} ${PLANTED[lang]}` })).map((p) => p.field), [key]);
  });
});

describe('one orange button per screen', () => {
  const change = (n, checks) => ({ ...DEMO.pulpit.approvals[0], number: n, checks });
  const STATES = {
    demo: () => {}, plain: (s) => { delete s.waiting; }, ready: (s) => { delete s.waiting; s.pulpit.approvals = [change(13, { tests: 'ok', review: 'ok' }), change(14, { tests: 'ok', review: 'ok' })]; },
    failed: (s) => { delete s.waiting; s.pulpit.approvals = [change(13, { tests: 'fail' })]; }, running: (s) => { delete s.waiting; s.pulpit.approvals = [change(13, { tests: 'pending' })]; },
    broken: (s) => { s.pulpit.failure = { url: 'https://github.com/acme/demo/issues/50' }; }, calm: (s) => { delete s.waiting; s.pulpit.approvals = []; s.pulpit.rules = []; s.items = []; }, old: (s) => { delete s.pulpit; },
  };
  test('every screen of the sample data in every state and language; none when a check failed or still runs', () => {
    for (const [name, make] of Object.entries(STATES)) for (const lang of UI.LANGS) {
      const s = copy(); make(s);
      const screens = R.render(s, lang).split('<section id="screen-').slice(1);
      assert.equal(screens.length, 9);
      for (const html of screens) assert.ok(orange(html) <= 1, `${name} ${lang} ${html.slice(0, 12)}`);
      assert.equal(orange(screens[0]), ['failed', 'running', 'old'].includes(name) ? 0 : 1, `${name} ${lang}`);
    }
  });
});

let chromium;
try { ({ chromium } = require('playwright')); } catch { /* skipped below */ }
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };

/** Runs in the page: what is wrong with the screen that is shown. */
function inspect() {
  const wrong = [], shown = (el) => el.getBoundingClientRect().height > 0;
  if (document.documentElement.scrollWidth > innerWidth) wrong.push('wider than the window');
  for (const el of [...document.querySelectorAll('.btn, main input')].filter(shown)) {
    const css = getComputedStyle(el), { height } = el.getBoundingClientRect();
    const text = document.createRange(); text.selectNodeContents(el);
    const wrapped = text.getBoundingClientRect().height > 30; // a long label on a narrow phone takes two lines
    if (css.borderRadius !== '8px' || (wrapped ? height < 44 : Math.abs(height - 44) > 0.1)) wrong.push(`${el.textContent || el.id}: ${height} px, ${css.borderRadius}`);
  }
  if ([...document.querySelectorAll('.btn.main')].filter(shown).length > 1) wrong.push('two orange buttons');
  const logos = [...document.querySelectorAll('.brand img')].filter(shown);
  if (logos.length !== 1 || logos[0].getBoundingClientRect().height !== 36 || !logos[0].naturalWidth) wrong.push('the logo');
  return wrong;
}

describe('the look of the overview, in a browser', { skip: !chromium && 'no Playwright on this machine' }, () => {
  let browser, server, dir, base;
  before(async () => {
    dir = mkdtempSync(join(tmpdir(), 'overview-look-')); copyUi(dir);
    server = createServer((req, res) => {
      const { pathname } = new URL(req.url, 'http://x'), file = pathname === '/' ? '/index.html' : pathname;
      try { const body = readFileSync(join(dir, file)); res.writeHead(200, { 'Content-Type': MIME[extname(file)] ?? 'text/plain' }).end(body); } catch { res.writeHead(404).end(); }
    });
    await new Promise((ok) => { server.listen(0, '127.0.0.1', ok); });
    base = `http://127.0.0.1:${server.address().port}/?demo=1`;
    browser = await chromium.launch({ args: ['--no-proxy-server'] });
  });
  after(async () => { await browser?.close(); server?.close(); if (dir) rmSync(dir, { recursive: true, force: true }); });

  for (const lang of UI.LANGS) test(`${lang}: 320 to 1280 px, nothing sticks out, a button and a field are 44 px high; the menu is on the left only over 860 px`, async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    ctx.setDefaultTimeout(10_000);
    await ctx.addInitScript((l) => { window.localStorage.setItem('teamwain.lang', l); }, lang);
    const page = await ctx.newPage();
    await page.goto(base); await page.waitForSelector('#need');
    await page.evaluate(() => document.querySelectorAll('details').forEach((d) => { d.open = true; }));
    for (const width of [320, 390, 820, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      for (const screen of ['desk', 'ideas', 'done', 'settings', 'help', 'guide', 'checklist', 'now', 'secret']) {
        await page.evaluate((id) => { window.location.hash = id; }, screen);
        await page.waitForSelector(`#screen-${screen}:not([hidden])`);
        assert.deepEqual(await page.evaluate(inspect), [], `${width} ${screen}`);
      }
      assert.equal(await page.evaluate(() => document.querySelector('.side').getBoundingClientRect().width < innerWidth), width > 860, `${width}: the menu`);
    }
    await ctx.close();
  });
  test('the outline is 3 px and dark, light in the dark look, where the logo is the one for the night', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await ctx.newPage();
    await page.goto(base); await page.waitForSelector('#need');
    const outline = () => page.evaluate(() => { const c = getComputedStyle(document.activeElement); return `${c.outlineWidth} ${c.outlineStyle} ${c.outlineColor}`; });
    const logo = () => page.evaluate(() => [...document.querySelectorAll('.brand img')].filter((i) => i.offsetHeight).map((i) => i.getAttribute('src')));
    await page.keyboard.press('Tab');
    assert.equal(await outline(), '3px solid rgb(11, 34, 54)'); assert.deepEqual(await logo(), ['brand/logo.svg']);
    await page.focus('#look'); await page.keyboard.press('Enter');
    assert.equal(await outline(), '3px solid rgb(237, 243, 246)'); assert.deepEqual(await logo(), ['brand/logo-night.svg']);
    await ctx.close();
  });
});
