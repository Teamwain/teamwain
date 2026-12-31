// T101a (#1138): a company never gets to a project on the account of one person: not by the steps, an unfinished draft, a project that is ready on GitHub, or a second tab. SHOTS=<folder> saves the pictures.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { catalogOf } from '../file-page.mjs';
import { IDEA, NAME, NO, SKIP, rig } from './three-steps-harness.mjs';

const cs = catalogOf('cs'); // as the page shows it, with the spaces that do not break
const KEY = 'teamwain.wizard.draft';

describe('for a company, or for myself, in a browser', { skip: SKIP }, () => {
  const { solo, open, press, opens, says, back, base } = rig();
  const shot = async (page, name) => {
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 900 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} ${width}`);
      assert.ok(await page.evaluate(() => document.querySelector('#owner-switch').getBoundingClientRect().height >= 44), `${name} ${width}: big enough for a finger`);
      if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `t101a-${name}-${width}.png`), fullPage: true });
    }
  };
  /** The page says stop, and our server was asked for nothing. */
  const stopped = async (page) => {
    await says(page, 'owner.stop.text'); await page.waitForTimeout(200); // four rounds of the polling
    assert.equal(await page.locator('[data-action="make-project"], [data-action="open-create"], [data-action="open-install"], [data-action="login"], a[href*="github.com"]').count(), 0);
    assert.deepEqual([back().starts, back().lookups], [0, []]);
  };

  /** Longer than a double click: the next click on the switch counts again. */
  const breath = (page) => page.waitForTimeout(550);

  test('a company: the idea, then the stop with the page for companies; back and after a reload the idea is there', async () => {
    const { ctx, page, left, errors } = await open();
    await page.fill('#f-description', IDEA); await shot(page, 'napad-firma');
    await press(page, 'next'); await stopped(page); await shot(page, 'zastavka-firma');
    await page.reload(); await stopped(page);
    const [tab] = await Promise.all([ctx.waitForEvent('page'), page.click('#screen-project a.btn.main')]); await tab.waitForLoadState();
    assert.deepEqual(left, ['https://teamwain.app/for-companies']); await tab.close();
    await press(page, 'back'); assert.equal(await page.inputValue('#f-description'), IDEA);
    assert.deepEqual(errors, []); await ctx.close();
  });

  test('a text that is too long: the sentence goes away while the person shortens it, not only after the next click', async () => {
    const { ctx, page, errors } = await open();
    await page.fill('#f-description', 'x'.repeat(601)); await press(page, 'next');
    assert.equal(await page.locator('#err-description').count(), 1);
    await page.fill('#f-description', 'x'.repeat(602)); assert.equal(await page.locator('#err-description').count(), 1, 'still too long');
    await page.fill('#f-description', 'x'.repeat(600)); assert.equal(await page.locator('#err-description').count(), 0);
    assert.deepEqual(await page.evaluate(() => { const f = document.querySelector('#f-description'); return [f.getAttribute('aria-invalid'), f.getAttribute('aria-describedby')]; }), [null, 'hint-description']);
    await press(page, 'next'); await stopped(page); assert.deepEqual(errors, []); await ctx.close();
  });

  test('for myself: one click more and no step more; the choice is there after every return from GitHub', async () => {
    const { ctx, page, errors } = await open({ install: 'done' });
    const steps = []; const step = async () => steps.push(await page.textContent('#count'));
    await page.fill('#f-description', IDEA); await solo(page); await step();
    assert.equal(await page.evaluate(() => document.activeElement.id), 'owner-switch', 'the keyboard stays where it was');
    await shot(page, 'napad-sam');
    await press(page, 'next'); await step(); await page.waitForSelector('[data-action="make-project"].btn.main'); await shot(page, 'projekt-sam');
    await press(page, 'make-project'); await page.waitForSelector('a[data-action="open-claude"]'); await step();
    assert.deepEqual([new Set(steps).size, back().starts, errors], [3, 1, []]);
    assert.equal(await page.evaluate((k) => JSON.parse(sessionStorage.getItem(k)).solo, KEY), true);
    await ctx.close();
  });

  test('the switch on the second step, there and back: the checks start and end with it, the name is suggested', async () => {
    const { ctx, page } = await open({ signedIn: true, account: true, refuseMake: NO });
    await ctx.addInitScript(() => { const [start, stop] = [window.setInterval, window.clearInterval]; window.running = new Set(); window.setInterval = (...a) => { const id = start(...a); window.running.add(id); return id; }; window.clearInterval = (id) => { window.running.delete(id); stop(id); }; });
    await page.evaluate(() => sessionStorage.setItem('teamwain.wizard.session', 'signed-session')); await page.reload();
    await page.fill('#f-description', IDEA); await press(page, 'next'); await stopped(page);
    assert.equal(await page.evaluate(() => window.running.size), 0, 'nothing is asked about for a company');
    await press(page, 'switch-owner'); await page.waitForSelector('button[data-action="make-project"].btn.main:not([disabled])'); assert.equal(await page.evaluate(() => window.running.size), 1);
    await press(page, 'make-project'); await page.waitForSelector('[data-action="open-create"].btn.main');
    assert.equal(await page.inputValue('#f-repoName'), NAME); assert.equal(await page.evaluate(() => window.running.size), 1);
    await opens(ctx, page, 'open-create'); back().installed = false; await breath(page);
    await press(page, 'switch-owner'); await says(page, 'owner.stop.text'); assert.equal(await page.evaluate(() => window.running.size), 0, 'the checks end with it');
    await page.waitForTimeout(100); back().lookups = []; back().installed = true; // ready on GitHub meanwhile
    await page.evaluate(() => window.dispatchEvent(new Event('focus'))); await stopped(page); await breath(page);
    await press(page, 'switch-owner'); await page.waitForSelector('[data-action="next"].btn.main'); // it was called off: it goes on by a press
    assert.equal(back().starts, 0); await press(page, 'next'); await page.waitForSelector('#screen-building'); await ctx.close();
  });

  test('an unfinished draft of the wizard before, everything ready on GitHub: nothing starts, the answers are there, one click goes on', async () => {
    for (const screen of ['project', 'building']) {
      const { ctx, page } = await open({ signedIn: true, made: true, installed: true, project: NAME });
      await page.evaluate(([k, d]) => { sessionStorage.setItem('teamwain.wizard.session', 'signed-session'); sessionStorage.setItem(k, d); localStorage.setItem(k, JSON.stringify({ at: Date.now(), ...JSON.parse(d) })); },
        [KEY, JSON.stringify({ since: Date.now(), screen, projectName: NAME, suggested: NAME, made: NAME, waiting: true, build: { v: 2, kind: 'web', description: IDEA, devices: 'both', audience: 'team' }, aiChoice: 'claude', aiWindow: 'day' })]);
      await page.reload(); await stopped(page);
      const other = await ctx.newPage(); await other.goto(base()); await stopped(other); await other.close(); // the copy of the browser
      await press(page, 'back'); assert.equal(await page.inputValue('#f-description'), IDEA); assert.ok(await page.isChecked('#f-audience-team'));
      await press(page, 'next'); await press(page, 'switch-owner');
      if (await page.waitForSelector('#screen-building, [data-action="next"].btn.main').then(() => page.locator('[data-action="next"].btn.main').count())) await press(page, 'next');
      await page.waitForSelector('#screen-building'); for (let i = 0; i < 100 && !back().starts; i += 1) await page.waitForTimeout(20);
      assert.equal(back().starts, 1); await ctx.close();
    }
  });

  test('a tab of a company beside a tab of a person who is here for themselves stays at the stop, also after a reload', async () => {
    const { ctx, page } = await open();
    await page.fill('#f-description', IDEA); await press(page, 'next'); await stopped(page);
    const other = await ctx.newPage(); await other.goto(base()); await says(other, 'owner.stop.text');
    await press(other, 'switch-owner'); await press(other, 'make-project'); await other.waitForSelector('#screen-building');
    for (let i = 0; i < 100 && !back().starts; i += 1) await other.waitForTimeout(20);
    assert.equal(back().starts, 1); back().lookups = []; back().starts = 0;
    await page.evaluate(() => window.dispatchEvent(new Event('focus'))); await stopped(page);
    await page.reload(); await stopped(page);
    await ctx.close();
  });

  test('"I already have a project" is no way around: a name that is free makes nothing', async () => {
    const { ctx, page } = await open();
    await press(page, 'came-back'); await press(page, 'login'); await page.fill('#f-repoName', 'novy-projekt');
    await says(page, 'owner.stop.text');
    assert.equal(await page.locator('[data-action="open-create"]').count(), 0);
    assert.equal(await page.inputValue('#f-repoName'), 'novy-projekt'); assert.equal(back().starts, 0);
    assert.ok((await page.textContent('#app')).includes(cs['owner.solo']));
    await press(page, 'switch-owner'); await page.waitForSelector('[data-action="open-create"].btn.main'); assert.deepEqual(back().makes, []);
    await says(page, 'owner.solo.note'); await breath(page); // whose it will be, and the way back
    await press(page, 'switch-owner'); await says(page, 'owner.stop.text'); assert.equal(await page.locator('[data-action="open-create"]').count(), 0);
    await ctx.close();
  });

  test('a company, a project started in another tab and then deleted on GitHub: the stop, no new project; seen again it goes on', async () => {
    const { ctx, page } = await open({ signedIn: true });
    await page.evaluate(([k, d]) => { sessionStorage.setItem('teamwain.wizard.session', 'signed-session'); sessionStorage.setItem(k, d); },
      [KEY, JSON.stringify({ since: Date.now(), screen: 'project', solo: false, projectName: NAME, suggested: NAME, made: NAME, started: NAME, startedAi: 'claude', startedBy: 'jana', build: { v: 2, kind: 'web', description: IDEA, devices: 'both' } })]);
    await page.reload(); await says(page, 'owner.stop.text');
    assert.equal(await page.locator('[data-action="open-create"], a[href*="github.com"]').count(), 0); assert.equal(back().starts, 0);
    await press(page, 'back'); await press(page, 'next'); await says(page, 'owner.stop.text'); // the checks go on after the way there and back too
    Object.assign(back(), { made: true, installed: true, project: NAME, issue: true });
    await page.waitForSelector('#screen-building'); assert.equal(back().starts, 0, 'watched, not started again'); await ctx.close();
  });

  test('a company whose installation runs may still correct the name: the field stays, a free name makes nothing', async () => {
    const { ctx, page } = await open({ signedIn: true, taken: ['jiny-projekt'] });
    await page.evaluate(([k, d]) => { sessionStorage.setItem('teamwain.wizard.session', 'signed-session'); sessionStorage.setItem(k, d); },
      [KEY, JSON.stringify({ since: Date.now(), screen: 'project', solo: false, projectName: 'jiny-projekt', suggested: NAME, made: 'jiny-projekt', started: 'jiny-projekt', startedAi: 'claude', startedBy: 'jana', build: { v: 2, kind: 'web', description: IDEA, devices: 'both' } })]);
    await page.reload();
    await page.waitForSelector('#f-repoName'); await page.fill('#f-repoName', 'novy-projekt'); await says(page, 'owner.stop.text');
    assert.equal(await page.inputValue('#f-repoName'), 'novy-projekt'); assert.deepEqual([await page.locator('[data-action="open-create"]').count(), back().starts], [0, 0]);
    await ctx.close();
  });

  test('a double click on the switch counts once, on both steps, and a screen reader is told in a place that was there before', async () => {
    const { ctx, page, left } = await open({ signedIn: true });
    await page.evaluate(() => { sessionStorage.setItem('teamwain.wizard.session', 'signed-session'); }); await page.reload();
    await page.fill('#f-description', IDEA);
    await page.evaluate(() => { window.place = document.getElementById('said'); });
    const heard = () => page.evaluate(() => [window.place.isConnected, window.place.getAttribute('role'), window.place.textContent]);
    const chosen = () => page.evaluate((k) => JSON.parse(sessionStorage.getItem(k)).solo, KEY);
    assert.deepEqual(await heard(), [true, 'status', '']);
    await page.dblclick('#owner-switch'); assert.equal(await chosen(), true); assert.deepEqual(await heard(), [true, 'status', cs['owner.solo.note']]);
    await breath(page); await page.dblclick('#owner-switch'); assert.equal(await chosen(), false); assert.deepEqual(await heard(), [true, 'status', '']);
    await press(page, 'next'); await stopped(page); await breath(page);
    await page.dblclick('#owner-switch'); await says(page, 'owner.solo.note'); assert.equal(await chosen(), true); assert.deepEqual([(await heard())[2], left], [cs['owner.solo.note'], []]);
    await press(page, 'back'); assert.deepEqual(await heard(), [true, 'status', ''], 'another step says nothing old');
    await ctx.close();
  });
});
