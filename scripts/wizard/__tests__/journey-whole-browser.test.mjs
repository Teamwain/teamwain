// The whole way of one person, from the idea to the finished app, with the config and the sign-in that are published (CH56, live trial 1. 1. 2027). Every screen had a test of its own and all were green, yet nobody could walk from one to the next:
// the page signed the person out when the building began. So here one page is walked to the very end, and what stands beside it (the gallery, a new tab, Settings) is looked at on the way.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { renderQuestion } from '#core/connections/format.mjs';
import { toTab, wiz } from './helpers.mjs';
import { catalogOf } from '../file-page.mjs';
import { ready } from './office-harness.mjs';
import { IDEA, NAME, rig, SKIP } from './three-steps-harness.mjs';

const cs = catalogOf('cs'), { MARKS } = wiz('plan-text'), WHO = wiz('langs').markOf('jana'), KEY = 'teamwain.wizard.session', AT = '2026-12-27T08:00:00Z';
const PLAN = { plan: { does: ['Zapíšete zakázku.'], who: 'Jen vy.', data: 'Jména.', undo: 'Koš.', check: 'Zkouška.', flows: 'Nic nečte odjinud a nic neposílá.', steps: ['Seznam'], not: ['Fakturace'] }, links: [], questions: [{ text: 'Kdo smí mazat?', example: 'vedoucí' }] };
const comment = (id, body, at = AT) => ({ id, body, author_association: 'OWNER', user: { login: 'jana', type: 'User' }, performed_via_github_app: { id: 1236702 }, created_at: at, updated_at: at, html_url: `https://github.com/jana/${NAME}/issues/5#issuecomment-${id}` });

describe('the whole way of one person', { skip: SKIP }, () => {
  const { open, press, opens, says, back } = rig(), later = (page) => page.clock.fastForward('02:05'), basic = async (page) => { await toTab(page, 'settings'); if (!await page.isVisible('#f-lang')) await page.click('#set-basic'); await page.waitForSelector('[data-action="sign-out"]'); };
  for (const [width, height] of [[390, 844], [1280, 900]]) test(`${width} px: idea, project, Claude, plan, building, finished app, with one sign-in`, async () => {
    const { ctx, page, errors } = await open({ signInFirst: true, account: true, stays: true, mine: [NAME], apps: [{ at: 'building', changed: 1 }] }, '', { viewport: { width, height } });
    await page.evaluate((d) => localStorage.setItem('teamwain.wizard.defaults', JSON.stringify(d)), { place: 'me', who: WHO });
    await page.waitForSelector('#screen-signin'); await press(page, 'login'); await page.waitForSelector('#f-description'); await page.clock.install();
    await page.fill('#f-description', IDEA); await press(page, 'next'); await page.waitForSelector('#screen-building'); back().install = 'done'; await page.clock.fastForward('00:10'); await page.waitForSelector('[data-action="open-claude"]:not([disabled])');
    await opens(ctx, page, 'open-claude'); back().ai = 'done'; await page.clock.fastForward('00:10'); await says(page, 'building.plan.soon');
    back().ideas = [{ number: 5, labels: [{ name: 'teamwain:idea' }], body: 'Zakázky' }]; back().said = [comment(1, renderQuestion(PLAN, { files: 0, lang: 'cs' }))]; await later(page); await says(page, 'building.plan.title');
    await press(page, 'plan-yes'); await says(page, 'building.plan.sent');
    back().said.push(comment(3, MARKS.done, '2026-12-27T10:00:00Z')); back().steps = [{ number: 6, title: 'První verze', body: 'x\n<!-- teamwain-idea-source: #5 -->', state: 'open', author_association: 'OWNER', user: { login: 'jana', type: 'User' }, labels: [{ name: 'prompt' }, { name: 'prompt:bezi' }], html_url: `https://github.com/jana/${NAME}/issues/6`, updated_at: new Date().toISOString() }];
    await later(page); await says(page, 'building.plan.done'); await later(page);
    const still = async (where) => { assert.deepEqual([back().outs, back().signedIn, back().logins], [0, true, 1], where); assert.ok(!(await page.textContent('body')).includes(cs['project.expired.button']), where); };
    await still('it is being built');
    await toTab(page, 'apps'); await page.waitForSelector(`#app-${NAME}`); assert.ok(!(await page.textContent('#side')).includes(cs['apps.signin'])); await basic(page); await toTab(page, 'create');
    const tab = await ctx.newPage(); await tab.goto(page.url()); await tab.waitForSelector('#tabs:not([hidden])'); await toTab(tab, 'apps'); await tab.waitForSelector(`#app-${NAME}`); assert.equal(back().logins, 1, 'a new tab asks for no sign-in'); await tab.close();
    Object.assign(back().steps[0], { state: 'closed', state_reason: 'completed', labels: [{ name: 'prompt' }, { name: 'prompt:slouceno' }] }); await later(page); await later(page);
    await page.waitForFunction((words) => words.some((w) => document.getElementById('app').textContent.includes(w)), [cs['building.steps.over'], cs['building.done.title']].filter(Boolean)); await still('it is finished');
    await basic(page); await press(page, 'sign-out'); await page.waitForSelector('#screen-signin'); assert.deepEqual(await page.evaluate((k) => [localStorage.getItem(k), sessionStorage.getItem(k)], KEY), [null, null]);
    assert.deepEqual(errors, []); await ctx.close();
  });
});

