// T100b (#1118): the three steps in a REAL browser with a made-up server and GitHub: from the idea to "nothing to do" without another question, a reload on every step, and what may go wrong on the way.
// Runs where Playwright is on the machine, otherwise it is skipped and says so. Without a browser: three-steps.test.mjs. SHOTS=<folder> saves pictures of the walk.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { IDEA, NAME, NO, SKIP, rig } from './three-steps-harness.mjs';

describe('the three steps, in a browser', { skip: SKIP }, () => {
  const { solo, open, press, opens, says, toProject, toClaude, toByHand, back, base } = rig();
  const summary = (page) => page.textContent('#project-name > summary');

  test('`?demo=1`: a new person gets from the idea to "nothing to do" without another question, on a screen and on a phone', async () => {
    await Promise.all([1280, 390].map(async (width) => {
      const { ctx, page, left, errors } = await open({}, '?demo=1', { viewport: { width, height: 900 } });
      let n = 0;
      const shot = async (name) => { n += 1; assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name); if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `${n}-${name}-${width}.png`), fullPage: true }); };
      await page.waitForSelector('#f-description');
      await page.fill('#f-description', IDEA);
      await shot('napad');
      await press(page, 'next'); await solo(page); await page.waitForSelector('[data-action="make-project"]'); await shot('projekt');
      await press(page, 'make-project'); await says(page, 'project.make.busy'); await shot('zaklada'); await page.waitForSelector('#screen-building'); await shot('chysta');
      await page.waitForSelector('a[data-action="open-claude"]'); await shot('claude');
      await press(page, 'open-claude'); await page.waitForSelector('.status'); await shot('ceka');
      await says(page, 'building.done.title'); await shot('hotovo');
      assert.deepEqual([left, errors, ctx.pages().length], [[], [], 1], 'nothing leaves the page');
      await ctx.close();
    }));
  });

  test('T125: one click, one page of GitHub, and the project is made; the page loaded again on every step: nothing is lost, nothing is made or started twice', async () => {
    const { ctx, page, left, errors } = await open({ makeMs: 400 });
    const where = async (screen) => { await page.waitForSelector(`#screen-${screen}`); await page.reload(); await page.waitForSelector(`#screen-${screen}`); };
    await page.fill('#f-description', IDEA);
    await where('build');
    assert.equal(await page.inputValue('#f-description'), IDEA);
    await press(page, 'next'); await solo(page); await where('project');
    assert.deepEqual(back().makes, [], 'nothing before the click');
    await press(page, 'make-project'); // GitHub installs our app, signs the person in and leads back; the project is made by itself then
    await says(page, 'project.make.busy'); assert.equal(await page.locator('.btn.main:not([disabled]), [data-action="back"], #owner-switch').count(), 0, 'nothing to press meanwhile');
    await page.reload(); // in the middle of it
    await where('building');
    assert.deepEqual([left, back().logins, new Set(back().makes)], [[], 0, new Set([NAME])], 'no page of GitHub to fill in, no sign-in of its own');
    await page.waitForFunction(() => JSON.parse(sessionStorage.getItem('teamwain.wizard.draft')).started, null, { timeout: 40_000 }); // the reload may have stopped the start on its way: it is sent again once a server at work would have answered (START_MS of draft.js, 20 s)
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
    const { ctx, page } = await open({ refuseMake: NO });
    await toByHand(page);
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
    const { ctx, page } = await open({ refuseMake: [401, { error: 'unauthorized' }] });
    await toProject(page);
    back().start = [401, { error: 'unauthorized' }];
    await press(page, 'make-project');
    await says(page, 'project.expired.title'); assert.equal(await page.locator('.btn.main:not([disabled])').count(), 1);
    back().refuseMake = null;
    await press(page, 'login'); await press(page, 'make-project'); // somebody else could have signed in: one more click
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
    const { ctx, page } = await open({ taken: [NAME, `${NAME}-2`, 'sklad'], account: true, signedIn: true });
    await page.evaluate(() => sessionStorage.setItem('teamwain.wizard.session', 'signed-session')); await page.reload(); // signed in and our app is there: nothing on GitHub at all
    await toProject(page);
    await page.waitForFunction((n) => document.querySelector('#project-name > summary')?.textContent.endsWith(n), `${NAME}-3`);
    await page.click('#project-name > summary');
    await page.fill('#f-repoName', 'sklad');
    await says(page, 'project.name.taken');
    assert.equal(await page.locator('.btn.main:not([disabled])').count(), 0);
    await page.fill('#f-repoName', 'sklad-novy');
    await page.waitForFunction(() => !document.getElementById('err-repoName'));
    await page.waitForSelector('[data-action="make-project"].btn.main:not([disabled])'); await page.waitForTimeout(800); assert.deepEqual(back().makes, [], 'a typed name makes nothing');
    back().hidden = ['sklad-novy']; // a project our app cannot see has the name: only GitHub knows
    await press(page, 'make-project'); await page.waitForSelector('#screen-building');
    assert.deepEqual([back().makes, back().project], [['sklad-novy'], 'sklad-novy-2']);
    await ctx.close();
  });

  test('T125: our app is on GitHub already but may not make projects yet: one confirmation there, in a new tab, and it goes on by itself', async () => {
    const { ctx, page, left } = await open({ account: true, agreed: false, signedIn: true });
    await page.evaluate(() => sessionStorage.setItem('teamwain.wizard.session', 'signed-session')); await page.reload();
    await toProject(page); await says(page, 'project.make.allow');
    await opens(ctx, page, 'make-project');
    assert.deepEqual([left, back().makes], [['https://github.com/settings/installations/7/permissions/update'], []]);
    back().agreed = true;
    await page.waitForSelector('#screen-building'); assert.deepEqual(back().makes, [NAME]);
    await ctx.close();
  });

  test('T125: a person who has our app but no sign-in here: the page for the first visit would lead nowhere, so there is a way beside it; a browser that finished a project offers the sign-in at once', async () => {
    const { ctx, page } = await open({ account: true });
    await toProject(page);
    const ways = (p) => p.locator('[data-action="make-project"], [data-action="login"]').evaluateAll((a) => a.map((x) => x.getAttribute('href')));
    assert.deepEqual(await ways(page), ['/api/install', '/api/login']);
    await press(page, 'login'); await page.waitForSelector('button[data-action="make-project"].btn.main'); assert.deepEqual([back().logins, back().makes], [1, []], 'a sign-in makes nothing');
    await press(page, 'make-project'); await page.waitForSelector('#screen-building'); assert.deepEqual(back().makes, [NAME]);
    const other = await open({ account: true }); await other.page.evaluate(() => localStorage.setItem('teamwain.wizard.over', '1')); await other.page.reload();
    await toProject(other.page); assert.deepEqual(await ways(other.page), ['/api/login']);
    await ctx.close(); await other.ctx.close();
  });

  test('T125: the answer about the made project gets lost: said, one press more, and there is still one project', async () => {
    const { ctx, page } = await open({ refuseMake: 'lost' });
    await toProject(page); await press(page, 'make-project');
    await says(page, 'err.network'); back().refuseMake = null;
    await page.waitForSelector('[data-action="make-project"].btn.main, #screen-building');
    if (await page.locator('[data-action="make-project"].btn.main').count()) await press(page, 'make-project');
    await page.waitForSelector('#screen-building'); assert.equal(back().project, NAME); assert.equal(back().starts <= 1, true);
    await ctx.close();
  });

  test('T125: GitHub does not let our server make it: said, and the old way with two pages of GitHub is there', async () => {
    const { ctx, page, left } = await open({ refuseMake: NO });
    await toByHand(page); await says(page, 'project.make.refused');
    await page.reload(); await page.waitForSelector('[data-action="open-create"]'); assert.equal(back().makes.length, 1, 'not tried again behind the back of the person');
    assert.equal(await page.inputValue('#f-repoName'), NAME);
    await opens(ctx, page, 'open-create');
    assert.match(left.at(-1), new RegExp(`github\\.com/new\\?.*name=${NAME}&visibility=private`));
    await says(page, 'project.waiting.repo');
    assert.equal(await page.title(), '▶ Pokračujte tady', 'T123: the tab calls the person back from GitHub');
    await press(page, 'open-install'); await page.waitForSelector('#screen-building'); assert.deepEqual([back().makes.length, back().project], [1, NAME]);
    await ctx.close();
  });

  test('the person said no on GitHub: to the sign-in, to the project, to our app. Every time the page says what to do and nothing starts', async () => {
    const { ctx, page } = await open({ refuse: 'denied', cancel: true, refuseMake: NO });
    await toProject(page); await press(page, 'make-project'); // cancelled on the page of our app: back without anything
    await page.waitForSelector('[data-action="make-project"].btn.main');
    await press(page, 'login');
    await says(page, 'err.denied');
    assert.equal(await page.locator('[data-action="make-project"].btn.main').count(), 1);
    back().refuse = '';
    await press(page, 'login'); // signed in, our app is not there
    await page.waitForSelector('a.btn.main[href*="target=1"]'); assert.deepEqual(back().makes, []);
    back().cancel = false; await press(page, 'make-project'); await page.waitForSelector('[data-action="open-create"]'); back().cancel = true;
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
    assert.equal(await page.getAttribute('.failure a.btn.main', 'href'), 'https://github.com/jana/x/issues/1');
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
