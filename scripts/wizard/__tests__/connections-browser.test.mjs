// T283 (#1644): the page "Connections" in a REAL browser against a made-up server (three-steps-harness.mjs): there and back without losing anything, by the keyboard, after a reload, in every language and width.
// SHOTS=<folder> saves pictures. Without a browser: connections.test.mjs.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { json, wiz, stepsCfg, tongue, toTab } from './helpers.mjs';
import { catalogOf } from '../file-page.mjs';
import { IDEA, rig, SKIP } from './three-steps-harness.mjs';

const { LANGS } = wiz('langs');
const cs = catalogOf('cs');

describe('the page Connections, in a browser', { skip: SKIP }, () => {
  const { open, pick, says, toClaude, back } = rig();
  const OPEN = '#links-open', BACK = '#links .nav [data-action="links-close"]';
  /** The page is opened from Settings; back there is where the person came from, the step is one tab further. */
  const openLinks = async (page) => { await toTab(page, 'settings'); await page.click(OPEN); };
  const closeLinks = async (page) => { await page.click(BACK); await toTab(page, 'create'); };
  const words = (page) => page.locator('#links .link-state').allTextContents();
  const waitWords = (page, want) => page.waitForFunction((w) => [...document.querySelectorAll('#links .link-state')].map((e) => e.textContent).join() === w, want.map((k) => cs[`links.${k}`]).join());
  /** The page has taken the first answer about the steps: the second question goes out only after it. */
  const stepsKnown = async (page) => { for (let i = 0; i < 160 && back().asked < 2; i += 1) await page.waitForTimeout(50); assert.ok(back().asked >= 2); };
  const finish = async (page) => { back().install = 'done'; back().ai = 'done'; back().connected = true; await says(page, 'building.done.title'); };

  test('no button before the project exists; then on every step, and the way back leads to the same page, place and button', async () => {
    const { ctx, page, errors } = await open({ install: 'running' });
    await page.waitForSelector('#f-description');
    assert.equal(await page.isVisible(OPEN), false);
    await toClaude(ctx, page);
    await stepsKnown(page);
    await toTab(page, 'settings'); await page.waitForSelector(`${OPEN}:not([hidden])`);
    assert.equal(await page.textContent(OPEN), cs['links.title']);
    await page.setViewportSize({ width: 390, height: 420 });
    await page.evaluate(() => window.scrollTo(0, 40));
    const at = await page.evaluate(() => scrollY), under = await page.textContent('#app h2');
    await page.focus(OPEN); await page.evaluate((y) => window.scrollTo(0, y), at); await page.keyboard.press('Enter');
    await page.waitForSelector('#screen-links');
    assert.deepEqual(await page.evaluate(() => [document.activeElement.textContent, scrollY, document.getElementById('app').hidden]), [cs['links.heading'], 0, true]);
    await waitWords(page, ['on', 'off', 'unknown']);
    await page.focus(BACK); await page.keyboard.press('Enter');
    assert.deepEqual(await page.evaluate(() => [document.activeElement.id, scrollY, document.getElementById('links').hidden]), ['links-open', at, true]);
    assert.equal(await page.textContent('#app h2'), under);
    assert.deepEqual(errors, []);
    await ctx.close();
  });

  test('while the page is open no step goes on by itself; on the way back it does', async () => {
    const { ctx, page, errors } = await open({ install: 'running' });
    await toClaude(ctx, page);
    await openLinks(page); await page.waitForSelector('#screen-links');
    await page.waitForTimeout(200); // an answer that was on its way
    const asked = back().asked; await page.waitForTimeout(400);
    assert.equal(back().asked, asked, 'nothing is asked about the step');
    back().install = 'done';
    await closeLinks(page); await page.waitForSelector('a[data-action="open-claude"]');
    assert.deepEqual(errors, []);
    await ctx.close();
  });

  test('what was written in the first step stays, letter by letter, and so do a picked file and the opened part of the page', async () => {
    const { ctx, page, errors } = await open({ install: 'running' });
    await toClaude(ctx, page);
    await page.addInitScript(() => { if (window !== top || sessionStorage.getItem('once')) return; sessionStorage.setItem('once', '1'); /* on the way in: the page that is leaving may still save its own */ const d = JSON.parse(sessionStorage.getItem('teamwain.wizard.draft')); sessionStorage.setItem('teamwain.wizard.draft', JSON.stringify({ ...d, screen: 'build' })); });
    await page.reload(); await page.waitForSelector('#f-description');
    await page.fill('#f-description', ''); await tongue(page, 'cs'); await page.click('#build-help > summary'); await page.fill('#f-description', `${IDEA} A ještě`);
    await openLinks(page); await page.waitForSelector('#screen-links');
    await tongue(page, 'de'); await page.waitForFunction((t) => document.querySelector('#links h2').textContent === t, catalogOf('de')['links.heading']);
    await tongue(page, 'cs'); await page.waitForFunction((t) => document.querySelector('#links h2').textContent === t, cs['links.heading']);
    await page.click(OPEN); await toTab(page, 'create'); // the same button closes it too
    const frame = await pick(page, { name: 'sklad.csv', mimeType: 'text/csv', buffer: Buffer.from('Kód;Cena\na;1\n') });
    await openLinks(page); await page.waitForSelector('#screen-links'); await toTab(page, 'create'); // a tab closes it as well
    assert.deepEqual([await page.inputValue('#f-description'), await page.evaluate(() => document.getElementById('build-help').open), await frame.locator('#consent').count()], [`${IDEA} A ještě`, true, 1]);
    assert.deepEqual(errors, []);
    await ctx.close();
  });

  test('a finished project, later: the page is loaded again, nobody is signed in any more; nothing is guessed and the sign-in is one press away', async () => {
    const { ctx, page, errors } = await open({ install: 'running' });
    await toClaude(ctx, page); await finish(page);
    await page.reload(); await says(page, 'building.done.title');
    const lookups = back().lookups.length;
    await openLinks(page); await page.waitForSelector('#screen-links');
    assert.deepEqual(await words(page), Array(3).fill(cs['links.unknown']));
    assert.equal(back().lookups.length, lookups, 'a sign-in that is over asks nothing');
    await page.click('#links a[data-action="login"]');
    await says(page, 'building.done.title');
    await openLinks(page); await waitWords(page, ['on', 'on', 'unknown']);
    if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, 'propojeni-1280.png'), fullPage: true });
    await page.click('#links-use > summary');
    await page.setViewportSize({ width: 390, height: 844 });
    if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, 'propojeni-390.png'), fullPage: true });
    await closeLinks(page); await says(page, 'building.done.title');
    assert.deepEqual(errors, []);
    await ctx.close();
  });

  test('our server does not answer, or says that the app is not there any more: we do not know, and not connected', async () => {
    const { ctx, page, errors } = await open({ install: 'running' });
    await toClaude(ctx, page); await stepsKnown(page); await openLinks(page); await waitWords(page, ['on', 'off', 'unknown']);
    assert.equal(await page.isVisible('#links-use table'), false); await page.focus('#links-use > summary'); await page.keyboard.press('Enter'); assert.equal(await page.isVisible('#links-use table'), true);
    back().installed = false; await page.waitForTimeout(1100);
    await page.evaluate(() => window.dispatchEvent(new Event('focus'))); // back from GitHub: asked again
    await waitWords(page, ['off', 'off', 'unknown']);
    assert.deepEqual(await page.evaluate(() => [document.getElementById('links-use').open, document.activeElement.localName]), [true, 'summary'], 'what was opened stays open, and the focus on it');
    assert.deepEqual(errors, []);
    await ctx.close();
  });

  for (const status of [401, 404, 500]) test(`the question about the project fails with ${status}: nothing old is said any more, after a return to the page nor after closing and opening it`, async () => {
    const { ctx, page, errors } = await open({ install: 'running' });
    await toClaude(ctx, page); back().install = 'done'; await page.waitForSelector('a[data-action="open-claude"]');
    back().connected = true; await openLinks(page); await waitWords(page, ['on', 'on', 'unknown']);
    back().lookFails = status; await page.waitForTimeout(1100);
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await waitWords(page, ['unknown', 'unknown', 'unknown']);
    const signIn = '#links a[data-action="login"]', over = status === 401 ? 1 : 0;
    assert.equal(await page.locator(signIn).count(), over); assert.equal((await page.textContent('#links')).includes(cs['links.signin']), !!over);
    await closeLinks(page); await openLinks(page); assert.deepEqual(await words(page), Array(3).fill(cs['links.unknown']));
    await page.waitForTimeout(200); assert.deepEqual(await words(page), Array(3).fill(cs['links.unknown'])); assert.equal(await page.locator(signIn).count(), over);
    assert.deepEqual(errors, []);
    await ctx.close();
  });

  test('the installation starts under the open page: nothing is asked about it before the way back', async () => {
    const { ctx, page, errors } = await open({ install: 'running', startMs: 2500 });
    await toClaude(ctx, page); await openLinks(page); await page.waitForSelector('#screen-links');
    await page.waitForFunction(() => JSON.parse(sessionStorage.getItem('teamwain.wizard.draft')).started); await page.waitForTimeout(300);
    assert.equal(back().asked, 0);
    await closeLinks(page); for (let i = 0; i < 40 && !back().asked; i += 1) await page.waitForTimeout(50);
    assert.ok(back().asked > 0);
    assert.deepEqual(errors, []);
    await ctx.close();
  });

  test('the answer "all is done" comes under the open page: the page stays where the person reads, the way back leads to the top', async () => {
    const { ctx, page, errors } = await open({ install: 'running' });
    await toClaude(ctx, page); await toTab(page, 'settings'); await page.waitForSelector(`${OPEN}:not([hidden])`);
    await page.setViewportSize({ width: 390, height: 420 });
    const asked = back().asked; Object.assign(back(), { askMs: 900, install: 'done', ai: 'done', connected: true });
    for (let i = 0; i < 40 && back().asked === asked; i += 1) await page.waitForTimeout(25);
    await page.evaluate(() => window.scrollTo(0, 60)); await page.evaluate((s) => document.querySelector(s).click(), OPEN); await page.waitForSelector('#screen-links');
    await page.evaluate(() => window.scrollTo(0, 200));
    await page.waitForFunction((t) => document.getElementById('app').textContent.includes(t), cs['building.done.title']);
    assert.equal(await page.evaluate(() => scrollY), 200);
    await page.evaluate((s) => document.querySelector(s).click(), BACK); assert.equal(await page.evaluate(() => scrollY), 0);
    assert.deepEqual(errors, []);
    await ctx.close();
  });

  test('every language, 320, 390 and 1280 px: nothing is wider than the window, nothing is cut, everything to press is 44 px high', async () => {
    const { ctx, page } = await open({}, '?demo=1');
    await page.waitForSelector('#screen-build');
    const first = { exists: true, fromTemplate: true, appInstalled: true, installationId: 7, private: true, aiConnected: true };
    const states = [{}, { project: { lookup: first } }, { links: { expired: true } }, { companies: true, solo: false, company: 'a'.repeat(39) }, { project: { startedAi: 'chatgpt', name: 'x'.repeat(100), started: 'x'.repeat(100), lookup: first } }, { project: { lookup: { ...first, private: false } } }];
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      for (const l of LANGS) assert.deepEqual(await page.evaluate(([lang, dict, list, cfg]) => {
        const M = window.WizardModel, box = document.getElementById('links'), button = document.getElementById('links-open');
        document.documentElement.lang = lang; document.getElementById('app').hidden = true; box.hidden = button.hidden = false; button.textContent = dict['links.title'];
        document.querySelector('[data-lang-select]').value = lang; document.getElementById('count').textContent = dict['step.of'].replace('{n}', 3).replace('{total}', 3);
        return list.flatMap((o, i) => {
          const s = M.initialState(lang), state = { ...s, login: 'jana', solo: true, ...o, project: { ...s.project, name: 'plan', started: 'plan', startedAi: 'claude', ...o.project } };
          box.innerHTML = window.WizardRender.links(state, dict, { ...cfg, loginUrl: '#' });
          const fold = document.getElementById('links-use'); if (fold) fold.open = true;
          const over = document.documentElement.scrollWidth - innerWidth, bad = [...document.querySelectorAll('.work :is(.btn, select)')].filter((b) => b.checkVisibility() && (b.scrollWidth > b.clientWidth + 1 || b.getBoundingClientRect().height < 43.9)).map((b) => b.textContent.slice(0, 40));
          return over > 0 || bad.length ? [`${i}: ${over} ${bad.join()}`] : [];
        });
      }, [l, catalogOf(l), states, stepsCfg()]), [], `${l}, ${width} px`);
    }
    await ctx.close();
  });
});
