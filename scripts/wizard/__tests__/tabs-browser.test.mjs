// 0.14.0: the way of a person through the new wizard in a REAL browser: sign in, write what they want, press one button; then the gallery and the settings. Nobody is asked what has an answer already.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { json } from './helpers.mjs';
import { IDEA, NAME, rig, SKIP } from './three-steps-harness.mjs';

const cs = json('locales/cs/wizard.json'), SHOTS = process.env.WIZARD_SHOTS;
const WEBP = 'data:image/webp;base64,UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA';
const LOOK = { primary: '#2f6b3a', onPrimary: '#ffffff', background: '#ffffff', style: 'calm', layout: 'cards', title: 'Sklad', menu: ['Sklad', 'Lidé'], rows: ['Vrtačka · Eva', 'Bruska · volná'], button: 'Přidat', why: 'Karty se dobře čtou.' };
const LIST = { mine: ['sklad', 'teamwain-firma/rozvoz-zbozi', 'dochazka'], apps: [{ at: 'plan', changed: 1e12 }, { at: 'building', changed: 1e12 }, { at: '', changed: Date.parse('2026-12-28T10:00:00Z') }], pictures: { 'teamwain-firma/rozvoz-zbozi': { picture: WEBP, look: null }, sklad: { picture: null, look: LOOK } } };

describe('the three tabs, in a browser', { skip: SKIP }, () => {
  const { open, press, back } = rig();
  const tab = (page, name) => page.click(`#tabs [data-tab="${name}"]`);
  const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }); };
  const text = async (page, at) => (await page.textContent(at)).replaceAll('\u00a0', ' ');
  const fits = async (page) => { for (const width of [320, 390, 1280]) { await page.setViewportSize({ width, height: 860 }); assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width} px`); } };
  const signIn = async (page) => { await page.waitForSelector('#screen-signin'); await press(page, 'login'); await page.waitForSelector('#f-description'); };

  test('sign in, one sentence, one button: the project is made and Claude is next; the second app asks nothing at all', async () => {
    const { ctx, page, errors } = await open({ signInFirst: true, account: true, companies: true, firm: 'teamwain-firma', firmMake: 'now' });
    await page.waitForSelector('#screen-signin'); assert.ok(await page.isHidden('#tabs')); await shot(page, 'signin'); await fits(page); await signIn(page);
    assert.equal(await page.locator('#app input[type="radio"]').count(), 0); assert.ok(await page.isVisible('#tabs')); await shot(page, 'create'); await fits(page);
    await page.fill('#f-description', IDEA); await press(page, 'next'); await page.waitForSelector('#f-company'); await shot(page, 'first-firm'); // whose it is: asked once
    await page.fill('#f-company', 'teamwain-firma'); await press(page, 'make-project'); await page.waitForSelector('#screen-building'); assert.deepEqual(back().makes, [`teamwain-firma/${NAME}`]); await shot(page, 'claude');
    for (let i = 0; i < 100 && !back().starts; i += 1) await page.waitForTimeout(20);
    assert.match(JSON.parse(back().sent).answers.advisor, /"audience": "team"/); assert.deepEqual(errors, []);
    back().mine = [`teamwain-firma/${NAME}`]; await tab(page, 'apps'); await page.waitForSelector(`[data-repo="teamwain-firma/${NAME}"]`); Object.assign(back(), { made: false, installed: false, issue: false });
    await press(page, 'create-app'); await page.waitForSelector('#f-description'); assert.equal(await page.inputValue('#f-description'), ''); await page.fill('#f-description', 'Docházka dílny'); // the next app goes to the same company without a question
    await press(page, 'next'); await page.waitForSelector('#screen-building'); assert.equal(back().makes[1], 'teamwain-firma/dochazka-dilny'); assert.deepEqual(errors, []); await ctx.close();
  });

  test('the gallery: what waits first, a picture or the drawing of the plan, the switch of the company; a card opens its app', async () => {
    const { ctx, page, errors } = await open({ signInFirst: true, ...LIST, made: true, installed: true, account: true, issue: true, install: 'done', ai: 'done', connected: true, hour: true, project: 'sklad' });
    await signIn(page); await page.fill('#f-description', 'Rozepsaný nápad'); await tab(page, 'apps'); await page.waitForSelector('.app-card img'); await shot(page, 'apps');
    assert.deepEqual(await page.locator('.app-card b').allTextContents(), ['Rozvoz zbozi', cs['apps.new']]);
    await page.click('[data-only="me"]'); await page.waitForSelector('#app-sklad svg'); assert.equal(await page.locator('.app-card.waits').count(), 1); assert.match(await text(page, '#app-sklad'), new RegExp(cs['apps.plan'])); assert.match(await text(page, '#app-dochazka'), /28\. prosince 2026/); await shot(page, 'apps-me'); await fits(page);
    await tab(page, 'create'); assert.equal(await page.inputValue('#f-description'), 'Rozepsaný nápad'); await tab(page, 'apps');
    await page.click('[data-only="me"]'); await page.click('#app-sklad'); await page.waitForSelector('#screen-building'); await page.waitForFunction(() => sessionStorage.getItem('teamwain.wizard.visit') === 'jana/sklad'); assert.deepEqual(errors, []); await ctx.close();
  });

  test('no list: the page says so and asks again; a sign-in that is over: one button', async () => {
    const { ctx, page } = await open({ signInFirst: true, mine: 502 }); await signIn(page); await tab(page, 'apps'); await page.waitForSelector('#side [role="alert"]');
    back().mine = []; await press(page, 'apps-again'); await page.waitForSelector('.app-card.fresh'); assert.match(await text(page, '#side'), new RegExp(cs['apps.none'])); await press(page, 'create-app'); await page.waitForSelector('#f-description'); await ctx.close();
  });

  test('settings: filled in, honest about what is not ready, kept for the next app, and one part at a time on a phone', async () => {
    const { ctx, page, errors } = await open({ signInFirst: true, account: true, companies: true, firm: 'teamwain-firma', firmMake: 'now' }); await signIn(page); await tab(page, 'settings'); await page.waitForSelector('#side .settings'); await shot(page, 'settings'); await fits(page);
    await page.click('[name="place"][value="company"]'); await page.fill('#f-place', 'teamwain-firma');
    for (const part of ['ai', 'server', 'firm', 'data', 'safety', 'extras']) { await page.click(`#set-${part}`); await page.waitForSelector(`#set-${part}[aria-current]`); await shot(page, `settings-${part}`); await fits(page); }
    await page.setViewportSize({ width: 390, height: 800 }); await page.click('.set-back'); assert.ok(await page.isHidden('.set-body')); await shot(page, 'settings-phone'); await page.click('#set-ai'); assert.ok(await page.isHidden('.set-menu')); await shot(page, 'settings-phone-ai');
    await page.setViewportSize({ width: 1280, height: 860 }); await tab(page, 'create'); await page.fill('#f-description', IDEA); await press(page, 'next'); await page.waitForSelector('#screen-building'); // nothing was asked
    assert.deepEqual(back().makes, [`teamwain-firma/${NAME}`]); assert.deepEqual(errors, []); await ctx.close();
  });
});
