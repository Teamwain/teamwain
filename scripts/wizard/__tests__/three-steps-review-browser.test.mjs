// T100b (#1118), review round 1, in a REAL browser: the ways a person got stuck on the last step, two tabs at once, a new idea in a finished tab. Without a browser: three-steps-review.test.mjs.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { NAME, SKIP, rig } from './three-steps-harness.mjs';

describe('the three steps, review round 1, in a browser', { skip: SKIP }, () => {
  const { solo, open, press, opens, says, toProject, toClaude, back, base } = rig();
  const kept = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('teamwain.wizard.draft')));
  const running = (page) => page.waitForFunction(() => JSON.parse(sessionStorage.getItem('teamwain.wizard.draft'))?.started);
  const another = async (ctx) => { const page = await ctx.newPage(); await page.goto(base()); return page; };

  test('another account in a new tab gets a project step of its own; the browser keeps the name of the account, never a sign-in', async () => {
    const { ctx, page } = await open();
    await toClaude(ctx, page); await running(page);
    assert.equal((await kept(page)).startedBy, 'jana');
    assert.doesNotMatch(await page.evaluate(() => JSON.stringify({ ...localStorage })), /signed-session|one-time/);
    Object.assign(back(), { login: 'petr', made: false, installed: false, gone: true });
    const other = await another(ctx);
    await press(other, 'login');
    await other.waitForSelector('[data-action="open-create"].primary');
    assert.equal(await other.inputValue('#f-repoName'), NAME);
    assert.equal(back().starts, 1);
    await ctx.close();
  });

  test('a deleted project: said, and a new one can be made; a failed installation: a new project from every tab', async () => {
    const { ctx, page } = await open();
    await toClaude(ctx, page); await running(page);
    back().gone = true;
    await says(page, 'add.gone');
    await page.waitForSelector('[data-action="open-create"].primary');
    assert.equal((await kept(page)).started, '');
    await ctx.close();
    const next = await open({ install: 'failed' });
    await toClaude(next.ctx, next.page);
    await says(next.page, 'building.failed.title');
    const other = await another(next.ctx);
    await press(other, 'login'); await says(other, 'building.failed.title');
    await press(other, 'new-project');
    await other.waitForSelector('#screen-project');
    await other.waitForFunction((n) => document.getElementById('f-repoName')?.value === n, `${NAME}-2`);
    await next.ctx.close();
  });

  test('an unfinished `?demo=1` leaves nothing for the real wizard, in a new tab or in the same one', async () => {
    const { ctx, page } = await open({}, '?demo=1');
    await page.fill('#f-description', 'Demo'); await solo(page); await press(page, 'next');
    await press(page, 'open-create'); await press(page, 'open-install'); await page.waitForSelector('#screen-building');
    assert.equal(await kept(page), null);
    for (const real of [await another(ctx), page]) { await real.goto(base()); await real.waitForSelector('#screen-build'); assert.equal(await real.inputValue('#f-description'), ''); }
    await ctx.close();
  });

  for (const locks of [true, false]) test(`two tabs that wait for the same project start it once, ${locks ? 'with' : 'without'} Web Locks`, async () => {
    for (let round = 0; round < 3; round += 1) {
      const { ctx, page, errors } = await open({ startMs: 300 });
      if (!locks) await ctx.addInitScript(() => { Object.defineProperty(navigator, 'locks', { value: undefined }); });
      await toProject(page); await opens(ctx, page, 'open-create');
      const other = await another(ctx);
      await press(other, 'login'); await other.waitForSelector('[data-action="open-install"]');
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

  test('a finished tab: the one sentence about connected applications opens and stays open; a new idea from the web starts from the first step', async () => {
    const { ctx, page } = await open({ install: 'done' });
    await toClaude(ctx, page); await opens(ctx, page, 'open-claude');
    await page.click('#claude-apps > summary');
    back().ai = 'done';
    await says(page, 'building.done.title');
    assert.equal(await page.locator('#claude-apps[open]').count(), 1);
    await page.evaluate(() => { location.hash = 'idea=Rodinn%C3%BD%20kv%C3%ADz'; });
    await page.waitForSelector('#screen-build');
    assert.equal(await page.inputValue('#f-description'), 'Rodinný kvíz');
    await ctx.close();
  });
});
