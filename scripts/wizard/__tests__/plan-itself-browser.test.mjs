// T157 (#1357) in a real browser: the installation is done, the plan comes a few minutes later and shows up by itself, without a press and without GitHub. Made-up server and GitHub; skipped without Playwright.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { renderQuestion } from '#core/connections/format.mjs';
import { json, wiz, stepsCfg } from './helpers.mjs';
import { catalogOf } from '../file-page.mjs';
import { NAME, rig, SKIP } from './three-steps-harness.mjs';

const cs = catalogOf('cs'), LANGS = wiz('langs').LANGS, { MARKS } = wiz('plan-text'), AT = '2026-12-27T08:00:00Z';
const PLAN = { plan: { does: ['Obchodník najde zakázku.'], who: 'Šest lidí.', data: 'Jména.', undo: 'Týden zpátky.', check: 'Zkouška.', flows: 'Nic nečte odjinud a nic neposílá.', steps: ['Seznam'], not: ['Fakturace'] }, links: [], questions: [{ text: 'Kdo smí mazat?', example: 'vedoucí' }] };
const comment = (id, body, at = AT) => ({ id, body, author_association: 'OWNER', user: { login: 'jana', type: 'User' }, performed_via_github_app: { id: 1236702 }, created_at: at, updated_at: at, html_url: `https://github.com/jana/${NAME}/issues/5#issuecomment-${id}` });

