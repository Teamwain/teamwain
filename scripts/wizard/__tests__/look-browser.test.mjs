// T100a (#1116): the look of the wizard in a REAL browser: light on a dark device, the choice that stays, every screen readable in both looks, the sky in every language. Without a browser: sky.test.mjs.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { copyUi } from '#core/ui/stage.mjs';
import { json, wiz } from './helpers.mjs';
import { catalogOf } from '../file-page.mjs';
import { stageWizard } from '../stage.mjs';

let chromium;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* skipped below */ }
const { LANGS } = wiz('langs');
const cat = Object.fromEntries(LANGS.map((l) => [l, catalogOf(l)]));
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const LIGHT = 'rgb(255, 255, 255)', DARK = 'rgb(13, 27, 39)';
const steps = (ai, install = 'done') => ['repo', 'issue', 'install', 'ai'].map((id) => ({ id, state: { ai, install }[id] ?? 'done' }));
const ready = { exists: true, appInstalled: true, scope: 'selected', private: true, installed: true, aiConnected: true, installUrl: 'https://github.com/apps/x' };
const project = (o) => ({ screen: 'project', project: { name: 'plan', ...o } });
/** Every screen of today, with its errors. */
const STATES = [
  { screen: 'build', solo: false }, { screen: 'project', solo: false }, { screen: 'project', solo: false, returning: true, project: { lookup: { exists: false } } }, { screen: 'project', login: null, problem: 'err.denied' }, { screen: 'project', login: null, accountOpen: true }, project({}), project({ waiting: true, lookup: { ...ready, exists: false, appInstalled: false } }), project({ lookup: ready }), { ...project({ lookup: ready }), handover: true },
  project({ waiting: true, lookup: { ...ready, scope: 'all', installationId: 1 } }), project({ failures: 3, reason: 'network' }), project({ expired: true }), project({ lookup: { exists: true, fromTemplate: false } }), { ...project({ name: '-' }), errors: { repoName: 'shape' } },
  { screen: 'build', handover: true, helpOpen: true, examplesOpen: true, refineOpen: true, errors: { description: 'empty' } }, { screen: 'build', advisorError: { code: 'x' }, briefNote: 'build.advisor.copyFail' }, { screen: 'build', advisorOk: true },
  { screen: 'ai', itOpen: true, hasServer: 'yes', budgetVis: 'private', budgetPlan: 'pro' }, { screen: 'building', hoursOpen: true, hours: true, ai: { choice: 'claude', window: '8-8' }, progress: { steps: steps('pending') } }, { screen: 'building', problem: 'err.network' }, { screen: 'building', problem: 'err.expired' }, { screen: 'ai', problem: 'err.otherAi' }, { screen: 'building', starting: true },
  { screen: 'ai', itOpen: true, ai: { choice: 'copilot', window: 'day' }, aiSoon: [] }, { screen: 'building', progress: { steps: steps('pending', 'running') } }, { screen: 'building', progress: { steps: steps('running') }, aiSlow: true, checkHelp: 'stopped' }, { screen: 'building', checkHelp: 'check' }, { screen: 'building', aiExpired: true },
  { screen: 'building', claudeOpened: 'plan', aiSlow: true, hoursOpen: true, progress: { steps: steps('running') } }, { screen: 'building', moreOpen: true, project: { lookup: ready }, progress: { steps: steps('done'), pulpitUrl: 'https://jana.github.io/plan/' } }, { screen: 'building', handover: true, hasFile: true, progress: { steps: steps('done') } }, { screen: 'building', ai: { choice: 'copilot', window: 'always' }, progress: { steps: steps('running') } }, { screen: 'building', handover: true, progress: { steps: steps('done'), pulpitUrl: 'https://jana.github.io/plan/' }, issueUrl: 'https://github.com/jana/plan/issues/1' }, { screen: 'building', progress: { steps: steps('pending', 'failed') } },
  { screen: 'file', handover: true, addView: 'public' }, { screen: 'file', handover: true, addView: 'signin' }, { screen: 'wish', handover: true, addView: 'gone' }, { gate: 'only', gateLogin: 'jana' }, { gate: 'bad' }, { gate: 'down' }, { copilotReturn: 'off' },
];