describe('a finished app of a company', { skip: SKIP }, () => {
  const { open, press, says, back } = rig(), FIRM = 'teamwain-firma', REF = `${FIRM}/sklad`;
  const there = { signInFirst: true, account: true, stays: true, companies: true, office: true, firm: FIRM, owner: FIRM, project: 'sklad', made: true, installed: true, issue: true, install: 'done', ai: 'done', connected: true, mine: [REF], apps: [{ at: '', changed: 1 }] };
  const none = async (method, url) => [200, url.pathname.endsWith('/comments') || url.pathname.endsWith('/issues') ? [] : {}];
  /** The last page of the app, as its own: not "another account", and with the way to the colleagues. */
  const own = async (page) => { await page.waitForSelector('#office-open'); const text = await page.textContent('#app'); assert.ok(!text.includes(cs['err.linkOther'])); assert.ok(!text.includes(cs['add.gone'])); };
  for (const trial of [false, true]) test(`from the gallery and from the link of GitHub, ${trial ? 'in the trial' : 'companies on'}: the same page, and a new tab asks for no sign-in`, async () => {
    const { ctx, page, errors } = await open({ ...there, ...(trial && { companies: false, trial: true }), office: ready().ask }); await page.waitForSelector('#screen-signin'); await press(page, 'login'); await page.waitForSelector('#f-description');
    await toTab(page, 'apps'); await page.waitForSelector('.app-card:not(.fresh)'); await page.click('.app-card:not(.fresh)'); await own(page); assert.ok(back().lookups.includes(REF));
    const tab = await ctx.newPage(); await tab.goto(`${new URL(page.url()).origin}/#project=${REF}`); await own(tab); assert.equal(back().logins, 1);
    await tab.click('#office-open'); await tab.waitForFunction((t) => document.getElementById('office')?.textContent.includes(t), cs['office.step1']); assert.deepEqual(errors, []); await ctx.close();
  });
  test('with companies off the link of a company still says that it is another account', async () => {
    const { ctx, page } = await open({ ...there, companies: false, office: none }); await page.waitForSelector('#screen-signin'); await press(page, 'login'); await page.waitForSelector('#f-description'); const tab = await ctx.newPage(); await tab.goto(`${new URL(page.url()).origin}/#project=${REF}`); await says(tab, 'err.linkOther'); await ctx.close();
  });
});
