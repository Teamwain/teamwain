// T149 (#1335): the way to a second app in a REAL browser, what is asked before anything is lost, and the new texts in every language on a phone and on a screen. Made-up server and GitHub; skipped without Playwright. Without a browser: live-walk.test.mjs. SHOTS=<folder> saves pictures.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { renderQuestion } from '#core/connections/format.mjs';
import { json, wiz } from './helpers.mjs';
import { NAME, rig, SKIP } from './three-steps-harness.mjs';

const LANGS = wiz('langs').LANGS, LINK = `#project=jana/${NAME}`, OLD = 'Docházka brigádníků.', DRAFT = 'teamwain.wizard.draft';
const READY = { ai: 'done', install: 'done', issue: true, made: true, installed: true, project: NAME };

describe('a second app, in a browser', { skip: SKIP }, () => {
  const { open, press, opens, says, toClaude, back, base } = rig();
  const toEnd = async () => { const t = await open(); await toClaude(t.ctx, t.page); back().install = 'done'; await opens(t.ctx, t.page, 'open-claude'); back().ai = 'done'; await says(t.page, 'building.done.title'); return t; };
  const empty = async (page) => { await page.waitForSelector('#f-description'); assert.equal(await page.inputValue('#f-description'), ''); };

  test('a finished project, also after the page is loaded again: one press and an empty first step', async () => {
    const { ctx, page, errors } = await toEnd(); await page.reload(); await says(page, 'building.done.title');
    await press(page, 'new-app'); await empty(page); await page.reload(); await empty(page);
    await page.fill('#f-description', OLD); assert.match(await page.evaluate((k) => localStorage.getItem(k), DRAFT), /Docházka/, 'the new idea is kept as always');
    assert.deepEqual([errors, back().starts], [[], 1]); await ctx.close();
  });

  test('an idea begun in another tab: asked first; back leads to it, "start over" to an empty page', async () => {
    const { ctx, page, errors } = await toEnd();
    const other = await ctx.newPage(); await other.goto(base()); await other.fill('#f-description', OLD); await other.close();
    await press(page, 'new-app'); await says(page, 'building.new.ask'); assert.equal(await page.evaluate(() => document.activeElement.id), 'new-app', 'the focus stays'); assert.match(await page.evaluate((k) => localStorage.getItem(k), DRAFT), /Docházka/, 'nothing is lost by the press alone');
    await press(page, 'new-app-back'); await page.waitForSelector('#f-description'); assert.equal(await page.inputValue('#f-description'), OLD);
    await page.goto(base() + LINK); await page.waitForSelector('[data-action="new-app"]'); await press(page, 'new-app'); await press(page, 'new-app-over'); await empty(page);
    assert.equal(await page.evaluate((k) => localStorage.getItem(k), DRAFT), null); assert.deepEqual(errors, []); await ctx.close();
  });

  test('a visit to a project with nothing begun: straight to an empty first step, the visit does not come back', async () => {
    const { ctx, page, errors } = await open(READY, LINK); await page.waitForSelector('[data-action="plan-look"]');
    await press(page, 'new-app'); await empty(page); await page.reload(); await empty(page); assert.deepEqual(errors, []); await ctx.close();
  });

  const DRAFT_PLAN = { plan: { does: ['Obchodník najde zakázku.'], who: 'Šest lidí.', data: 'Jména.', undo: 'Týden zpátky.', check: 'Zkouška.', flows: 'Nic nečte odjinud a nic neposílá.', steps: ['Seznam'], not: ['Fakturace'] }, links: [], questions: [{ text: 'Kdo smí mazat?', example: 'vedoucí' }] }, AT = '2026-12-27T08:00:00Z';
  /** The project has its plan: from now on it waits for the person. */
  const planned = () => { back().ideas = [{ number: 5, labels: [{ name: 'teamwain:idea' }], body: 'Zakázky' }]; back().said = [{ id: 1, body: renderQuestion(DRAFT_PLAN, { files: 0, lang: 'cs' }), author_association: 'OWNER', user: { login: 'jana', type: 'User' }, created_at: AT, updated_at: AT, html_url: `https://github.com/jana/${NAME}/issues/5#issuecomment-1` }]; };
  const states = (page) => page.$$eval('.progress.plan li', (all) => all.map((li) => li.className));

  for (const [width, height] of [[390, 844], [1280, 900]]) test(`the plan, ${width} px: said that it needs a press, the button in sight, "loading" after the sign-in, and the steps right after "yes" and after a reload`, async () => {
    const { ctx, page, errors } = await toEnd(); await page.setViewportSize({ width, height }); await page.evaluate(() => window.scrollTo(0, 0));
    await says(page, 'building.plan.tap'); const box = await page.locator('[data-action="plan-look"]').boundingBox(); assert.ok(box.y >= 0 && box.y + box.height <= height, `in sight without scrolling: ${JSON.stringify(box)}`);
    if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `t149-tap-${width}.png`) });
    planned(); let go; const held = new Promise((ok) => { go = ok; }); await ctx.route('**/handover', async (r) => { await held; await r.fallback(); });
    await press(page, 'plan-look'); await says(page, 'building.plan.loading'); const at = await page.locator('[data-action="plan-look"]').boundingBox(); assert.ok(at.y >= 0 && at.y + at.height <= height);
    if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `t149-loading-${width}.png`) });
    go(); await says(page, 'building.plan.title'); await press(page, 'plan-yes'); await says(page, 'building.plan.sent'); assert.deepEqual(await states(page), ['done', 'done', 'running', 'pending']);
    if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `t149-agreed-${width}.png`) });
    await page.reload(); await says(page, 'building.plan.sent'); assert.deepEqual(await states(page), ['done', 'done', 'running', 'pending'], 'read back from the project'); assert.deepEqual(errors, []); await ctx.close();
  });

  test('an answer to the plan is written and an idea is begun in another tab: "back" keeps the answer', async () => {
    const { ctx, page, errors } = await toEnd(); planned(); await press(page, 'plan-look'); await says(page, 'building.plan.title'); await page.fill('#plan-answer-0', 'vedoucí a já');
    const other = await ctx.newPage(); await other.goto(base()); await other.fill('#f-description', OLD); await other.close();
    await press(page, 'new-app'); await says(page, 'building.new.ask'); await press(page, 'new-app-back'); await page.waitForSelector('[data-action="new-app"]'); await page.waitForTimeout(300); assert.equal(await page.inputValue('#plan-answer-0'), 'vedoucí a já'); assert.deepEqual(errors, []); await ctx.close();
  });

  test('sixteen languages, 390 and 1280 px: nothing sticks out, and the row under a sentence stands apart from it', async () => {
    const { ctx, page } = await open(), cfg = json('wizard/config.json'), steps = (ai) => ({ steps: [{ id: 'install', state: 'done' }, { id: 'ai', state: ai }] });
    const list = [{ screen: 'project', login: null }, { screen: 'project', project: { lookup: { exists: false, make: 'allow', installationId: 7 } } }, { screen: 'building', progress: steps('pending') }, { screen: 'building', progress: steps('pending'), claudeOpened: 'stock', aiSlow: true }, { screen: 'building', progress: steps('done') }, { screen: 'building', progress: steps('done'), newAsk: 'idea' }];
    for (const width of [390, 1280]) { await page.setViewportSize({ width, height: 900 }); for (const l of LANGS) {
      const dict = json(`locales/${l}/wizard.json`);
      for (const [n, o] of list.entries()) {
        const { wide, gap } = await page.evaluate(([lang, words, x, c]) => {
          document.documentElement.lang = lang; const M = window.WizardModel, s = { ...M.initialState(lang), solo: true, login: 'jana', handover: true, ...x }; s.project = { ...M.initialState(lang).project, name: 'stock', ...x.project };
          document.getElementById('app').innerHTML = window.WizardRender.render(s, words, c); const hint = document.querySelector('.hint.after + .row');
          return { wide: document.documentElement.scrollWidth > window.innerWidth, gap: hint && hint.getBoundingClientRect().top - hint.previousElementSibling.getBoundingClientRect().bottom };
        }, [l, dict, o, cfg]);
        assert.equal(wide, false, `${l}, ${width} px, ${n}`); if (n === 0) assert.ok(gap >= 12, `${l}, ${width} px: ${gap}`);
        if (process.env.SHOTS && ['cs', 'de', 'ja'].includes(l)) await page.screenshot({ path: join(process.env.SHOTS, `t149-${n}-${l}-${width}.png`), fullPage: true });
      }
    } }
    const glued = await page.evaluate(([words, c]) => { // mutation: the page without the rule of app.css
      for (const sheet of document.styleSheets) for (let i = sheet.cssRules.length - 1; i >= 0; i -= 1) if (sheet.cssRules[i].selectorText === '.hint.after + .row') sheet.deleteRule(i);
      const M = window.WizardModel; document.getElementById('app').innerHTML = window.WizardRender.render({ ...M.initialState('cs'), solo: true, screen: 'project', project: { ...M.initialState('cs').project, name: 'stock' } }, words, c);
      const hint = document.querySelector('.hint.after + .row'); return hint.getBoundingClientRect().top - hint.previousElementSibling.getBoundingClientRect().bottom;
    }, [json('locales/cs/wizard.json'), cfg]);
    assert.ok(glued < 12, `without the rule they touch: ${glued}`);
    await ctx.close();
  });
});
