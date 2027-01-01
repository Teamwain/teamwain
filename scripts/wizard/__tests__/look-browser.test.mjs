// T100a (#1116): the look of the wizard in a REAL browser: light on a dark device, the choice that stays, every screen readable in both looks, the sky in every language. Without a browser: sky.test.mjs.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { copyUi } from '#core/ui/stage.mjs';
import { json, wiz, stepsCfg, toTab } from './helpers.mjs';
import { STATES, steps } from './look-states.mjs';
import { catalogOf } from '../file-page.mjs';
import { stageWizard } from '../stage.mjs';

let chromium;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* skipped below */ }
const { LANGS } = wiz('langs');
const cat = Object.fromEntries(LANGS.map((l) => [l, catalogOf(l)]));
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const LIGHT = 'rgb(255, 255, 255)', DARK = 'rgb(13, 27, 39)';
/** Runs in the page: draws one state (`null` = nothing, the page as it is) and says what is wrong with it. */
function inspect([lang, dict, state, cfg]) {
  const M = window.WizardModel, R = window.WizardRender, first = M.initialState(lang);
  if (state) {
    document.documentElement.lang = lang;
    const s = { ...first, solo: true, login: 'jana', ai: { choice: 'claude', window: 'day' }, ...state, project: { ...first.project, name: 'plan', ...state.project } };
    document.getElementById('app').innerHTML = R.render(s, dict, { ...cfg, loginUrl: '#', ...(state.aiSoon && { aiSoon: state.aiSoon }) });
    window.WizardSky.paint(document, s, R.makeTr(dict), R.esc);
  }
  const wrong = [];
  const rgb = (c) => c.match(/[\d.]+/g).map(Number);
  const lum = ([r, g, b]) => [r, g, b].map((v) => (v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  const under = (el) => { for (let n = el; n; n = n.parentElement) { const c = rgb(getComputedStyle(n).backgroundColor); if (c.length === 3 || c[3] > 0) return c; } return [255, 255, 255]; };
  for (const el of document.querySelectorAll('.bar *, .work *')) {
    if (el.closest('option, [disabled], .sr, .skip') || ![...el.childNodes].some((n) => n.nodeType === 3 && n.data.trim())) continue;
    const r = el.getBoundingClientRect(), css = getComputedStyle(el);
    if (!r.width || !r.height) continue;
    const got = ratio(rgb(el.ownerSVGElement ? css.fill : css.color), under(el));
    if (got < (el.closest('.brand') ? 3 : 4.5)) wrong.push(`contrast ${got.toFixed(2)}: ${el.textContent.trim().slice(0, 40)}`);
  }
  for (const el of document.querySelectorAll('.work :is(button, .btn, select, textarea, input[type="text"], summary, .choice, .file-consent)')) { const r = el.getBoundingClientRect(); if (r.width && r.height < 43.9) wrong.push(`${r.height} px high: ${el.id || el.textContent.slice(0, 30)}`); }
  for (const el of document.querySelectorAll('.work :is(.btn, select, textarea, input[type="text"], input[type="url"], input[type="password"])')) { // T156d: one height, one corner
    const r = el.getBoundingClientRect(), css = getComputedStyle(el);
    if (r.width && (r.height < 51.9 || css.minHeight !== '52px' || css.borderTopLeftRadius !== '8px')) wrong.push(`${r.height} px high, corner ${css.borderTopLeftRadius}: ${el.id || el.textContent.slice(0, 30)}`);
  }
  for (const el of document.querySelectorAll('.work :is(.err, .problem, h2, h3)')) { // T165: a red sentence or a heading does not touch the button or the card under it
    const r = el.getBoundingClientRect(); if (!r.height || !el.checkVisibility()) continue;
    for (const box of document.querySelectorAll('.work :is(.btn, .card, .status)')) { const b = box.getBoundingClientRect(), gap = b.top - r.bottom; if (b.height && box.checkVisibility() && !box.contains(el) && !el.contains(box) && b.left < r.right && b.right > r.left && gap > -r.height && gap < 11.9) wrong.push(`${gap.toFixed(1)} px between "${el.textContent.trim().slice(0, 40)}" and "${box.textContent.trim().slice(0, 30)}"`); }
  }
  if (document.documentElement.scrollWidth > innerWidth) wrong.push(`wider than the window by ${document.documentElement.scrollWidth - innerWidth}`);
  return wrong;
}

describe('the look of the wizard, in a browser', { skip: !chromium && 'no Playwright on this machine' }, () => {
  let browser, server, dir, base;
  before(async () => {
    dir = mkdtempSync(join(tmpdir(), 'wiz-look-'));
    stageWizard(dir); copyUi(join(dir, 'ui'));
    server = createServer((req, res) => {
      const path = new URL(req.url, 'http://x').pathname;
      try { const body = readFileSync(join(dir, path.endsWith('/') ? `${path}index.html` : path)); res.writeHead(200, { 'Content-Type': MIME[extname(path) || '.html'] ?? 'text/plain' }).end(body); } catch { res.writeHead(404).end(); }
    });
    await new Promise((ok) => { server.listen(0, '127.0.0.1', ok); });
    base = `http://127.0.0.1:${server.address().port}/`;
    browser = await chromium.launch({ args: ['--no-proxy-server'] });
  });
  after(async () => { await browser?.close(); server?.close(); if (dir) rmSync(dir, { recursive: true, force: true }); });
  async function open(path = '?demo=1', o = {}) {
    const ctx = await browser.newContext({ colorScheme: 'dark', locale: 'cs-CZ', reducedMotion: 'reduce', viewport: { width: 1280, height: 800 }, ...o });
    ctx.setDefaultTimeout(10_000);
    const page = await ctx.newPage(), errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => { if (/Content Security Policy/.test(m.text())) errors.push(m.text()); });
    await page.goto(base + path);
    return { ctx, page, errors, ground: (f = page) => f.evaluate(() => getComputedStyle(document.body).backgroundColor) };
  }

  /** The switch stands in Settings; where the page is taken apart by the test, the one under it is pressed (the same one, only hidden). */
  const flip = (page) => page.evaluate(() => document.getElementById('look').click());
  const real = async (page) => { if (await page.isVisible('#look')) return '#look'; await toTab(page, 'settings'); return '#side [data-look-switch]'; };

  test('a device in the dark mode: the wizard and both overviews are light; the switch makes them dark and they stay so after a reload', async () => {
    for (const path of ['?demo=1', 'prehled/', 'ui/?demo=1']) {
      const { ctx, page, errors, ground } = await open(path);
      await page.waitForFunction((word) => document.getElementById('look').textContent === word, cat.cs['look.dark']);
      assert.equal(await ground(), LIGHT, path);
      await page.focus(await real(page)); await page.keyboard.press('Enter');
      assert.equal(await ground(), DARK, path);
      assert.equal(await page.getAttribute('#look', 'aria-pressed'), 'true');
      await page.reload();
      assert.equal(await ground(), DARK, `${path} after a reload`);
      assert.equal(await page.getAttribute('#look', 'aria-pressed'), 'true');
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && true)); const at = await real(page); assert.ok(await page.evaluate((x) => document.querySelector(x).getBoundingClientRect().height >= 44, at)); assert.equal(await page.getAttribute(at, 'aria-pressed'), 'true');
      assert.deepEqual(errors, []);
      await ctx.close();
    }
  });
  test('a blocked storage: the wizard works, the switch too', async () => {
    const { ctx, page, errors, ground } = await open('nothing');
    await page.addInitScript(() => { Object.defineProperty(window, 'localStorage', { get() { throw new Error('SecurityError'); } }); });
    await page.goto(`${base}?demo=1`);
    await page.waitForSelector('#screen-build');
    assert.equal(await ground(), LIGHT);
    await page.click(await real(page));
    assert.equal(await ground(), DARK);
    assert.deepEqual(errors, []);
    await ctx.close();
  });
  test('the page for a file is light, follows the switch of the wizard and keeps the picked file', async () => {
    const { ctx, page, ground } = await open();
    await page.waitForSelector('#screen-build');
    await page.evaluate(() => { document.getElementById('app').replaceChildren(); window.WizardFileFrame.mount(document.getElementById('app'), { lang: 'cs', isPublic: false, idea: 'Sklad', title: 'Soubor', onApproved() {} }); });
    const frame = await (await page.waitForSelector('iframe')).contentFrame();
    await frame.setInputFiles('#file', { name: 'sklad.csv', mimeType: 'text/csv', buffer: Buffer.from('Kód;Cena\na;1\n') });
    await frame.waitForSelector('#send');
    assert.equal(await ground(frame), LIGHT);
    await flip(page);
    await frame.waitForSelector('html[data-theme="dark"]');
    assert.equal(await ground(frame), DARK);
    assert.equal(await frame.locator('#send').count(), 1, 'the file is still there');
    await page.reload(); // the dark look is remembered: a frame opened from now on has to be told, nobody presses the switch again
    await page.waitForSelector('#screen-build');
    await page.evaluate(() => { document.getElementById('app').replaceChildren(); window.WizardFileFrame.mount(document.getElementById('app'), { lang: 'cs', isPublic: false, idea: 'Sklad', title: 'Soubor', onApproved() {} }); });
    const again = await (await page.waitForSelector('iframe')).contentFrame();
    await again.waitForSelector('html[data-theme="dark"]');
    assert.equal(await ground(again), DARK);
    await ctx.close();
  });
  test('typing the name of the project: a repaint under the cursor loses nothing', async () => {
    const { ctx, page, errors } = await open(); await ctx.route('**/config.json', (r) => r.fulfill({ json: stepsCfg() })); await page.reload(); // with the published config the project is made at once
    await page.fill('#f-description', 'Sklad'); await page.click('[data-action="next"]'); await page.click('#owner-switch');
    await page.waitForSelector('[data-action="make-project"]'); await page.click('#project-name > summary');
    await page.fill('#f-repoName', '');
    await page.keyboard.type('zakazky');
    await page.waitForTimeout(700); // the check of the name repaints the page
    assert.equal(await page.inputValue('#f-repoName'), 'zakazky');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'f-repoName');
    assert.deepEqual(errors, []);
    await ctx.close();
  });
  for (const width of [1280, 390]) test(`${width} px, light and dark: every screen is readable, fits, and everything to press is 44 px high`, async () => {
    const { ctx, page } = await open('?demo=1', { viewport: { width, height: 800 } });
    await page.waitForSelector('#screen-build');
    for (const look of ['light', 'dark']) {
      for (const [i, state] of STATES.entries()) {
        assert.deepEqual(await page.evaluate(inspect, ['cs', cat.cs, state, stepsCfg()]), [], `${look} ${i} ${JSON.stringify(state)}`);
        if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `look-${width}-${look}-${String(i).padStart(2, '0')}.png`), fullPage: true });
      }
      await toTab(page, 'apps'); await page.waitForSelector('.app-card.fresh'); assert.deepEqual(await page.evaluate(inspect, ['cs', cat.cs, null, {}]), [], `${look} the gallery`);
      await toTab(page, 'settings');
      for (const part of ['basic', 'ai', 'server', 'firm', 'data', 'safety', 'extras']) {
        if (!await page.isVisible(`#set-${part}`)) await page.click('.set-back');
        await page.click(`#set-${part}`); await page.evaluate(() => document.querySelectorAll('#side details').forEach((d) => { d.open = true; }));
        assert.deepEqual(await page.evaluate(inspect, ['cs', cat.cs, null, {}]), [], `${look} settings ${part}`);
      }
      await flip(page); await toTab(page, 'create');
    }
    await ctx.close();
  });
  test('the outline: 3 px, dark on light and light on dark, on a button, a field, a tab and a card', async () => {
    const { ctx, page } = await open();
    await page.waitForSelector('#screen-build'); await page.click('#build-help > summary');
    for (const colour of ['rgb(11, 34, 54)', 'rgb(237, 243, 246)']) {
      await page.focus('#f-description');
      const seen = new Set();
      for (let i = 0; i < 12; i += 1) {
        const [kind, outline] = await page.evaluate(() => { const el = document.activeElement, box = el.closest('.choice') ?? el, c = getComputedStyle(box); return [el === document.body ? 'body' : box.className.split(' ')[0] || el.localName, `${c.outlineWidth} ${c.outlineStyle} ${c.outlineColor}`]; });
        if (kind !== 'body' && !kind.startsWith('file-frame')) { seen.add(kind); assert.equal(outline, `3px solid ${kind === 'tab' ? 'rgb(241, 247, 249)' : colour}`, kind); }
        await page.keyboard.press('Tab');
      }
      assert.ok(seen.has('btn') && seen.has('textarea') && seen.has('card'), [...seen].join());
      await flip(page);
    }
    await ctx.close();
  });
  for (const width of [320, 390, 1280]) test(`${width} px, every state in every language: nothing is wider than the window`, async () => {
    const { ctx, page } = await open('?demo=1', { viewport: { width, height: 800 } });
    await page.waitForSelector('#screen-build');
    for (const l of LANGS) assert.deepEqual(await page.evaluate(([lang, dict, states, cfg]) => {
      const M = window.WizardModel, R = window.WizardRender, first = M.initialState(lang);
      document.documentElement.lang = lang;
      return states.flatMap((state, i) => {
        const s = { ...first, solo: true, login: 'jana', ai: { choice: 'claude', window: 'day' }, ...state, project: { ...first.project, name: 'plan', ...state.project } };
        document.getElementById('app').innerHTML = R.render(s, dict, { ...cfg, loginUrl: '#', ...(state.aiSoon && { aiSoon: state.aiSoon }) });
        window.WizardSky.paint(document, s, R.makeTr(dict), R.esc);
        const over = document.documentElement.scrollWidth - innerWidth, cut = [...document.querySelectorAll('.work .btn')].filter((b) => b.scrollWidth > b.clientWidth + 1).map((b) => b.textContent.slice(0, 40));
        return over > 0 || cut.length ? [`${i}: ${over} ${cut.join()}`] : [];
      });
    }, [l, cat[l], STATES, stepsCfg()]), [], l);
    await ctx.close();
  });
});
