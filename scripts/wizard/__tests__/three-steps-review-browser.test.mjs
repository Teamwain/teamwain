// T100b (#1118), review round 1, in a REAL browser: the ways a person got stuck on the last step, two tabs at once, a new idea in a finished tab. Without a browser: three-steps-review.test.mjs.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { NAME, NO, SKIP, rig } from './three-steps-harness.mjs';

describe('the three steps, review round 1, in a browser', { skip: SKIP }, () => {
  const { solo, open, press, opens, says, toProject, toByHand, toClaude, back, base } = rig();
  const kept = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('teamwain.wizard.draft')));
  const running = (page) => page.waitForFunction(() => JSON.parse(sessionStorage.getItem('teamwain.wizard.draft'))?.started);
  const another = async (ctx) => { const page = await ctx.newPage(); await page.goto(base()); return page; };

  test('another account in a new tab gets a project step of its own; the browser keeps the name of the account and the signed number of the sign-in, never the one-time code', async () => {
    const { ctx, page } = await open();
    await toClaude(ctx, page); await running(page);
    assert.equal((await kept(page)).startedBy, 'jana');
    assert.doesNotMatch(await page.evaluate(() => JSON.stringify({ ...localStorage })), /one-time/);
    Object.assign(back(), { login: 'petr', made: false, installed: false, gone: true }); await page.evaluate(() => localStorage.removeItem('teamwain.wizard.session')); // the first one has signed out (CH56)
    const other = await another(ctx);
    await press(other, 'login');
    await other.waitForSelector('[data-action="make-project"].btn.main');
    assert.ok((await other.textContent('#project-name > summary')).endsWith(NAME));
    assert.deepEqual([back().starts, back().makes], [1, [NAME]], 'the click of the other person makes nothing here');
    await ctx.close();
  });

  test('a deleted project: said, and a new one can be made; a failed installation: a new project from every tab', async () => {
    const { ctx, page } = await open();
    await toClaude(ctx, page); await running(page);
    back().gone = true;
    await says(page, 'add.gone');
    await page.waitForSelector('[data-action="make-project"].btn.main');
    assert.equal((await kept(page)).started, ''); assert.equal(back().makes.length, 1, 'a new one only after a click');
    await ctx.close();
    const next = await open({ install: 'failed' });
    await toClaude(next.ctx, next.page);
    await says(next.page, 'building.failed.title');
    const other = await another(next.ctx);
    await says(other, 'building.failed.title'); // signed in already (CH56)
    await press(other, 'new-project');
    await other.waitForSelector('#screen-project');
    await other.waitForFunction((n) => document.querySelector('#project-name > summary')?.textContent.endsWith(n), `${NAME}-2`);
    await next.ctx.close();
  });

  test('an unfinished `?demo=1` leaves nothing for the real wizard, in a new tab or in the same one', async () => {
    const { ctx, page } = await open({}, '?demo=1');
    await page.fill('#f-description', 'Demo'); await press(page, 'next'); await solo(page);
    await press(page, 'make-project'); await page.waitForSelector('#screen-building');
    assert.equal(await kept(page), null);
    for (const real of [await another(ctx), page]) { await real.goto(base()); await real.waitForSelector('#screen-build'); assert.equal(await real.inputValue('#f-description'), ''); }
    await ctx.close();
  });

  for (const locks of [true, false]) test(`two tabs that wait for the same project start it once, ${locks ? 'with' : 'without'} Web Locks`, async () => {
    for (let round = 0; round < 3; round += 1) {
      const { ctx, page, errors } = await open({ startMs: 300, refuseMake: NO });
      if (!locks) await ctx.addInitScript(() => { Object.defineProperty(navigator, 'locks', { value: undefined }); });
      await toByHand(page); await opens(ctx, page, 'open-create');
      const other = await another(ctx);
      await other.waitForSelector('[data-action="open-install"]'); assert.equal(await other.locator('[data-action="login"]').count(), 0, 'one sign-in for both tabs (CH56)');
      await page.reload(); await page.waitForSelector('[data-action="open-install"]');
      back().installed = true;
      for (const p of [page, other]) { await p.waitForSelector('#screen-building'); await running(p); }
      assert.deepEqual([back().starts, errors], [1, []], `round ${round}`);
      await ctx.close();
    }
  });

  test('a reload while our server is broken: the page says it cannot connect, claims nothing, and one press goes on', async () => {
    const { ctx, page } = await open();
    await toClaude(ctx, page); await running(page);
    back().meFails = true;
    await page.reload(); await says(page, 'err.network');
    assert.equal(await page.locator('[data-action="retry-finish"]').count(), 0);
    back().meFails = false;
    await press(page, 'retry-gate'); await says(page, 'building.claude.wait');
    assert.equal(back().starts, 1);
    await ctx.close();
  });

  test('a finished tab: the sentence about connected applications asks for nothing; a new idea from the web starts from the first step', async () => {
    const { ctx, page } = await open({ install: 'done' });
    await toClaude(ctx, page); await opens(ctx, page, 'open-claude');
    assert.equal(await page.locator('#claude-apps').count(), 1);
    back().ai = 'done';
    await says(page, 'building.done.title');
    assert.equal(await page.locator('#claude-apps a, #claude-apps button, #claude-apps summary').count(), 0);
    await page.evaluate(() => { location.hash = 'idea=Rodinn%C3%BD%20kv%C3%ADz'; });
    await page.waitForSelector('#screen-build');
    assert.equal(await page.inputValue('#f-description'), 'Rodinný kvíz');
    await ctx.close();
  });

  const fresh = '[data-action="make-project"].btn.main:not([disabled])';
  test('T125, review: a click belongs to its tab and to its moment: a "no" on GitHub, a step back and a second tab make nothing without a new click', async () => {
    const { ctx, page } = await open({ refuse: 'denied', account: true }); // known here: the button leads to the sign-in, the person says no there
    await page.evaluate(() => localStorage.setItem('teamwain.wizard.over', '1')); await page.reload();
    await toProject(page); await press(page, 'make-project'); await says(page, 'err.denied');
    assert.equal(await page.evaluate(() => JSON.parse(sessionStorage.getItem('teamwain.wizard.draft')).ask), 0, 'forgotten also in the draft');
    Object.assign(back(), { refuse: null, signedIn: true }); await page.goto(`${base()}?again#code=one-time`); await page.waitForSelector(`button${fresh}`);
    assert.deepEqual([back().logins, back().makes], [1, []], 'signed in later: nothing is made by itself');
    await press(page, 'make-project'); await page.waitForSelector('#screen-building'); assert.deepEqual(back().makes, [NAME]);
    await ctx.close();
    const no = await open({ cancel: true });
    await toProject(no.page); await press(no.page, 'make-project');
    await no.page.waitForSelector('[data-action="make-project"].btn.main');
    const other = await another(no.ctx); // the shared storage of the browser knows the idea, never the click
    Object.assign(back(), { cancel: false, account: true });
    await press(other, 'login'); await other.waitForSelector(`button${fresh}`);
    assert.deepEqual([back().makes, (await kept(other)).ask], [[], 0], 'a plain sign-in makes nothing');
    await no.ctx.close();
  });

  test('T125, review: the sign-in ended right after the click: whoever signs in then, and whatever the idea is by then, nothing is made without a new click', async () => {
    const { ctx, page } = await open({ refuseMake: [401, { error: 'unauthorized' }] });
    await toProject(page); await press(page, 'make-project'); await page.waitForSelector('[data-action="login"]:not(.quiet)'); assert.deepEqual(back().makes, [NAME], 'asked once, refused');
    Object.assign(back(), { refuseMake: null, login: 'petr', makes: [] });
    await press(page, 'login'); await page.waitForSelector(`button${fresh}`); await page.waitForTimeout(300);
    assert.deepEqual(back().makes, [], 'somebody else: nothing is made for him by itself');
    await press(page, 'make-project'); await page.waitForSelector('#screen-building'); assert.equal(back().makes.length, 1);
    await ctx.close();
  });

  test('T125, review: the made project was deleted: the page offers to make it again', async () => {
    const { ctx, page } = await open({ gone: true });
    await toProject(page); await press(page, 'make-project'); await page.waitForSelector('[data-action="make-again"]');
    assert.equal(await page.locator('.btn.main[data-action="open-install"]').count(), 1, 'our app may only be missing in it');
    await press(page, 'make-again'); back().gone = false; await page.waitForSelector('#screen-building');
    assert.deepEqual(back().makes, [NAME, NAME]);
    await ctx.close();
  });

  test('T125, review: whoever does not want to let our app make projects goes on by hand', async () => {
    const { ctx, page } = await open({ account: true, agreed: false, signedIn: true });
    await page.evaluate(() => sessionStorage.setItem('teamwain.wizard.session', 'signed-session')); await page.reload();
    await toProject(page); await says(page, 'project.make.allow');
    await press(page, 'make-by-hand');
    await page.waitForSelector('[data-action="open-create"]');
    assert.deepEqual(back().makes, []);
    await ctx.close();
  });
});
