// T73f (#844): the whole way in a REAL browser with a made-up server and GitHub: "I already have a file" -> the installation ends the sign-in -> one tap to sign in -> the file -> the idea is in the project.
// Runs where Playwright is on the machine (as soubor-browser.test.mjs), otherwise it is skipped and says so.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { json, stepsCfg } from './helpers.mjs';
import { comeBack } from './three-steps-harness.mjs';
import { catalogOf } from '../file-page.mjs';
import { stageWizard } from '../stage.mjs';

let chromium;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* skipped below */ }
const cs = catalogOf('cs');
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const IDEA = 'Hlídat zásoby ve skladu';
const FILE = { name: 'sklad.csv', mimeType: 'text/csv', buffer: Buffer.from('Položka;Počet\nŠroub;5\nMatka;7\n') };

describe('from "I already have a file" to the AI, in a browser', { skip: !chromium && 'no Playwright on this machine' }, () => {
  let browser, server, dir, base, back;
  /** Our server: the last answer of `progress` ends the sign-in, exactly as worker/src/projects.mjs does. */
  function api(req, res, path, body) {
    const say = (status, data) => { res.writeHead(status, { 'Content-Type': 'application/json' }).end(data === undefined ? '' : JSON.stringify(data)); };
    back.bodies.push(`${req.method} ${path} ${body}`);
    if (path === '/api/login') { res.writeHead(302, { Location: '/#code=one-time' }).end(); return; }
    if (path === '/api/session') { back.signedIn = true; say(200, { token: 'signed-session' }); return; }
    if (!back.signedIn) { say(401, { error: 'unauthorized' }); return; }
    if (back.taken) { say(403, { error: 'not-invited' }); return; }
    if (path === '/api/me') say(200, { login: 'jana' });
    else if (path.endsWith('/lookup')) say(200, { exists: true, fromTemplate: true, appInstalled: true, scope: 'selected', installationId: 7, private: back.private !== false, installed: back.installed, aiConnected: back.installed && back.ai });
    else if (path === '/api/projects') say(201, { url: 'https://github.com/jana/sklad/issues/1' });
    else if (path.endsWith('/progress')) { back.installed = true; back.signedIn = false; say(200, { steps: ['repo', 'issue', 'install', 'ai'].map((id) => ({ id, state: 'done' })), pulpitUrl: 'https://jana.github.io/sklad/' }); }
    else if (req.method === 'DELETE') { back.given += 1; res.writeHead(204).end(); }
    else say(201, { token: 'lent-access' });
  }
  before(async () => {
    dir = mkdtempSync(join(tmpdir(), 'wiz-add-'));
    stageWizard(dir);
    server = createServer((req, res) => {
      const path = new URL(req.url, 'http://x').pathname, chunks = [];
      req.on('data', (c) => chunks.push(c)).on('end', () => {
        if (path.startsWith('/api/')) { api(req, res, path, Buffer.concat(chunks).toString()); return; }
        const file = path === '/' ? 'index.html' : path.slice(1);
        if (file === 'config.json') { res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ...stepsCfg(), backendUrl: '', pollMs: 50, hours: true, handover: back.on })); return; }
        try { const text = readFileSync(join(dir, file)); res.writeHead(200, { 'Content-Type': MIME[extname(file)] ?? 'text/plain' }).end(text); } catch { res.writeHead(404).end(); }
      });
    });
    await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
    base = `http://127.0.0.1:${server.address().port}/`;
    browser = await chromium.launch();
  });
  after(async () => { await browser?.close(); server?.close(); if (dir) rmSync(dir, { recursive: true, force: true }); });

  /** The wizard of a signed-in person on the step "project"; `issues` = what reached GitHub. */
  async function open(o = {}) {
    back = { signedIn: true, installed: false, on: true, given: 0, bodies: [], ai: true, github: [], ...o };
    const ctx = await browser.newContext({ locale: 'cs-CZ', timezoneId: 'Europe/Prague', ...o.context });
    ctx.setDefaultTimeout(10_000);
    const issues = [];
    await ctx.route(/^https:/, (route) => {
      const r = route.request();
      if (!r.url().startsWith('https://api.github.com/')) return route.fulfill({ status: 200, body: '' });
      const bad = r.method() === 'POST' && back.github.shift();
      if (bad) return route.fulfill({ status: bad, headers: { 'Access-Control-Allow-Origin': '*' }, body: '{}' });
      if (r.method() === 'POST') issues.push({ url: r.url(), ...r.postDataJSON() });
      return route.fulfill({ status: r.method() === 'OPTIONS' ? 204 : 201, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Content-Type': 'application/json' }, body: r.method() === 'GET' ? JSON.stringify(issues) : '{}' });
    });
    const page = await ctx.newPage();
    if (back.installed) await page.addInitScript(() => { window.name = 'back'; }); // the person came back to a finished project
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    if (!o.empty) await page.addInitScript(() => { if (window === window.top && !sessionStorage.length) { sessionStorage.setItem('teamwain.wizard.session', 'signed-session'); sessionStorage.setItem('teamwain.wizard.draft', JSON.stringify({ screen: 'project', projectName: 'sklad', returning: window.name === 'back' })); } });
    await page.goto(base);
    return { ctx, page, issues, errors };
  }
  const press = (page, action) => page.click(`[data-action="${action}"]:not([disabled])`);

  test('the first task is not made, the sign-in comes before the file, and the text goes only to GitHub', async () => {
    const { ctx, page, issues, errors } = await open();
    await page.fill('#f-description', IDEA);
    await page.evaluate(() => { const k = 'teamwain.wizard.draft', d = JSON.parse(sessionStorage.getItem(k)); sessionStorage.setItem(k, JSON.stringify({ ...d, hasFile: true })); }); // a draft of the wizard before T100c: the file was only promised
    await page.reload();
    assert.equal(await page.inputValue('#f-description'), IDEA, 'nothing is lost');
    await page.waitForFunction((t) => document.getElementById('app').textContent.includes(t), cs['build.file.lost']);
    await press(page, 'next'); await press(page, 'switch-owner');
    await press(page, 'next');
    await page.waitForSelector('[data-action="add-file"].btn.main');
    const start = back.bodies.find((b) => b.startsWith('POST /api/projects '));
    assert.match(start, /"aiWindow":"always"/);
    assert.ok(start && !start.includes('firstWin') && !start.includes(IDEA), 'the AI gets no first task');
    await press(page, 'add-file');
    await page.waitForSelector('#screen-file [data-action="login"]');
    assert.equal(await page.locator('iframe').count(), 0, 'no file before the sign-in');
    await page.click('[data-action="login"]');
    const frame = await (await page.waitForSelector('#screen-file iframe')).contentFrame();
    await frame.setInputFiles('#file', FILE);
    await frame.waitForSelector('#send');
    assert.ok((await frame.textContent('#preview')).includes(IDEA), 'the sentence of the idea is there');
    for (const box of await frame.locator('#approval input[type=checkbox]').all()) await box.check();
    await page.evaluate(() => { window.dispatchEvent(new Event('focus')); document.dispatchEvent(new Event('visibilitychange')); });
    assert.equal(await page.isDisabled('[data-lang-select]'), true, 'nothing throws the file away');
    await frame.click('#send');
    await page.waitForFunction((t) => document.body.textContent.includes(t), cs['handover.done']);
    assert.equal(issues.length, 1);
    assert.equal(issues[0].url, 'https://api.github.com/repos/jana/sklad/issues');
    assert.ok(issues[0].body.includes(IDEA) && issues[0].body.includes(cs['handover.data']));
    assert.equal(back.given, 1, 'the access was given back');
    assert.ok(!back.bodies.some((b) => /Položka|Popis|Šroub/.test(b)), 'our server never saw the text');
    assert.doesNotMatch(await page.evaluate(() => JSON.stringify([{ ...sessionStorage }, { ...localStorage }])), /Položka|Šroub|sklad\.csv|lent-access/, 'nothing of the file is stored');
    assert.deepEqual(errors, []);
    await ctx.close();
  });

  test('T92v: the invitation is taken back while a file is open: the page closes, the file goes nowhere and nothing brings it back', async () => {
    const { ctx, page, issues, errors } = await open({ installed: true });
    await press(page, 'add-file');
    const frame = await (await page.waitForSelector('#screen-file iframe')).contentFrame();
    await frame.setInputFiles('#file', FILE); await frame.waitForSelector('#send');
    for (const box of await frame.locator('#approval input[type=checkbox]').all()) await box.check();
    back.taken = true; await frame.click('#send');
    await page.waitForSelector('#screen-gate');
    assert.equal(await page.locator('iframe').count(), 0); await page.waitForTimeout(300);
    assert.equal(await page.locator('#screen-gate').count(), 1); assert.deepEqual([issues, errors], [[], []]);
    await ctx.close();
  });

  test('a person who came back later writes a wish in the wizard; it is not labelled as data of a file', async () => {
    const { ctx, page, issues, errors } = await open({ installed: true });
    await press(page, 'open-named'); await page.waitForSelector('#screen-building'); // T261: first what waits in the project
    await press(page, 'add-wish');
    await page.fill('#wish', 'Přidej tisk seznamu');
    await page.click('#add-box button.btn.main');
    await page.waitForFunction((t) => document.body.textContent.includes(t), cs['handover.when.usual']);
    assert.equal(issues.length, 1);
    assert.equal(issues[0].title, cs['handover.title.wish']);
    assert.ok(issues[0].body.includes('Přidej tisk seznamu') && !issues[0].body.includes(cs['handover.data']));
    await press(page, 'back');
    await page.waitForSelector('#screen-building [data-action="add-wish"]');
    assert.ok(!back.bodies.some((b) => b.includes('/progress')), 'going back does not end the new sign-in');
    assert.deepEqual(errors, []);
    await ctx.close();
  });

  test('a new tab with nothing stored: the name of a finished project is enough to get to the file, and the text may be sent although the AI is not connected', async () => {
    const { ctx, page, issues, errors } = await open({ empty: true, signedIn: false, installed: true, ai: false });
    await comeBack(page);
    await page.click('[data-action="login"]');
    await page.locator('#f-repoName').pressSequentially('sklad');
    await page.waitForSelector('#screen-project [data-action="open-named"].btn.main'); // the AI may not be connected yet: opening the project finds out and leads there, the file stays at hand, a new wish does not (T261)
    assert.equal(await page.locator('#screen-project').locator('[data-action="add-wish"], [data-action="next"]').count(), 0);
    assert.equal(await page.inputValue('#f-repoName'), 'sklad');
    assert.ok(!(await page.textContent('#app')).includes(cs['project.name.hint']), 'T248: nobody suggested the name the person has just typed');
    assert.equal(await page.getAttribute('#f-repoName', 'aria-describedby'), null);
    await page.waitForSelector('#screen-project [data-action="add-file"].btn:not(.main)');
    await press(page, 'add-file');
    const frame = await (await page.waitForSelector('#screen-file iframe')).contentFrame(); await frame.setInputFiles('#file', FILE); await frame.waitForSelector('#send');
    for (const box of await frame.locator('#approval input[type=checkbox]').all()) await box.check();
    await frame.click('#send');
    await page.waitForFunction((t) => document.body.textContent.includes(t), cs['handover.done.later']);
    assert.ok(!(await page.textContent('body')).includes(cs['handover.done']));
    assert.equal(issues.length, 1);
    assert.deepEqual(errors, []);
    await ctx.close();
  });

  test('on a phone: the sentence in the frame is whole and "Try again" is on the screen without a search', async () => {
    const { ctx, page, issues } = await open({ installed: true, github: [500], context: { viewport: { width: 375, height: 667 } } });
    await press(page, 'add-file');
    const frame = await (await page.waitForSelector('#screen-file iframe')).contentFrame();
    await frame.setInputFiles('#file', FILE);
    await frame.waitForSelector('#send');
    for (const box of await frame.locator('#approval input[type=checkbox]').all()) await box.check();
    await frame.click('#send');
    const again = page.getByRole('button', { name: cs['handover.retry'] });
    await again.waitFor();
    const inView = (el) => { const r = el.getBoundingClientRect(); return r.height > 0 && r.top >= 0 && r.bottom <= window.innerHeight; };
    assert.equal(await again.evaluate(inView), true, 'try again');
    assert.equal(await page.locator('#add-box [role="alert"]').evaluate(inView), true, 'what went wrong');
    assert.equal(await frame.locator('#sent').evaluate(inView), true, 'the sentence in the frame');
    const [line, height] = [await frame.locator('#sent').boundingBox(), page.viewportSize().height];
    assert.ok(line.y >= 0 && line.y + line.height <= height, 'and it is on the screen of the phone');
    await again.click();
    await page.waitForFunction((t) => document.body.textContent.includes(t), cs['handover.done']);
    assert.equal(issues.length, 1);
    assert.equal(await page.locator('#add-box [role="status"]').evaluate(inView), true, 'done');
    await ctx.close();
  });

  test('switched off: no trace of it on the build screen', async () => {
    const { ctx, page } = await open({ on: false });
    await page.waitForSelector('#f-description');
    assert.equal(await page.locator('#file-box, iframe').count(), 0);
    await ctx.close();
  });
});
