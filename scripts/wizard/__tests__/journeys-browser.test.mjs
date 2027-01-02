// The ways of people through the whole wizard, with the config that is published (Filip, 1 January 2027: what can be found before a live trial is found here). A new screen or a new choice = a new way in this file first.
// Every way below was a defect found by the independent check of 0.14.0 or in a live trial. The made-up server: three-steps-harness.mjs.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { json, toTab, wiz } from './helpers.mjs';
import { IDEA, NAME, rig, SKIP } from './three-steps-harness.mjs';

const cs = json('locales/cs/wizard.json'), FIRM = 'teamwain-firma', DEFAULTS = 'teamwain.wizard.defaults', FILE_KEY = 'teamwain.wizard.file';
const FILE = { name: 'sklad.csv', mimeType: 'text/csv', buffer: Buffer.from('Kód;Cena\na;1\n') };
const WHO = wiz('langs').markOf('jana'), ME = { place: 'me', who: WHO };

for (const companies of [false, true]) describe(`ways through the wizard, companies ${companies ? 'on' : 'off'}`, { skip: SKIP }, () => {
  const { open, press, says, pick, back } = rig();
  /** A person signed in on the first screen; `kept` = what this browser remembers. */
  const enter = async (o = {}, kept = null, context = {}) => {
    const all = await open({ signInFirst: true, account: true, companies, firm: FIRM, firmMake: 'now', ...o }, '', context);
    if (kept) await all.page.evaluate(([k, d]) => localStorage.setItem(k, JSON.stringify(d)), [DEFAULTS, kept]);
    await all.page.waitForSelector('#screen-signin'); await press(all.page, 'login'); await all.page.waitForSelector('#f-description'); return all;
  };
  const create = async (page, idea = IDEA) => { await page.fill('#f-description', idea); await press(page, 'next'); };
  const started = async (page) => { for (let i = 0; i < 150 && !back().starts; i += 1) await page.waitForTimeout(20); };
  const over = async ({ ctx, errors }) => { assert.deepEqual(errors, []); await ctx.close(); };

  test('a new person for themselves: "Create", one answer whose it is, and the project is made', async () => {
    const all = await enter(), { page } = all; await create(page); await page.waitForSelector('#owner-switch');
    if (!companies) { assert.match(await page.textContent('#app h2'), new RegExp(cs['owner.whose.title'].replace('?', '\\?'))); assert.ok(await page.locator('#owner-switch.main').count(), 'the way on leads'); }
    await page.waitForTimeout(550); await press(page, 'switch-owner'); await page.waitForSelector('#screen-building'); assert.deepEqual(back().makes, [NAME], 'without another press'); await over(all);
  });
  for (const width of [390, 1280]) test(`who is signed in is in sight on every tab and leads to "Sign out" at ${width} px`, async () => {
    const all = await open({ signInFirst: true, account: true, companies, firm: FIRM }, '', { viewport: { width, height: 800 } }), { page } = all;
    await page.waitForSelector('#screen-signin'); assert.equal(await page.isVisible('#who'), false, 'nobody is signed in'); await press(page, 'login'); await page.waitForSelector('#f-description');
    for (const tab of ['create', 'apps', 'settings']) { await toTab(page, tab); assert.equal(await page.textContent('#who'), 'jana'); assert.ok(await page.isVisible('#who')); }
    assert.equal(await page.getAttribute('#who', 'aria-label'), cs['project.signedIn'].replace('{login}', 'jana'));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'nothing runs out of the page'); await toTab(page, 'create'); await page.click('#who'); await page.waitForSelector('#side [data-action="sign-out"]');
    await page.screenshot({ path: `/tmp/who-${width}.png` }); await over(all);
  });
  test('the next app of the same person: nothing is asked', async () => {
    const all = await enter({}, ME), { page } = all; await create(page); await page.waitForSelector('#screen-building'); assert.deepEqual(back().makes, [NAME]); assert.doesNotMatch(await page.evaluate((k) => localStorage.getItem(k), DEFAULTS), /jana/, 'the name of the account is not written down'); await over(all);
  });
  test('somebody else in the same browser is asked again', async () => {
    const all = await enter({ login: 'petr' }, { place: 'me', who: WHO, company: 'jeji-firma' }), { page } = all; await create(page); await page.waitForSelector('#owner-switch'); await page.waitForTimeout(300);
    assert.deepEqual(back().makes, []); if (companies) assert.equal(await page.inputValue('#f-company'), ''); await over(all);
  });
  for (const way of ['the same tab', 'a new tab']) test(`an idea of one person, then somebody else signs in (${way}): whose the project is, is asked again`, async () => {
    const all = await enter({}, ME), { ctx, page } = all; await page.fill('#f-description', IDEA); await page.waitForFunction(() => JSON.parse(localStorage.getItem('teamwain.wizard.draft') || '{}').placeBy); back().login = 'petr'; await page.evaluate(() => localStorage.removeItem('teamwain.wizard.session')); // the first one has signed out (CH56: one sign-in for all the tabs)
    let at = page; if (way === 'a new tab') { at = await ctx.newPage(); await at.goto(page.url()); } else await page.reload();
    await at.waitForSelector('#screen-signin'); await press(at, 'login'); await at.waitForSelector('#f-description'); await press(at, 'next'); await at.waitForSelector('#owner-switch'); await at.waitForTimeout(300); assert.deepEqual(back().makes, []); await over(all);
  });
  for (const width of [390, 1280]) test(`a double click on "Create" at ${width} px answers nothing on the next page`, async () => {
    const all = await enter({}, null, { viewport: { width, height: 800 } }), { page } = all; await page.fill('#f-description', IDEA); await page.dblclick('[data-action="next"]'); await page.waitForSelector('#owner-switch'); await page.waitForTimeout(700); assert.deepEqual(back().makes, []); assert.ok(await page.locator('#owner-switch').count()); await over(all);
  });
  test('an app that is not set up is opened, then "New app": the new idea gets a project of its own', async () => {
    const all = await enter({ mine: ['sklad'], made: true, project: 'sklad', installed: true, install: 'pending' }, ME), { page } = all; await toTab(page, 'apps'); await page.click('#app-sklad'); await page.waitForSelector('#screen-project'); await page.waitForFunction(() => JSON.parse(sessionStorage.getItem('teamwain.wizard.draft')).projectName === 'sklad');
    await toTab(page, 'apps'); await page.waitForSelector('.app-card.fresh'); await press(page, 'create-app'); await create(page); await page.waitForSelector('#screen-building'); assert.deepEqual(back().makes, [NAME]); await started(page); assert.doesNotMatch(back().sent, /"repo":"sklad"/); await over(all);
  });
  test('the same with "back to the idea" in place of "New app"', async () => {
    const all = await enter({ mine: ['sklad'], made: true, project: 'sklad', installed: true, install: 'pending' }, ME), { page } = all; await toTab(page, 'apps'); await page.click('#app-sklad'); await page.waitForSelector('#screen-project'); await page.waitForFunction(() => JSON.parse(sessionStorage.getItem('teamwain.wizard.draft')).projectName === 'sklad');
    if (await page.locator('[data-action="back"]').count()) { await press(page, 'back'); await create(page); await page.waitForSelector('#screen-building'); assert.deepEqual(back().makes, [NAME]); } await over(all);
  });
  test('the list fails just when a card is opened: the page does not wait for ever', async () => {
    const all = await enter({ mine: ['sklad'] }, ME), { page } = all; await toTab(page, 'apps'); await page.waitForSelector('#app-sklad'); back().mine = 502; await page.click('#app-sklad'); await page.waitForSelector('#f-repoName'); await over(all);
  });
  test('a picked file: the language waits for it, in Settings too', async () => {
    const all = await enter(), { page } = all, frame = await pick(page, FILE); await toTab(page, 'settings'); if (!await page.isVisible('#f-lang')) await page.click('#set-basic');
    assert.ok(await page.isDisabled('#f-lang')); await toTab(page, 'create'); assert.equal(await frame.locator('#consent').count(), 1); await over(all);
  });
  test('an approved file on its way and "New app": the file is not thrown away, the page says why it waits', async () => {
    const all = await enter({ install: 'running', mine: [] }, ME), { page } = all; await page.fill('#f-description', IDEA); const frame = await pick(page, FILE); await frame.check('#consent'); await page.waitForFunction((k) => sessionStorage.getItem(k), FILE_KEY);
    await press(page, 'next'); await page.waitForSelector('#screen-building'); await started(page); await toTab(page, 'apps'); await page.waitForSelector('.app-card.fresh'); await press(page, 'create-app'); await says(page, 'building.file.sending');
    assert.ok(await page.evaluate((k) => sessionStorage.getItem(k), FILE_KEY)); await over(all);
  });
  test('the hours changed while Claude is being connected: the message says those of the installation', async () => {
    const all = await enter({ hours: true, install: 'done' }, { ...ME, window: 'always' }), { page } = all, hours = async () => new URL(await page.getAttribute('a[data-action="open-claude"]', 'href')).searchParams.get('q'); await create(page); await page.waitForSelector('a[data-action="open-claude"]'); const before = await hours();
    await toTab(page, 'settings'); await page.click('#set-hours > summary'); await page.selectOption('#f-window-from', '7'); await page.selectOption('#f-window-to', '22'); await toTab(page, 'create'); assert.equal(await hours(), before);
    assert.equal(await page.evaluate((k) => JSON.parse(localStorage.getItem(k)).window, DEFAULTS), '7-22', 'kept for the next app'); await over(all);
  });
  test('a finished app is visited and only the language changes: the other choices stay', async () => {
    const all = await enter({ mine: ['sklad'], made: true, installed: true, issue: true, install: 'done', ai: 'done', connected: true, hour: true, project: 'sklad' }, { ...ME, audience: 'team', devices: 'phone' }), { page } = all;
    await toTab(page, 'apps'); await page.click('#app-sklad'); await page.waitForSelector('#screen-building'); await toTab(page, 'settings'); if (!await page.isVisible('#f-lang')) await page.click('#set-basic'); await page.selectOption('#f-lang', 'de'); await page.waitForFunction(() => document.documentElement.lang === 'de');
    assert.deepEqual(await page.evaluate((k) => { const d = JSON.parse(localStorage.getItem(k)); return [d.audience, d.devices, d.place]; }, DEFAULTS), ['team', 'phone', 'me']); await over(all);
  });
  test('loaded again on every screen: nothing is lost and nothing is made twice', async () => {
    const all = await enter({ install: 'done' }, ME), { page } = all; await page.fill('#f-description', IDEA); await page.reload(); await page.waitForSelector('#f-description'); assert.equal(await page.inputValue('#f-description'), IDEA);
    await press(page, 'next'); await page.waitForSelector('#screen-building'); await started(page); await page.reload(); await page.waitForSelector('#screen-building'); assert.deepEqual([new Set(back().makes).size, back().issues], [1, 1]); await over(all);
  });
  if (companies) {
    test('a finished app of the company is opened, then "New app": the new idea gets a project of its own in the company', async () => {
      const all = await enter({ mine: [`${FIRM}/sklad`], made: true, installed: true, issue: true, install: 'done', ai: 'done', connected: true, owner: FIRM, project: 'sklad' }, { place: 'company', company: FIRM, who: WHO }), { page } = all;
      await toTab(page, 'apps'); await page.click(`[data-repo="${FIRM}/sklad"]`); await page.waitForFunction(() => !document.querySelector('#tabs [data-tab="apps"][aria-current]')); await page.waitForTimeout(600);
      await toTab(page, 'apps'); await page.waitForSelector('.app-card.fresh'); Object.assign(back(), { made: false, installed: false, issue: false }); await press(page, 'create-app'); await page.waitForSelector('#f-description'); await create(page); await page.waitForSelector('#screen-building'); assert.deepEqual(back().makes, [`${FIRM}/${NAME}`]); await over(all);
    });
    test('the place is changed in Settings on the second step: the button there works', async () => {
      const all = await enter(), { page } = all; await create(page); await page.waitForSelector('#f-company'); await toTab(page, 'settings'); await page.click('[name="place"][value="company"]'); await page.fill('#f-place', FIRM); await toTab(page, 'create');
      await page.waitForSelector('[data-action="make-project"]:not([disabled])'); assert.equal(await page.inputValue('#f-company'), FIRM);
      await toTab(page, 'settings'); await page.click('[name="place"][value="me"]'); await toTab(page, 'create'); await page.waitForSelector('[data-action="make-project"]:not([disabled])'); await press(page, 'make-project'); await page.waitForSelector('#screen-building'); assert.deepEqual(back().makes, [NAME]); await over(all);
    });
    test('the place is changed in Settings after "back": the project goes where Settings say', async () => {
      const all = await enter({ account: false }, ME), { page } = all; await create(page); await page.waitForSelector('#screen-project'); await press(page, 'back'); await page.waitForSelector('#f-description');
      await toTab(page, 'settings'); await page.click('[name="place"][value="company"]'); await page.fill('#f-place', FIRM); await toTab(page, 'create'); await press(page, 'next'); await page.waitForSelector('#screen-building'); assert.deepEqual(back().makes, [`${FIRM}/${NAME}`]); await over(all);
    });
  }
});