/** Runs in the page: draws one state and says what is wrong with it. */
function inspect([lang, dict, state, cfg]) {
  const M = window.WizardModel, R = window.WizardRender, first = M.initialState(lang);
  document.documentElement.lang = lang;
  const s = { ...first, solo: true, login: 'jana', ai: { choice: 'claude', window: 'day' }, ...state, project: { ...first.project, name: 'plan', ...state.project } };
  document.getElementById('app').innerHTML = R.render(s, dict, { ...cfg, loginUrl: '#', ...(state.aiSoon && { aiSoon: state.aiSoon }) });
  window.WizardSky.paint(document, s, R.makeTr(dict), R.esc);
  const wrong = [];
  const rgb = (c) => c.match(/[\d.]+/g).map(Number);
  const lum = ([r, g, b]) => [r, g, b].map((v) => (v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  const sky = document.querySelector('.sky'), box = sky.getBoundingClientRect();
  const stops = getComputedStyle(sky).backgroundImage.match(/rgb\([^)]*\) [\d.]+%/g).map((t) => { const n = rgb(t); return [n.slice(0, 3), n[3] / 100]; });
  const skyAt = (y) => { const at = Math.min(1, (y - box.top) / box.height), i = Math.max(1, stops.findIndex(([, p]) => p >= at)), [[a, p], [b, q]] = [stops[i - 1], stops[i]]; return a.map((v, k) => v + (b[k] - v) * ((at - p) / (q - p))); };
  const under = (el, y) => { for (let n = el; n; n = n.parentElement) { if (n === sky) return skyAt(y); const c = rgb(getComputedStyle(n).backgroundColor); if (c.length === 3 || c[3] > 0) return c; } return [255, 255, 255]; };
  for (const el of document.querySelectorAll('.sky *, .work *')) {
    if (el.closest('option, [disabled], .sr') || ![...el.childNodes].some((n) => n.nodeType === 3 && n.data.trim())) continue;
    const r = el.getBoundingClientRect(), css = getComputedStyle(el);
    if (!r.width || !r.height) continue;
    const got = ratio(rgb(el.ownerSVGElement ? css.fill : css.color), under(el, r.bottom));
    if (got < (el.closest('.brand, #sky h1') ? 3 : 4.5)) wrong.push(`contrast ${got.toFixed(2)}: ${el.textContent.trim().slice(0, 40)}`);
    if (el.closest('.map')) { const size = parseFloat(css.fontSize) * el.getScreenCTM().a; if (size < 13.95) wrong.push(`${size.toFixed(1)} px: ${el.textContent}`); }
    if (sky.contains(el) && (r.left < box.left || r.right > box.right + 1 || r.bottom > box.bottom)) wrong.push(`out of the sky: ${el.textContent}`);
  }
  for (const el of document.querySelectorAll('.work :is(button, .btn, select, textarea, input[type="text"], summary, .choice, .file-consent)')) { const r = el.getBoundingClientRect(); if (r.width && r.height < 43.9) wrong.push(`${r.height} px high: ${el.id || el.textContent.slice(0, 30)}`); }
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

  test('a device in the dark mode: the wizard and both overviews are light; the switch makes them dark and they stay so after a reload', async () => {
    for (const path of ['?demo=1', 'prehled/', 'ui/?demo=1']) {
      const { ctx, page, errors, ground } = await open(path);
      await page.waitForFunction((word) => document.getElementById('look').textContent === word, cat.cs['look.dark']);
      assert.equal(await ground(), LIGHT, path);
      await page.focus('#look'); await page.keyboard.press('Enter');
      assert.equal(await ground(), DARK, path);
      assert.equal(await page.getAttribute('#look', 'aria-pressed'), 'true');
      await page.reload();
      assert.equal(await ground(), DARK, `${path} after a reload`);
      assert.equal(await page.getAttribute('#look', 'aria-pressed'), 'true');
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.getElementById('look').getBoundingClientRect().height >= 44));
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
    await page.click('#look');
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
    await page.click('#look');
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
    const { ctx, page, errors } = await open();
    await page.fill('#f-description', 'Sklad'); await page.click('#owner-switch');
    await page.click('[data-action="next"]');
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
        assert.deepEqual(await page.evaluate(inspect, ['cs', cat.cs, state, json('wizard/config.json')]), [], `${look} ${i} ${JSON.stringify(state)}`);
        if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `look-${width}-${look}-${String(i).padStart(2, '0')}.png`), fullPage: true });
      }
      await page.click('#look');
    }
    await ctx.close();
  });
  test('the sky in every language: nothing is cut off, the sentence is in the font of the brand', async () => {
    const { ctx, page } = await open();
    await page.waitForSelector('#screen-build');
    assert.ok(await page.evaluate(() => document.fonts.ready.then(() => [...document.fonts].some((f) => f.family === 'Grenze' && f.status === 'loaded'))));
    for (const [width, height] of [[1280, 800], [861, 700], [981, 800], [1101, 800], [1201, 800], [1280, 640], [390, 800]]) {
      await page.setViewportSize({ width, height });
      for (const l of LANGS) for (const state of [{ screen: 'build' }, { screen: 'project' }, { screen: 'ai' }, { screen: 'building', progress: { steps: steps('done') } }]) {
        assert.deepEqual(await page.evaluate(inspect, [l, cat[l], state, json('wizard/config.json')]), [], `${width}x${height} ${l} ${state.screen}`);
      }
    }
    await ctx.close();
  });
});
