// T100b (#1118): the three steps in a REAL browser with a made-up server and GitHub: from the idea to "nothing to do" without another question, a reload on every step, and what may go wrong on the way.
// Runs where Playwright is on the machine, otherwise it is skipped and says so. Without a browser: three-steps.test.mjs. SHOTS=<folder> saves pictures of the walk.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { IDEA, NAME, SKIP, rig } from './three-steps-harness.mjs';

describe('the three steps, in a browser', { skip: SKIP }, () => {
  const { solo, open, press, opens, says, toProject, toClaude, back, base } = rig();

  test('`?demo=1`: a new person gets from the idea to "nothing to do" without another question, on a screen and on a phone', async () => {
    await Promise.all([1280, 390].map(async (width) => {
      const { ctx, page, left, errors } = await open({}, '?demo=1', { viewport: { width, height: 900 } });
      let n = 0;
      const shot = async (name) => { n += 1; assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name); if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `${n}-${name}-${width}.png`), fullPage: true }); };
      await page.waitForSelector('#f-description');
      await page.fill('#f-description', IDEA);
      await shot('napad'); await solo(page);
      await press(page, 'next'); await page.waitForSelector('[data-action="open-create"]'); await shot('projekt');
      await press(page, 'open-create'); await page.waitForSelector('[data-action="open-install"]'); await shot('pustit');
      await press(page, 'open-install'); await page.waitForSelector('#screen-building'); await shot('chysta');
      await page.waitForSelector('a[data-action="open-claude"]'); await shot('claude');
      await press(page, 'open-claude'); await page.waitForSelector('.status'); await shot('ceka');
      await says(page, 'building.done.title'); await shot('hotovo');
      assert.deepEqual([left, errors, ctx.pages().length], [[], [], 1], 'nothing leaves the page');
      await ctx.close();
    }));
  });

  test('the real way, with the page loaded again on every step: nothing is lost and nothing starts twice', async () => {
    const { ctx, page, left, errors } = await open();
    const where = async (screen) => { await page.waitForSelector(`#screen-${screen}`); await page.reload(); await page.waitForSelector(`#screen-${screen}`); };
    await page.fill('#f-description', IDEA);
    await solo(page); await where('build');
    assert.equal(await page.inputValue('#f-description'), IDEA);
    await press(page, 'next'); await where('project');
    await press(page, 'login'); await page.waitForSelector('[data-action="open-create"]'); await where('project');
    assert.equal(await page.inputValue('#f-repoName'), NAME);
    await opens(ctx, page, 'open-create');
    assert.match(left.at(-1), new RegExp(`github\\.com/new\\?.*name=${NAME}&visibility=private`));
    await says(page, 'project.waiting.repo'); await where('project');
    await press(page, 'open-install'); // GitHub leads back through a new sign-in, then the page goes on by itself
    await where('building');
    await page.waitForFunction(() => JSON.parse(sessionStorage.getItem('teamwain.wizard.draft')).started); // the reload may have come before the start was sent
    assert.deepEqual([back().starts, back().issues], [1, 1]);
    assert.equal(await page.locator('a[data-action="open-claude"]').count(), 0, 'locked until the installation is done');
    back().install = 'done';
    await opens(ctx, page, 'open-claude');
    await says(page, 'building.claude.sent.title'); await where('building');
    await says(page, 'building.claude.sent.title');
    back().ai = 'done';
    await says(page, 'building.done.title'); await where('building');
    await says(page, 'building.done.title');
    assert.deepEqual([back().starts, errors, await page.evaluate(() => localStorage.getItem('teamwain.wizard.draft'))], [1, [], null]);
    await ctx.close();
  });

  test('a new tab of the same browser: the idea, the name and the step are there after the sign-in, without the access of the first tab', async () => {
    const { ctx, page } = await open();
    await toProject(page);
    await opens(ctx, page, 'open-create');
    const kept = await page.evaluate(() => JSON.stringify({ ...localStorage }));
    assert.doesNotMatch(kept, /signed-session|one-time|jana/);
    const other = await ctx.newPage();
    await other.goto(base());
    await press(other, 'login');
    await other.waitForSelector('[data-action="open-install"]');
    assert.equal(await other.inputValue('#f-repoName'), NAME);
    await ctx.close();
  });

  test('the sign-in ran out: on the second step and in the middle of the installation; after a new one the page goes on where it was', async () => {
    const { ctx, page } = await open();
    await toProject(page);
    back().start = [401, { error: 'unauthorized' }];
    back().signedIn = false;
    await says(page, 'project.expired.title');
    await press(page, 'login');
    await opens(ctx, page, 'open-create');
    await press(page, 'open-install');
    await says(page, 'err.expired'); // before the installation could start
    assert.equal(back().starts, 1);
    back().start = null;
    await press(page, 'login');
    for (let i = 0; i < 100 && back().starts < 2; i += 1) await page.waitForTimeout(50); // it starts by itself
    await page.waitForFunction(() => JSON.parse(sessionStorage.getItem('teamwain.wizard.draft')).started);
    back().signedIn = false; // while it runs
    await says(page, 'project.expired.title');
    await press(page, 'login');
    await says(page, 'building.claude.title');
    back().install = 'done';
    await page.waitForSelector('a[data-action="open-claude"]');
    assert.equal(back().starts, 2);
    await ctx.close();
  });

  test('a taken name gets a number; a typed taken one is said at once and another one goes on', async () => {
    const { ctx, page } = await open({ taken: [NAME, `${NAME}-2`, 'sklad'] });
    await toProject(page);
    assert.equal(await page.inputValue('#f-repoName'), `${NAME}-3`);
    await page.fill('#f-repoName', 'sklad');
    await says(page, 'project.name.taken');
    assert.equal(await page.locator('.primary:not([disabled])').count(), 0);
    await page.fill('#f-repoName', 'sklad-novy');
    await page.waitForFunction(() => !document.getElementById('err-repoName'));
    assert.equal(await page.locator('[data-action="open-create"].primary').count(), 1);
    await ctx.close();
  });

  test('the person said no on GitHub: to the sign-in, to the project, to our app. Every time the page says what to do and nothing starts', async () => {
    const { ctx, page } = await open({ refuse: 'denied' });
    await page.fill('#f-description', IDEA); await solo(page); await press(page, 'next'); await press(page, 'login');
    await says(page, 'err.denied');
    assert.equal(await page.locator('[data-action="login"].primary').count(), 1);
    back().refuse = ''; back().cancel = true;
    await press(page, 'login');
    await opens(ctx, page, 'open-create');
    assert.equal(await page.locator('.link[data-action="open-create"]').count(), 1, 'the project was not made: the way back to GitHub is there');
    await press(page, 'open-install'); // cancelled there, back to the wizard without anything
    await page.waitForSelector('[data-action="open-install"]:not([disabled])');
    assert.equal(back().starts, 0);
    back().cancel = false;
    await opens(ctx, page, 'open-create');
    await press(page, 'open-install');
    await page.waitForSelector('#screen-building');
    await ctx.close();
  });

  test('the installation could not start, or failed: said on the page, with the way on', async () => {
    const { ctx, page } = await open({ start: [503, { error: 'template-not-ready' }] });
    await toClaude(ctx, page);
    await says(page, 'err.notReady');
    back().start = null;
    await press(page, 'retry-finish');
    await says(page, 'building.claude.wait');
    back().install = 'failed';
    await says(page, 'building.failed.title');
    assert.equal(await page.getAttribute('.failure a.primary', 'href'), 'https://github.com/jana/x/issues/1');
    assert.equal(await page.locator('a[href^="https://claude.ai/new"]').count(), 0);
    await ctx.close();
  });

  test('another AI: from the last step to its page and back', async () => {
    const { ctx, page } = await open({ install: 'done' });
    await toClaude(ctx, page);
    await press(page, 'other-ai');
    await page.waitForSelector('#screen-ai input[value="copilot"]');
    await press(page, 'use-claude');
    await page.waitForSelector('a[data-action="open-claude"]');
    assert.equal(back().starts, 1);
    await ctx.close();
  });
});
