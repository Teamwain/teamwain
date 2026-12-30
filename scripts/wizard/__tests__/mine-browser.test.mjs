// T261 (#1589): the way back to a project in a REAL browser: nobody types a name, a failure leaves the field, and nothing is wider than the window at 320 and 1280 px. Without a browser: mine.test.mjs.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { WEB, world } from './change-world.mjs';
import { json } from './helpers.mjs';
import { NAME, rig, SKIP } from './three-steps-harness.mjs';

const cs = json('locales/cs/wizard.json');
const DONE = { made: true, installed: true, account: true, issue: true, install: 'done', ai: 'done', connected: true, hour: true, project: 'prehled-dovolenych-pro' };

describe('"I already have a project", in a browser', { skip: SKIP }, () => {
  const { open, press, back } = rig();
  const enter = async (o, context) => { const all = await open(o, '', context); await press(all.page, 'came-back'); await press(all.page, 'login'); return all; };

  test('the only project opens by itself on its plan; a reload stays there', async () => {
    const { ctx, page, errors } = await enter({ ...DONE, mine: ['prehled-dovolenych-pro'] });
    await page.waitForSelector('#screen-building'); await page.waitForFunction(() => sessionStorage.getItem('teamwain.wizard.visit') === 'jana/prehled-dovolenych-pro');
    for (let i = 0; i < 100 && !back().lent; i += 1) await page.waitForTimeout(20);
    assert.ok(back().lent > 0, 'the plan was read'); assert.deepEqual([back().starts, back().makes, errors], [0, [], []]);
    await page.reload(); await page.waitForSelector('#screen-building'); await ctx.close();
  });
  test('of two the pressed one opens; the address holds no name and the storage no list', async () => {
    const { ctx, page, errors } = await enter({ ...DONE, mine: ['jiny-projekt', 'prehled-dovolenych-pro'] });
    await page.waitForSelector('[data-action="open-mine"]'); assert.equal(await page.locator('#f-repoName').count(), 0); assert.equal(await page.textContent('h2'), cs['project.mine.title']);
    assert.doesNotMatch(await page.evaluate(() => JSON.stringify([{ ...sessionStorage }, { ...localStorage }])), /jiny-projekt/);
    await page.click('[data-repo="prehled-dovolenych-pro"]'); await page.waitForSelector('#screen-building'); assert.ok(!page.url().includes('#')); assert.deepEqual(errors, []); await ctx.close();
  });
  test('a project whose Claude is not connected yet: the page that connects it', async () => {
    const { ctx, page, errors } = await enter({ ...DONE, ai: 'pending', connected: false, mine: ['jiny', 'prehled-dovolenych-pro'] });
    await page.click('[data-repo="prehled-dovolenych-pro"]'); await page.waitForSelector('a[data-action="open-claude"]'); assert.equal(back().starts, 0); assert.deepEqual(errors, []); await ctx.close();
  });
  test('GitHub fails: the name can be typed, and "Try again" brings the list', async () => {
    const { ctx, page, errors } = await enter({ ...DONE, mine: 502 }); await page.waitForSelector('#f-repoName');
    back().mine = ['a', 'b']; await press(page, 'mine-again'); await page.waitForSelector('[data-repo="b"]');
    await press(page, 'mine-by-name'); await page.fill('#f-repoName', 'prehled-dovolenych-pro'); await page.waitForSelector('[data-action="open-named"].btn.main'); assert.equal(await page.locator('[data-action="add-wish"]').count(), 0); assert.deepEqual(errors, []); await ctx.close();
  });
  /** Nothing was written: no installation, no new project, no idea, no label, no word under the change. */
  const untouched = () => assert.deepEqual([back().starts, back().makes, back().posts, back().puts, back().change.comments.filter((c) => c.id === 70)], [0, [], 0, [], []]);
  /** The two ways of somebody whose browser remembers nothing: the project in the list, and its name typed. */
  const WAYS = { list: (page) => page.click(`[data-repo="${NAME}"]`), name: async (page) => { await press(page, 'mine-by-name'); await page.fill('#f-repoName', NAME); await press(page, 'open-named'); } };
  for (const [way, go] of Object.entries(WAYS)) {
    test(`a finished change waits, an empty browser, by the ${way}: the card of the approval, and nothing is written`, async () => {
      const { ctx, page, errors } = await enter({ ...world(), signedIn: false, connected: true, mine: ['jiny', NAME] }); await page.waitForSelector('[data-action="open-mine"]'); await go(page);
      await page.waitForSelector('[data-action="change-yes"].btn.main'); assert.equal(await page.textContent('#app h2'), cs['building.steps.ready.title']); assert.equal(await page.locator('#wish').count(), 0); untouched(); assert.deepEqual(errors, []); await ctx.close();
    });
    test(`an older project is approved on GitHub, by the ${way}: straight to the change and what to press there`, async () => {
      const old = world(); old.change.start = []; // the installation has never said that the project takes an approval from here
      const { ctx, page, errors } = await enter({ ...old, signedIn: false, connected: true, isPrivate: false, mine: ['jiny', NAME] }); await page.waitForSelector('[data-action="open-mine"]'); await go(page);
      await page.waitForSelector('#steps-github'); assert.equal((await page.textContent('#steps-github')).replaceAll('\u00a0', ' '), cs['building.steps.github']); assert.equal(await page.getAttribute('#app .btn.main', 'href'), `${WEB}/pull/20`); assert.equal(await page.locator('[data-action="change-yes"]').count(), 0); untouched();
      for (const width of [320, 1280]) { await page.setViewportSize({ width, height: 800 }); assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width} px`); } assert.deepEqual(errors, []); await ctx.close();
    });
  }
  test('a finished change waits and the server could not prove Claude: the typed name still leads to the card of the approval', async () => {
    const { ctx, page, errors } = await enter({ ...world(), signedIn: false, connected: false, hour: true, mine: ['jiny', NAME] }); await page.waitForSelector('[data-action="open-mine"]'); await WAYS.name(page);
    await page.waitForSelector('[data-action="change-yes"].btn.main'); assert.equal(await page.locator('[data-action="add-wish"].main').count(), 0); untouched(); assert.deepEqual(errors, []); await ctx.close();
  });
  for (const [what, o] of [['the sign-in still holds', {}], ['the sign-in waits for the plan only: one more sign-in', { connected: false }]]) {
    test(`the only project opened by itself, "Another project" shows the list and opens nothing; ${what}`, async () => {
      const { ctx, page, errors } = await enter({ ...DONE, ...o, mine: ['prehled-dovolenych-pro'] }); await page.waitForSelector('#screen-building [data-action="other-project"]');
      for (const width of [320, 1280]) { await page.setViewportSize({ width, height: 800 }); assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width} px`); }
      await press(page, 'other-project'); await page.waitForSelector('#screen-project'); if (o.connected === false) await press(page, 'login');
      await page.waitForSelector('[data-repo="prehled-dovolenych-pro"]'); await page.waitForTimeout(300); assert.equal(await page.locator('#screen-project').count(), 1); assert.equal(await page.locator('[data-action="mine-by-name"]').count(), 1);
      await page.click('[data-repo="prehled-dovolenych-pro"]'); await page.waitForSelector('#screen-building'); assert.equal(back().starts, 0); assert.deepEqual(errors, []); await ctx.close();
    });
  }
  /** The software is in the project, but Claude cannot be connected there right away: it was set up with another AI, or nothing was started from here. */
  const SHAPES = { 'another AI': [['repo', 'done'], ['issue', 'done'], ['install', 'done'], ['secret', 'pending']], 'nothing started': [['repo', 'done'], ['issue', 'pending'], ['install', 'pending'], ['ai', 'pending']] };
  for (const [what, shape] of Object.entries(SHAPES)) for (const idea of ['Sklad na jednom místě.', '']) {
    test(`${what}, ${idea ? 'an idea begun before' : 'no idea'}: the choice of the AI has both ways out, and a reload stays at the project and starts nothing`, async () => {
      const { ctx, page, errors } = await open({ ...DONE, ai: 'pending', connected: false, shape, mine: ['jiny', NAME], project: NAME }); if (idea) await page.fill('#f-description', idea);
      await press(page, 'came-back'); await press(page, 'login'); await page.click(`[data-repo="${NAME}"]`); await page.waitForSelector('#screen-ai');
      assert.equal(await page.getAttribute('#came-back-ways a', 'href'), `https://github.com/jana/${NAME}`); assert.equal(await page.locator('#came-back-ways [data-action="other-project"]').count(), 1);
      for (const width of [320, 1280]) { await page.setViewportSize({ width, height: 800 }); assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width} px`); }
      await page.reload(); await page.waitForSelector('#screen-project [data-action="open-named"]'); assert.equal(await page.inputValue('#f-repoName'), NAME);
      await page.waitForTimeout(400); assert.equal(await page.locator('#screen-project').count(), 1); assert.deepEqual([back().starts, back().makes, back().posts, back().puts], [0, [], 0, []]);
      await press(page, 'open-named'); await press(page, 'other-project'); await page.waitForSelector(`[data-repo="${NAME}"]`); assert.equal(back().starts, 0); assert.deepEqual(errors, []); await ctx.close();
    });
  }
  test('let in on GitHub meanwhile: back at the page the project is in the list', async () => {
    const { ctx, page } = await enter({ ...DONE, mine: [] }); await page.waitForSelector('[data-action="mine-new"]'); back().mine = ['novy']; await page.waitForTimeout(1100);
    await page.evaluate(() => window.dispatchEvent(new Event('focus'))); await page.waitForSelector('[data-repo="novy"]'); assert.equal(await page.locator('#screen-project').count(), 1); await ctx.close();
  });
  test('320 and 1280 px, the longest name, eleven projects, none, the field: nothing is wider than the window; typing in the search keeps the cursor', async () => {
    const many = ['x'.repeat(100), ...Array.from({ length: 11 }, (_, i) => `projekt-${i}`)];
    for (const width of [320, 1280]) {
      const { ctx, page, errors } = await enter({ ...DONE, mine: many }, { viewport: { width, height: 800 } }), fits = async (what) => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${what} at ${width}`);
      await page.waitForSelector('#f-mine'); await fits('the list'); await page.click('#f-mine'); await page.keyboard.type('kt-10'); assert.equal(await page.inputValue('#f-mine'), 'kt-10'); assert.equal(await page.locator('[data-action="open-mine"]').count(), 1);
      await press(page, 'mine-by-name'); await page.waitForSelector('#f-repoName'); await fits('the field');
      await press(page, 'back'); back().mine = []; await press(page, 'came-back'); await page.waitForSelector('[data-action="mine-new"]'); await fits('none'); assert.deepEqual(errors, []); await ctx.close();
    }
  });
});
