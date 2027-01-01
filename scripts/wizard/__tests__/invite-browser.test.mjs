// T92p (#1044): from the link of the invitation to the first step of the wizard, in a REAL browser with a made-up server. Runs where Playwright is on the machine, otherwise it is skipped and says so.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { json, wiz, stepsCfg, tongue } from './helpers.mjs';
import { catalogOf } from '../file-page.mjs';
import { stageWizard } from '../stage.mjs';

let chromium;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* skipped below */ }
const { LANGS } = wiz('langs');
const cs = catalogOf('cs');
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const CODE = 'Zq7-'.repeat(10) + 'abc', IDEA = 'Plán & dovolených #1';
const LINK = `#i=${CODE}&idea=${encodeURIComponent(IDEA)}`;
const LOOK = { exists: true, fromTemplate: true, appInstalled: true, scope: 'selected', installationId: 7, private: true };

describe('an invitation in the wizard, in a browser', { skip: !chromium && 'no Playwright on this machine' }, () => {
  let browser, server, dir, base, back, seen;
  /** `back.invites`: undefined = a server without invitations, else true | false for this account; `back.answer` = [status, body] of /api/invite; `back.held` = refusals that wait for the test. */
  function api(req, res, path, body) {
    const say = (status, data) => { res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(data)); };
    if (path === '/api/logout') { if (body !== '{}') { say(415, { error: 'content-type' }); return; } back.out = req.headers.authorization; if (back.mute === 'silent') return; if (back.mute) res.destroy(); else res.writeHead(204).end(); return; }
    if (path === '/api/login') { if (back.next !== undefined) back.invites = back.next; res.writeHead(302, { Location: '/#code=one-time' }).end(); return; }
    if (path === '/api/session') { say(200, { token: 'signed-session' }); return; }
    if (path === '/api/me') { say(200, { login: 'jana', ...(back.invites === undefined ? {} : { invited: back.invites }) }); return; }
    if (path === '/api/invite') { back.codes.push(JSON.parse(body).code); if (back.answer[0] === 200) back.invites = true; say(...back.answer); return; }
    if (back.invites === false) { const no = () => say(403, { error: 'not-invited' }); if (back.held) back.held.push(no); else no(); return; }
    if (path.endsWith('/progress')) say(200, { steps: ['repo', 'issue', 'install', 'ai'].map((id) => ({ id, state: 'done' })), pulpitUrl: '' });
    else say(200, back.look);
  }
  before(async () => {
    dir = mkdtempSync(join(tmpdir(), 'wiz-invite-'));
    stageWizard(dir);
    server = createServer((req, res) => {
      const path = new URL(req.url, 'http://x').pathname, chunks = [];
      req.on('data', (c) => chunks.push(c)).on('end', () => {
        const body = Buffer.concat(chunks).toString();
        seen.push(`${req.method} ${req.url} ${JSON.stringify(req.headers)} ${path === '/api/invite' ? '' : body}`);
        if (path.startsWith('/api/')) { api(req, res, path, body); return; }
        const file = path === '/' ? 'index.html' : path.slice(1);
        if (file === 'config.json') { res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ...stepsCfg(), backendUrl: '', pollMs: 50 })); return; }
        try { const text = readFileSync(join(dir, file)); res.writeHead(200, { 'Content-Type': MIME[extname(file)] ?? 'text/plain' }).end(text); } catch { res.writeHead(404).end(); }
      });
    });
    await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
    base = `http://127.0.0.1:${server.address().port}/`;
    browser = await chromium.launch({ args: ['--no-proxy-server'] });
  });
  after(async () => { await browser?.close(); server?.close(); if (dir) rmSync(dir, { recursive: true, force: true }); });

  async function open(hash = '', o = {}) {
    back = { invites: false, answer: [200, { invited: true }], codes: [], look: LOOK, ...o };
    seen = [];
    const ctx = await browser.newContext({ locale: 'cs-CZ', timezoneId: 'Europe/Prague', reducedMotion: 'reduce', ...o.context });
    ctx.setDefaultTimeout(10_000);
    await ctx.route((url) => !url.href.startsWith(base), (route) => route.abort());
    const page = await ctx.newPage(), errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(base + hash);
    return { ctx, page, errors };
  }
  /** The first step (the idea of the link is there already, or a sentence of the person), then the sign-in. */
  const signIn = async (page) => { await page.waitForSelector('#f-description'); if (!(await page.inputValue('#f-description'))) await page.fill('#f-description', 'Sklad'); await page.click('[data-action="next"]'); await page.waitForSelector('#screen-project'); if (await page.locator('#owner-switch:not(.quiet)').count()) await page.click('#owner-switch'); await page.click('[data-action="login"]'); };
  const traces = (page) => page.evaluate(() => [location.href, JSON.stringify(history.state), JSON.stringify(localStorage), document.cookie, document.documentElement.outerHTML].join('\n'));

  test('the code leaves the address at once, survives the sign-in on GitHub, goes only to /api/invite and is then forgotten; the idea is in its field', async () => {
    const { ctx, page, errors } = await open(LINK);
    await page.waitForSelector('#f-description');
    assert.equal(await page.inputValue('#f-description'), IDEA);
    assert.equal(await page.textContent('#count'), '1 ze 3');
    assert.equal(page.url(), base);
    assert.equal(await page.evaluate(() => history.length), 2, 'replaced, not added (the first one is the empty tab)');
    assert.ok(!(await traces(page)).includes(CODE));
    await signIn(page);
    await page.waitForSelector('#f-repoName');
    assert.deepEqual(back.codes, [CODE]);
    assert.ok(!seen.some((r) => r.includes(CODE) || r.includes(IDEA) || r.includes(encodeURIComponent(IDEA))), 'no address, header or other body carries the code or the idea (only the suggested name of the project is asked about)');
    assert.ok(!(await traces(page) + await page.evaluate(() => JSON.stringify(sessionStorage))).includes(CODE));
    assert.equal(await page.textContent('#count'), '2 ze 3');
    assert.equal(await page.textContent('#sky h1'), cs['sky.project.big']);
    await page.click('[data-action="back"]');
    assert.equal(await page.inputValue('#f-description'), IDEA);
    assert.deepEqual(errors, []);
    await ctx.close();
  });

  test('no invitation, a refused one, and a server that cannot check it: three different screens, none lets in; the last one can be tried again', async () => {
    for (const [hash, answer, title] of [['', null, 'gate.title'], [LINK, [403, { error: 'invite-invalid' }], 'gate.badTitle']]) {
      const { ctx, page } = await open(hash, { answer });
      await signIn(page);
      await page.waitForSelector('#screen-gate h2');
      assert.equal(await page.textContent('#screen-gate h2'), cs[title]);
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      await page.waitForTimeout(200);
      assert.deepEqual(seen.filter((r) => r.includes('/lookup')), [], 'nothing behind the gate is asked');
      await ctx.close();
    }
    const { ctx, page } = await open(LINK, { answer: [503, { error: 'invites-unavailable' }] });
    await signIn(page);
    await page.waitForSelector('[data-action="retry-gate"]');
    back.answer = [200, { invited: true }];
    await page.click('[data-action="retry-gate"]');
    await page.waitForSelector('#f-repoName');
    assert.deepEqual(back.codes, [CODE, CODE]);
    await ctx.close();
  });

  test('T92v: signed in with the wrong account: the way to another one ends this sign-in and leads into the wizard, also when the server does not answer the sign-out', async () => {
    for (const mute of [false, true]) {
      const { ctx, page } = await open('', { next: undefined, mute });
      await signIn(page);
      await page.waitForSelector('#screen-gate h2'); back.next = true;
      await page.click('[data-action="other-account"]');
      await page.waitForSelector('#f-repoName');
      assert.equal(back.out, 'Bearer signed-session'); assert.ok(seen.some((r) => r.startsWith('GET /api/login?account=other ')));
      assert.equal(await page.locator('#screen-gate').count(), 0);
      await ctx.close();
    }
  });

  test('T92v: a server that is silent about the sign-out: the button is off at once and the person goes on within a few seconds', async () => {
    const { ctx, page } = await open('', { next: undefined, mute: 'silent' });
    await signIn(page);
    await page.waitForSelector('#screen-gate h2'); back.next = true;
    await page.click('[data-action="other-account"]');
    assert.equal(await page.locator('[data-action="other-account"]').isDisabled(), true);
    await page.waitForSelector('#f-repoName'); // the limit of the context is 10 s, the one of other calls 30 s
    assert.equal(seen.filter((r) => r.startsWith('POST /api/logout ')).length, 1);
    await ctx.close();
  });

  test('an invitation taken back in the middle of the work closes the page at once', async () => {
    const { ctx, page } = await open('', { invites: true, look: { ...LOOK, scope: null, appInstalled: false, installUrl: 'https://github.com/apps/x' } });
    await signIn(page);
    await page.fill('#f-repoName', 'plan');
    await page.waitForSelector('[data-action="open-install"]');
    back.invites = false;
    await page.waitForSelector('#screen-gate');
    assert.equal(await page.textContent('#screen-gate h2'), cs['gate.title']);
    await ctx.close();
  });

  test('two answers "not invited" at once: the page still says whose account it is', async () => {
    const { ctx, page } = await open('', { invites: true, look: { ...LOOK, scope: null, appInstalled: false, installUrl: 'https://github.com/apps/x' } });
    await signIn(page);
    await page.fill('#f-repoName', 'plan');
    await page.waitForSelector('[data-action="open-install"]');
    back.held = [];
    back.invites = false;
    await page.waitForTimeout(1100); // the page asks at once after a return to the tab, at most once a second
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    for (let i = 0; i < 100 && back.held.length < 2; i += 1) await page.waitForTimeout(50);
    assert.ok(back.held.length >= 2, `${back.held.length} questions on the way`);
    for (const answer of back.held.splice(0)) answer();
    back.held = undefined;
    await page.waitForSelector('#screen-gate');
    await page.waitForTimeout(200);
    assert.match(await page.textContent('#screen-gate'), /jana/);
    await ctx.close();
  });

  test('a server without invitations: the older wizard, and the code is not sent anywhere', async () => {
    const { ctx, page } = await open(LINK, { invites: undefined });
    await signIn(page);
    await page.waitForSelector('#f-repoName');
    assert.equal(await page.textContent('#screen-project h2'), cs['project.title']);
    assert.deepEqual(back.codes, []);
    assert.ok(!(await page.evaluate(() => JSON.stringify(sessionStorage))).includes(CODE));
    await ctx.close();
  });

  test('390, 760 and 1280 px, all languages: every screen fits and has at most one orange button', async () => {
    const { ctx, page } = await open(LINK);
    await signIn(page);
    await page.waitForSelector('#f-repoName');
    const fits = async (what) => {
      for (const lang of [...LANGS.slice(1), 'en', 'cs']) for (const width of [390, 760, 1280]) {
        await page.setViewportSize({ width, height: 800 });
        await tongue(page, lang);
        await page.waitForFunction((l) => document.documentElement.lang === l, lang);
        const [over, orange] = await page.evaluate(() => [document.documentElement.scrollWidth - innerWidth, document.querySelectorAll('.btn.main:not([disabled])').length]);
        assert.equal(over, 0, `${what} ${lang} ${width}`);
        assert.ok(orange <= 1, `${what}: ${orange} orange`);
      }
      if (process.env.SHOTS) for (const w of [390, 1280]) { await page.setViewportSize({ width: w, height: 800 }); await page.screenshot({ path: join(process.env.SHOTS, `wiz-${what}-${w}.png`) }); }
    };
    await fits('project-empty');
    await page.fill('#f-repoName', 'plan');
    await page.waitForSelector('[data-action="next"]:not([disabled])');
    await fits('project');
    await page.click('[data-action="back"]');
    await fits('idea');
    await page.click('[data-action="next"]');
    await page.click('#screen-project [data-action="next"]');
    await page.waitForSelector('#screen-building .progress li');
    await fits('building');
    back.invites = false;
    await page.reload();
    await page.waitForSelector('#screen-gate');
    await fits('gate');
    await ctx.close();
  });
});