describe('the plan shows up by itself', { skip: SKIP }, () => {
  const { open, press, opens, says, toClaude, back } = rig();
  /** To the last page with a sign-in that waits for the plan; the page is marked, so another load of it would be seen. */
  const toEnd = async (context) => {
    const t = await open({ hour: true }, '', context); await toClaude(t.ctx, t.page); back().install = 'done'; await t.page.waitForSelector('[data-action="open-claude"]:not([disabled])'); await t.page.clock.install(); await t.page.reload();
    await opens(t.ctx, t.page, 'open-claude'); back().ai = 'done'; await says(t.page, 'building.plan.soon');
    while (!back().given || back().given < back().lent) await t.page.waitForTimeout(20); await t.page.waitForTimeout(150); // the first look is over, the next one is set
    await t.page.evaluate(() => { window.sameLoad = true; }); return { ...t, logins: back().logins };
  };
  const later = (page) => page.clock.fastForward('02:05'), lacks = async (page, key) => assert.ok(!(await page.textContent('#app')).includes(cs[key]), key);
  const planned = () => { back().ideas = [{ number: 5, labels: [{ name: 'teamwain:idea' }], body: 'Zakázky' }]; back().said = [comment(1, renderQuestion(PLAN, { files: 0, lang: 'cs' }))]; };
  const shot = async (page, name) => { if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `t157-${name}.png`), fullPage: true }); };

  for (const [width, height] of [[390, 844], [1280, 900]]) test(`${width} px: the plan without a press, the answer, a page loaded again, and the sign-out once nothing is waited for`, async () => {
    const { ctx, page, errors, logins } = await toEnd({ viewport: { width, height } }); await lacks(page, 'building.plan.tap'); await shot(page, `soon-${width}`);
    planned(); await later(page); await says(page, 'building.plan.title'); assert.equal(await page.evaluate(() => window.sameLoad), true, 'the same page the whole time'); assert.equal(back().logins, logins); assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false); await shot(page, `plan-${width}`);
    await page.fill('#plan-answer-0', 'vedoucí a já'); await press(page, 'plan-yes'); await says(page, 'building.plan.sent'); assert.match(back().said[1].body, /^Ano, postavit\n1: vedoucí a já/); assert.equal(back().outs, 0, 'the steps are not made yet');
    await page.reload(); await says(page, 'building.plan.sent'); assert.equal(back().logins, logins, 'loaded again without a new sign-in'); assert.deepEqual([...new Set(back().refusals)], ['/api/me'], 'nothing else is asked for');
    back().said.push(comment(3, MARKS.done, '2026-12-27T10:00:00Z')); back().steps = [6, 7].map((number) => ({ number, title: `Krok ${number}`, body: 'x\n<!-- teamwain-idea-source: #5 -->', state: 'open', author_association: 'OWNER', user: { login: 'jana', type: 'User' }, labels: [{ name: 'prompt' }, { name: 'prompt:navrh' }], html_url: `https://github.com/jana/${NAME}/issues/${number}`, updated_at: new Date().toISOString() }));
    await later(page); await says(page, 'building.steps.title'); assert.equal(back().outs, 0, 'the steps wait for the person'); await press(page, 'steps-yes'); await says(page, 'building.steps.queued'); assert.deepEqual([back().puts, back().outs], [[6, 7], 0], 'nobody has taken them yet');
    back().steps[0].labels[1].name = 'prompt:bezi'; await later(page); await says(page, 'building.plan.done'); await page.waitForFunction(() => !sessionStorage.getItem('teamwain.wizard.session')); assert.deepEqual([back().outs, back().signedIn, back().lent], [1, false, back().given], 'signed out, and every access was given back');
    const { lent } = back(); await later(page); await later(page); assert.equal(back().lent, lent, 'nothing more is asked'); assert.deepEqual(errors, []); await ctx.close();
  });

  test('back from another tab: it looks at once', async () => {
    const { ctx, page, errors } = await toEnd(); planned(); await page.clock.fastForward('00:40'); await lacks(page, 'building.plan.title'); await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await says(page, 'building.plan.title'); assert.deepEqual(errors, []); await ctx.close();
  });

  test('the hour is over: the page says that it needs a press, goes nowhere by itself, and one press leads through the sign-in to the plan', async () => {
    const { ctx, page, errors, logins } = await toEnd(); Object.assign(back(), { signedIn: false, closing: false }); await later(page); await says(page, 'building.plan.tap'); await lacks(page, 'building.plan.soon'); await shot(page, 'over');
    assert.deepEqual([await page.evaluate(() => window.sameLoad), back().logins], [true, logins]); planned(); await press(page, 'plan-look'); await says(page, 'building.plan.title'); assert.equal(back().logins, logins + 1); assert.deepEqual(errors, []); await ctx.close();
  });

  test('another idea in that hour: the sign-in does not reach that far, so the page asks for a new one and the plan waits', async () => {
    const { ctx, page, errors } = await toEnd(); await press(page, 'add-wish'); await says(page, 'add.signin'); assert.equal(back().outs, 0); await press(page, 'back'); planned(); await later(page); await says(page, 'building.plan.title'); assert.deepEqual(errors, []); await ctx.close();
  });

  test('a new app in that hour: the old sign-in ends first, so the project step asks for a new one and does not say that somebody is signed in', async () => {
    const signed = cs['project.signedIn'].split('{')[0];
    for (const way of ['new-app', 'new-project']) {
      const { ctx, page, errors, logins } = await toEnd();
      if (way === 'new-project') await page.evaluate(() => { document.getElementById('app').insertAdjacentHTML('beforeend', '<button data-action="new-project">x</button>'); }); // the page offers it only after a failure
      const lookups = back().lookups.length; await press(page, way);
      if (way === 'new-app') { await page.waitForFunction(() => !window.sameLoad); await page.fill('#f-description', 'Rezervace místností.'); await press(page, 'next'); await page.waitForSelector('#screen-project'); if (await page.locator('#owner-switch:not(.quiet)').count()) await press(page, 'switch-owner'); }
      await page.waitForSelector('#screen-project'); await page.waitForTimeout(200);
      assert.deepEqual([back().outs, back().refusals.filter((p) => p !== '/api/me'), back().lookups.length, await page.evaluate(() => sessionStorage.getItem('teamwain.wizard.session'))], [1, [], lookups, null], way);
      await lacks(page, 'project.expired.title'); assert.ok(!(await page.textContent('#app')).includes(signed), way); assert.equal(back().logins, logins); await shot(page, way); assert.deepEqual(errors, []); await ctx.close();
    }
  });

  test('sixteen languages, 390 and 1280 px: nothing sticks out', async () => {
    const { ctx, page } = await open(), cfg = stepsCfg();
    for (const width of [390, 1280]) { await page.setViewportSize({ width, height: 900 }); for (const l of LANGS) for (const over of [false, true]) {
      const wide = await page.evaluate(([lang, words, c, late]) => { const M = window.WizardModel, s = { ...M.initialState(lang), solo: true, screen: 'building', login: 'jana', handover: true, sessionOver: late, progress: { steps: ['install', 'ai'].map((id) => ({ id, state: 'done' })) } }; s.project.name = 'stock'; document.documentElement.lang = lang; document.getElementById('app').innerHTML = window.WizardRender.render(s, words, c); if (!document.getElementById('app').textContent.includes(words[late ? 'building.plan.tap' : 'building.plan.soon'])) return 'not said'; return document.documentElement.scrollWidth > window.innerWidth; }, [l, json(`locales/${l}/wizard.json`), cfg, over]);
      assert.equal(wide, false, `${l}, ${width} px, ${over}`);
    } }
    await ctx.close();
  });
});
