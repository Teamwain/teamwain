// T73e (#842): the page for a file in a REAL browser: nothing is sent, it works without a network, the frame sees nothing of the wizard and hands over only what was approved. All people are made up.
// The repository has no browser of its own: with Playwright on the machine (`node -e "require('playwright')"`) the tests run, otherwise they are skipped and say so.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { json, wiz } from './helpers.mjs';
import { stageWizard } from '../stage.mjs';
import { catalogOf, FILE_PAGES, fileCsp } from '../file-page.mjs';
import { say } from '#core/intake/xlsx/texts.mjs';
import { workbook, vbaProject } from '../../../core/intake/__tests__/build.mjs';

let chromium;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* skipped below */ }
const cs = catalogOf('cs');
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const SECRET = 'session-of-the-wizard';
const HIDDEN = ['Jana Nováková', 'Nováková', 'Zelenka', '48200', 'OdmenaNovakova', 'Mzdy_Novakova'];
const FILE = {
  name: 'Mzdy_Novakova.xlsm', mimeType: 'application/octet-stream',
  buffer: Buffer.from(workbook({
    sheets: [{ name: 'Jana Nováková', rows: [['Jméno', 'Zelenka', 'Datum'], ['Jana Nováková', 48200, 3], ['Petr Malý', 7777, { f: 'B2*48200' }]] }, { name: 'Přehled dat', rows: [['x']] }],
    vba: vbaProject({ ModulTicha: 'Sub OdmenaNovakova()\nRange("A1").Value = 1\nEnd Sub\n' }),
  })),
};

describe('the page for a file in a browser', { skip: !chromium && 'no Playwright on this machine' }, () => {
  let browser, server, dir, base, requests;
  /** The page of the tab that comes back from Copilot: the wizard shows one sentence and no frame of its own (the first step has one, T100c). */
  const STILL = () => `${base}#copilot=ok`;
  before(async () => {
    dir = mkdtempSync(join(tmpdir(), 'wiz-file-'));
    stageWizard(dir);
    const csp = Object.fromEntries(Object.entries(FILE_PAGES).map(([name, lang]) => [name, fileCsp(lang)]));
    server = createServer((req, res) => {
      const path = new URL(req.url, 'http://x').pathname;
      requests.push(path);
      const file = path === '/' ? 'index.html' : path.slice(1);
      try { res.writeHead(200, { 'Content-Type': MIME[extname(file)] ?? 'text/plain', ...(Object.hasOwn(FILE_PAGES, file) && !req.url.endsWith('?bare') && { 'Content-Security-Policy': `${csp[file]}; frame-ancestors 'self'` }) }).end(readFileSync(join(dir, file))); } catch { res.writeHead(404).end(); }
    });
    requests = [];
    await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
    base = `http://127.0.0.1:${server.address().port}/`;
    browser = await chromium.launch();
  });
  after(async () => { await browser?.close(); server?.close(); if (dir) rmSync(dir, { recursive: true, force: true }); });

  /** The wizard with the frame in it; `sent` = everything that reached the wizard, `approved` = what it accepted. */
  async function open({ context = {}, ...o } = {}) {
    const ctx = await browser.newContext(context);
    const page = await ctx.newPage();
    await page.goto(STILL());
    await page.addScriptTag({ url: 'js/soubor-ram.js' });
    await page.evaluate(([opt, secret]) => {
      sessionStorage.setItem('session', secret);
      window.sent = []; window.approved = [];
      window.addEventListener('message', (e) => window.sent.push(e.data));
      document.getElementById('app').replaceChildren();
      window.WizardFileFrame.mount(document.getElementById('app'), { lang: 'cs', isPublic: false, idea: 'Přehled skladu', title: 'Soubor', onApproved: (a) => window.approved.push(a), ...opt });
    }, [o, SECRET]);
    const frame = await (await page.waitForSelector('iframe')).contentFrame();
    await frame.waitForSelector('#file');
    return { ctx, page, frame };
  }
  const choose = async (frame, file = FILE) => { await frame.setInputFiles('#file', file); await frame.waitForSelector('#send'); };
  const sent = (page) => page.evaluate(() => window.sent);

  test('reading makes no request and works with the network off; the text shown is the text handed over and holds nothing hidden', async () => {
    const { ctx, page, frame } = await open();
    await page.waitForLoadState('networkidle');
    const seen = [];
    page.on('request', (r) => seen.push(r.url()));
    requests = [];
    await ctx.setOffline(true);
    await choose(frame);
    await frame.fill('#use', 'Počítám sklad');
    assert.ok((await frame.textContent('#hidden')).includes('Jana Nováková'), 'the person sees the original');
    assert.deepEqual(await sent(page), [], 'nothing leaves before the button');
    for (const box of await frame.locator('#approval input[type=checkbox]').all()) { assert.equal(await box.isChecked(), false); assert.equal(await frame.isDisabled('#send'), true); await box.check(); }
    const shown = await frame.textContent('#preview');
    await frame.click('#send');
    await page.waitForFunction(() => window.approved.length === 1);
    const [message] = await sent(page);
    assert.equal(message.text, shown);
    assert.match(shown, /Nápad: Přehled skladu\nK čemu soubor používám: Počítám sklad/);
    assert.match(shown, /List 1/);
    for (const text of HIDDEN) assert.ok(!JSON.stringify(await sent(page)).includes(text), text);
    assert.deepEqual(seen, [], 'the browser made no request');
    assert.deepEqual(requests, [], 'the server got none');
    assert.equal(await page.evaluate(() => JSON.stringify([{ ...sessionStorage }, { ...localStorage }]).includes('Počítám sklad')), false, 'nothing is stored');
    await ctx.close();
  });

  test('an empty workbook: a warning stands above the consent, and the person may still decide; a file of 0 bytes is refused with its own sentence', async () => {
    const { ctx, frame } = await open();
    await frame.setInputFiles('#file', { ...FILE, name: 'nic.xlsx', buffer: Buffer.alloc(0) });
    assert.equal(await frame.textContent('[role="alert"]'), say('cs', 'error.empty'));
    await choose(frame, { ...FILE, name: 'prazdny.xlsx', buffer: Buffer.from(workbook({ sheets: [{ name: 'List1', rows: [] }] })) });
    assert.equal(await frame.textContent('#approval [role="alert"]'), cs['file.empty']);
    await frame.fill('#use', 'Nový seznam');
    assert.equal(await frame.locator('#approval [role="alert"]').count(), 1);
    await ctx.close();
  });

  test('a title above the table: the names of the columns are offered hidden, and the preview holds none until the person shows one', async () => {
    const { ctx, frame } = await open();
    await choose(frame, { ...FILE, name: 'sklad.xlsx', buffer: Buffer.from(workbook({ sheets: [{ name: 'Sklad', rows: [['Sklad – hala B'], [], ['Regál', 'Kusů', 'Cena'], ['Beta', 5, 20], ['Gama', 7, 30]] }] })) });
    const offered = await frame.textContent('#hidden'), before = await frame.textContent('#preview');
    assert.ok(offered.includes('Regál') && offered.includes('Kusů'));
    assert.doesNotMatch(offered + before, /Beta|Gama/);
    assert.doesNotMatch(before, /Regál|Kusů|hala/);
    await frame.check('[aria-label*="Regál"]', { force: true }).catch(() => {}); // the page asks first
    await frame.click('#ask-yes');
    assert.match(await frame.textContent('#preview'), /„Regál“ \(text\)/);
    await ctx.close();
  });

  test('a request from the frame fails and the frame cannot read the wizard or any storage', async () => {
    const { ctx, page, frame } = await open();
    requests = [];
    const tries = await frame.evaluate(async (url) => {
      const attempt = async (f) => { try { await f(); return 'allowed'; } catch (e) { return e.name; } };
      return {
        own: await attempt(() => fetch(url, { mode: 'no-cors' })), other: await attempt(() => fetch('https://example.com/', { mode: 'no-cors' })),
        image: await attempt(() => new Promise((ok, no) => { const i = new Image(); i.onload = ok; i.onerror = () => no(new TypeError('blocked')); i.src = `${url}brand/mark.svg`; })),
        parentStorage: await attempt(() => parent.sessionStorage.getItem('session')), parentPage: await attempt(() => parent.document.body), ownStorage: await attempt(() => sessionStorage.length), cookie: await attempt(() => document.cookie),
      };
    }, base);
    assert.deepEqual(tries, { own: 'TypeError', other: 'TypeError', image: 'TypeError', parentStorage: 'SecurityError', parentPage: 'SecurityError', ownStorage: 'SecurityError', cookie: 'SecurityError' });
    assert.deepEqual(requests, []);
    assert.equal(await page.evaluate(() => sessionStorage.getItem('session')), SECRET, 'the wizard itself still reads it');
    await ctx.close();
  });

  test('a message of another window is thrown away; the same one from the frame is taken', async () => {
    const { ctx, page, frame } = await open();
    const message = { type: 'teamwain-file-approved', text: 'x', consent: { at: '2026-12-22T20:00:00.000Z', lang: 'cs', items: [{ topic: 'description', version: 1, text: 'x' }] } };
    await page.evaluate(async (m) => {
      const other = document.createElement('iframe');
      document.body.append(other);
      window.postMessage(m, '*');
      window.dispatchEvent(new MessageEvent('message', { data: m, source: other.contentWindow }));
      await new Promise((r) => setTimeout(r, 100));
    }, message);
    assert.equal((await sent(page)).length, 2, 'both arrived');
    assert.deepEqual(await page.evaluate(() => window.approved), []);
    await frame.evaluate((m) => parent.postMessage(m, '*'), message);
    await page.waitForFunction(() => window.approved.length === 1);
    await ctx.close();
  });

  test('a page of another site gets nothing out of it, even without the header that forbids the frame', async () => {
    const page = await browser.newPage();
    const show = async (from) => {
      await page.goto(from);
      await page.setContent(`<iframe sandbox="allow-scripts" src="${base}soubor.html?bare"></iframe>`, { waitUntil: 'load' });
      await page.evaluate(() => document.querySelector('iframe').contentWindow.postMessage({ type: 'teamwain-file-start', lang: 'cs' }, '*'));
      await page.waitForTimeout(200);
      return (await (await page.$('iframe')).contentFrame()).locator('#file').count();
    };
    assert.equal(await show(`${base}brand/fonts/OFL-figtree.txt`), 1, 'our own site');
    assert.equal(await show(`${base.replace('127.0.0.1', 'localhost')}brand/fonts/OFL-figtree.txt`), 0, 'another one');
    await page.close();
  });

  test('a hidden name: the page asks again, shows it only after "yes", and takes the ticks back', async () => {
    const { ctx, page, frame } = await open({ isPublic: true });
    await choose(frame);
    assert.ok(await frame.isVisible('#consent-public'));
    await frame.check('#consent-public');
    await frame.click('#show-0');
    assert.equal(await frame.isChecked('#show-0'), false);
    assert.equal(await frame.evaluate(() => document.activeElement.id), 'ask-no');
    assert.ok(!(await frame.textContent('#preview')).includes('Jana'));
    await page.keyboard.press('Enter');
    assert.equal(await frame.evaluate(() => document.activeElement.id), 'show-0');
    assert.ok(!(await frame.textContent('#preview')).includes('Jana'), '"keep it hidden" shows nothing');
    await page.keyboard.press('Space');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    assert.ok((await frame.textContent('#preview')).includes('Jana Nováková'));
    assert.equal(await frame.isChecked('#consent-public'), false, 'the text changed, so the consent is asked again');
    await frame.check('#consent-payroll');
    assert.equal(await frame.isDisabled('#send'), true, 'the old tick does not count');
    await frame.uncheck('#show-0');
    assert.ok(!(await frame.textContent('#preview')).includes('Jana'));
    await ctx.close();
  });

  test('dropping a file works; a file we cannot read gets a sentence and the page stays', async () => {
    const { ctx, frame } = await open();
    const drop = (name, text) => frame.evaluate(([n, t]) => { const data = new DataTransfer(); data.items.add(new File([t], n)); document.getElementById('app').dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true })); }, [name, text]);
    await drop('a.xlsx', 'not a workbook');
    assert.match(await frame.textContent('[role=alert]'), /není sešit Excelu/);
    await drop('sklad.csv', 'Jméno;<img src=x onerror=alert(1)>;Diagnóza\nJana Nováková;5;x\n');
    await frame.waitForSelector('#send');
    assert.ok((await frame.textContent('main')).includes(cs['file.unread.none']), 'that nothing was left out is said too');
    assert.equal(await frame.locator('img').count(), 0, 'a text of the file is never HTML');
    assert.ok(await frame.isVisible('#consent-health'), 'the column "Diagnóza" is hidden from the AI, the warning still comes');
    await ctx.close();
  });

  test('a phone of 360 px, light and dark: nothing overflows and everything to press is 44 px high', async () => {
    for (const colorScheme of ['light', 'dark']) {
      const { ctx, page, frame } = await open({ isPublic: true, context: { viewport: { width: 360, height: 740 }, colorScheme } });
      const shoot = async (name) => { if (process.env.SHOTS) await frame.locator('main').screenshot({ path: join(process.env.SHOTS, `${name}-${colorScheme}.png`) }); };
      const small = () => frame.evaluate(() => [...document.querySelectorAll('button, .file-show, .file-consent, .file-drop')].filter((n) => n.getBoundingClientRect().height < 44).map((n) => n.textContent));
      await shoot('pick');
      assert.deepEqual(await small(), []);
      await choose(frame);
      await frame.click('#show-0');
      await shoot('result');
      assert.deepEqual(await small(), []);
      assert.ok(await frame.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'the frame');
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'the wizard');
      assert.equal(await frame.evaluate(() => document.fonts.check('16px Figtree') && [...document.fonts].some((f) => f.status === 'loaded')), true, 'the fonts came with the page');
      await ctx.close();
    }
  });

  test('T73g (#1104): rules of macros on a wide screen and a phone: nothing overflows, the keyboard keeps its place, and only what was sent is in the text', async () => {
    const vba = vbaProject({ Pravidla: `Function SlevaZakaznika(jmeno)\n  ' staly zakaznik ma slevu <b>8+</b>\n  If hotovo >= 8 Then\n    SlevaZakaznika = 0.05\n  End If\nEnd Function\nSub ${'VelmiDlouheJmeno'.repeat(3)}()\n  If cena > 750 Then cena = ${'x + '.repeat(60)}800\nEnd Sub\nSub Tisk()\n  ActiveSheet.PrintOut\nEnd Sub\n` });
    const vml = '<xml><v:shape><v:textbox><div>Spočítat slevu</div></v:textbox><x:ClientData ObjectType="Button"><x:FmlaMacro>[0]!SlevaZakaznika</x:FmlaMacro></x:ClientData></v:shape></xml>';
    const file = { ...FILE, name: 'zakazky.xlsm', buffer: Buffer.from(workbook({ sheets: [{ name: 'Zakázky', rows: [['Kód', 'Cena'], ['a', 1]], vml }], vba })) };
    for (const [width, lang] of [[1280, 'cs'], [390, 'cs'], [390, 'de'], [390, 'fi'], [390, 'ja']]) {
      const { ctx, page, frame } = await open({ lang, context: { viewport: { width, height: 900 }, deviceScaleFactor: 2 } });
      const shoot = async (name) => { if (process.env.SHOTS) await frame.locator('main').screenshot({ path: join(process.env.SHOTS, `rules-${name}-${lang}-${width}.png`) }); };
      const active = () => frame.evaluate(() => document.activeElement.id);
      await choose(frame, file);
      await shoot('closed');
      await frame.click('#rules-open');
      assert.equal(await active(), 'rules-open');
      await frame.click('#look-0');
      assert.ok((await frame.textContent('#rule-text-0')).includes('<b>8+</b>'), 'a text, never HTML');
      await frame.click('#look-1');
      await frame.click('#rule-send-0');
      assert.equal(await active(), 'ask-no');
      await shoot('asking');
      assert.ok(!(await frame.textContent('#preview')).includes('hotovo'));
      await frame.click('#ask-yes');
      assert.equal(await active(), 'rule-send-0');
      await shoot('sent');
      const shown = await frame.textContent('#preview');
      assert.ok(shown.includes('SlevaZakaznika = 0.05') && !shown.includes('750') && !shown.includes('PrintOut'));
      assert.deepEqual(await frame.evaluate(() => [...document.querySelectorAll('button')].filter((n) => n.getBoundingClientRect().height < 44).map((n) => n.textContent)), []);
      assert.ok(await frame.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${lang} ${width}`);
      assert.deepEqual(await sent(page), []);
      await ctx.close();
    }
  });

  test('T89g (#1077): every language has its page under its own policy, and only that one is downloaded', async () => {
    for (const lang of wiz('langs').LANGS) {
      requests.length = 0;
      const { ctx, frame } = await open({ lang });
      assert.deepEqual(requests.filter((p) => p.startsWith('/soubor')), [`/${wiz('soubor-ram').pageOf(lang)}`]);
      assert.equal(await frame.textContent('h2'), catalogOf(lang)['file.title']);
      assert.equal(await frame.evaluate(() => document.documentElement.lang), lang);
      assert.equal(await frame.getByRole('status').textContent(), catalogOf(lang)['file.local']);
      await ctx.close();
    }
    assert.equal(cs['file.local'], 'Čtu je ve vašem počítači, nikam je neposílám.');
  });

  test('T73h (#843): "Hand over to the AI": under the policy of the page the text goes to GitHub only; a failure keeps it on the screen and "try again" makes one issue', async () => {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    const calls = [], blocked = [];
    let fail = true;
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, DELETE', 'Access-Control-Allow-Headers': 'Authorization, Content-Type' }; // what GitHub documents
    page.on('console', (m) => { if (/Content.Security.Policy/i.test(m.text())) blocked.push(m.text()); });
    const answer = (path, f) => page.route(path, (route) => {
      const r = route.request();
      if (r.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
      calls.push({ to: new URL(r.url()).host, method: r.method(), body: r.postData() ?? '' });
      return route.fulfill({ headers: cors, contentType: 'application/json', ...f(r) });
    });
    await answer('https://api.github.com/**', (r) => (r.method() === 'GET' ? { status: 200, body: '[]' } : fail ? { status: 500, body: '{}' } : { status: 201, body: '{"number":1}' }));
    await answer('**/api/projects/**', (r) => (r.method() === 'DELETE' ? { status: 204 } : { status: 201, body: '{"token":"lent-access"}' }));
    await page.goto(STILL());
    for (const name of ['soubor-ram', 'predat']) await page.addScriptTag({ url: `js/${name}.js` });
    await page.evaluate((texts) => {
      const box = document.body.appendChild(document.createElement('div')); // the wizard paints its own screen into #app
      const tr = (k, v) => texts[k].replace(/\{(\w+)\}/g, (m, n) => (v && n in v ? v[n] : m));
      window.WizardHandOver.mount(box, { config: { handover: true }, api: window.WizardApi.createApi({ base: '' }), frame: window.WizardFileFrame, repo: 'jana/sklad', lang: 'cs', isPublic: false, idea: 'Přehled skladu', title: 'Soubor', tr });
    }, cs);
    const frame = await (await page.waitForSelector('iframe')).contentFrame();
    await frame.waitForSelector('#file');
    await choose(frame);
    await frame.fill('#use', 'Počítám sklad');
    for (const box of await frame.locator('#approval input[type=checkbox]').all()) await box.check();
    const shown = await frame.textContent('#preview');
    await frame.click('#send');
    await page.getByText(cs['handover.error']).waitFor();
    assert.equal(await frame.textContent('#preview'), shown);
    fail = false;
    await page.getByRole('button', { name: cs['handover.retry'] }).click();
    await page.getByText(cs['handover.done']).waitFor();
    assert.equal(await page.getByRole('button', { name: cs['handover.retry'] }).isVisible(), false);
    const own = calls.filter((c) => c.to !== 'api.github.com');
    assert.deepEqual(own.map((c) => c.method), ['POST', 'DELETE', 'POST', 'DELETE']);
    assert.ok(own.every((c) => !c.body.includes('sklad')), 'our server never gets the text');
    assert.ok(JSON.parse(calls.filter((c) => c.to === 'api.github.com' && c.method === 'POST').at(-1).body).body.includes('Počítám sklad'));
    for (const text of HIDDEN) assert.ok(!JSON.stringify(calls).includes(text), text);
    assert.deepEqual(blocked, []);
    assert.equal(await page.evaluate(() => JSON.stringify([{ ...sessionStorage }, { ...localStorage }, document.documentElement.outerHTML]).includes('lent-access')), false);
    await ctx.close();
  });
});
