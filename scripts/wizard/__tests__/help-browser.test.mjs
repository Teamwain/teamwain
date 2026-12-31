// T136 (#1292): "Something isn't working?" in a real browser, on a phone and on a computer: on every step, over repaints, copied, without our answers, in sixteen languages. Made-up server; skipped without Playwright.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { json, wiz } from './helpers.mjs';
import { IDEA, NAME, rig, SKIP } from './three-steps-harness.mjs';

const FILE = { name: 'tajne.csv', mimeType: 'text/csv', buffer: Buffer.from('Zákazník;Počet\nJana;5\nPetr;7\n') };
const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }, LANGS = wiz('langs').LANGS, { answers } = json('core/support/answers.json');

describe('the help in the browser', { skip: SKIP }, () => {
  const { open, press, toClaude, says } = rig();
  const box = '#ask-help-box', fits = async (page, why) => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false, why);
  const shot = async (page, name) => { if (process.env.HELP_SHOTS) await page.screenshot({ path: `${process.env.HELP_SHOTS}/${name}.png`, fullPage: true }); };
  const message = async (page) => new URL(await page.getAttribute(`${box} a[href^="https://claude.ai/new?q="]`, 'href')).searchParams.get('q');

  test('off: no button and no answers are loaded', async () => {
    const { ctx, page, errors } = await open(); const asked = []; page.on('request', (r) => asked.push(r.url())); await page.reload(); await page.waitForSelector('#screen-build');
    assert.equal(await page.locator('#ask-help').count(), 0); assert.ok(!asked.some((u) => u.includes('support/'))); assert.deepEqual(errors, []); await ctx.close();
  });

  for (const [name, context] of [['phone', PHONE], ['wide', {}]]) test(`${name}: on every step, and what was opened stays over the repaints`, async () => {
    const { ctx, page, left, errors } = await open({ help: true, install: 'running' }, '', { ...context, permissions: ['clipboard-read', 'clipboard-write'] });
    await page.click('#ask-help'); await page.waitForSelector(`${box} li`); await fits(page, 'step 1'); await shot(page, `${name}-1`);
    assert.match(await message(page), /: 1 \(/); assert.ok(!(await message(page)).includes(IDEA));
    await page.click('#ask-help-look summary'); assert.equal(await page.inputValue('#ask-help-message'), await message(page), 'the person sees exactly what is sent'); await fits(page, 'the message'); await shot(page, `${name}-1-message`);
    await page.click('#ask-help-copy'); await page.waitForFunction((t) => document.querySelector('#ask-help-box [role="status"]').textContent === t, json('locales/cs/wizard.json')['build.advisor.copied']); assert.equal(await page.evaluate(() => navigator.clipboard.readText()), await message(page)); assert.equal(await page.evaluate(() => document.activeElement.id), 'ask-help-copy');
    await press(page, 'next'); await page.waitForSelector('#err-description'); assert.match(await message(page), /build\.empty/, 'the message on the page');
    await toClaude(ctx, page); assert.equal(await page.locator('#ask-help').count(), 1); await page.click('#ask-help'); await page.waitForSelector(`${box} li`); assert.match(await message(page), /: 3 \(/, 'the way over GitHub loads the page again, so it starts closed'); await page.evaluate(() => { document.getElementById('ask-help-box').dataset.kept = 'yes'; }); await page.waitForTimeout(300); assert.equal(await page.getAttribute(box, 'data-kept'), 'yes', 'the asking about the progress does not build it anew'); await fits(page, 'step 3'); await shot(page, `${name}-3`);
    await page.click('#ask-help-look summary');
    await page.selectOption('[data-lang-select]', 'de'); await page.waitForFunction(() => document.querySelector('#ask-help')?.textContent.startsWith('Klappt')); assert.match(await message(page), /Deutsch \(de\)/); assert.equal(await page.evaluate(() => document.getElementById('ask-help-look').open), true); await page.selectOption('[data-lang-select]', 'cs'); await page.waitForFunction(() => document.querySelector('#ask-help')?.textContent.startsWith('Něco'));
    for (const secret of [IDEA, NAME, 'jana']) assert.ok(!(await message(page)).includes(secret), secret);
    await page.focus('#ask-help'); await page.keyboard.press('Enter'); assert.equal(await page.locator(box).count(), 0); assert.equal(await page.evaluate(() => document.activeElement.id), 'ask-help'); assert.equal(await page.getAttribute('#ask-help', 'aria-expanded'), 'false');
    assert.ok(!left.some((u) => /claude\.ai|chatgpt/.test(u)), 'nothing is sent before the person opens it'); assert.deepEqual(errors, []); await ctx.close();
  });

  test('our answers cannot be loaded: the message still says the place and the address, and the next opening asks again', async () => {
    const { ctx, page, errors } = await open({ help: true }); await page.route('**/support/answers.json', (r) => r.fulfill({ status: 500, body: '' }));
    await page.click('#ask-help'); await page.waitForSelector(box); assert.equal(await page.locator(`${box} li`).count(), 0); assert.match(await message(page), /hello@teamwain\.app/);
    await page.unroute('**/support/answers.json'); await page.click('#ask-help'); await page.click('#ask-help'); await page.waitForSelector(`${box} li`); assert.deepEqual(errors, []); await ctx.close();
  });

  test('a slow connection: the panel is there at once, the answers come later', async () => {
    const { ctx, page, errors } = await open({ help: true }); let go; const wait = new Promise((ok) => { go = ok; }); await page.route('**/support/answers.json', async (r) => { await wait; await r.continue(); });
    await page.click('#ask-help'); await page.waitForSelector(box); assert.equal(await page.locator(`${box} li`).count(), 0); assert.match(await message(page), /hello@teamwain\.app/);
    go(); await page.waitForSelector(`${box} li`); assert.ok((await message(page)).includes(answers[0].text)); assert.deepEqual(errors, []); await ctx.close();
  });

  test('older parts of the page from the memory of the browser: no help.js, an older render.js, an older catalog', async () => {
    const { ctx, page, errors } = await open({ help: true });
    await page.route('**/js/help.js', (r) => r.fulfill({ contentType: 'text/javascript', body: '' })); await page.reload(); await page.waitForSelector('#f-description'); assert.equal(await page.locator('#ask-help').count(), 0); await page.unroute('**/js/help.js');
    await page.route('**/locales/*/wizard.json', async (r) => { const res = await r.fetch(), dict = await res.json(); await r.fulfill({ json: Object.fromEntries(Object.entries(dict).filter(([k]) => !k.startsWith('help.'))) }); }); await page.reload(); await page.waitForSelector('#f-description'); assert.equal(await page.locator('#ask-help').count(), 0); await page.unroute('**/locales/*/wizard.json');
    await page.reload(); await page.waitForSelector('#ask-help'); await page.evaluate(() => { delete window.WizardRender.link; }); await page.click('#ask-help'); await page.waitForSelector(`${box} li`); assert.match(await message(page), /: 1 \(/); assert.deepEqual(errors, []); await ctx.close();
  });

  test('a wish that GitHub did not take: the message knows the problem, the written text stays and is not in it', async () => {
    const { ctx, page, errors } = await open({ help: true, install: 'done', ai: 'done', github: [500] }); await toClaude(ctx, page); await press(page, 'add-wish'); await page.waitForSelector('#screen-wish');
    if (!await page.locator('#wish').count()) { await page.click('#screen-wish [data-action="login"]'); await page.waitForSelector('#wish'); }
    await page.fill('#wish', 'tajné přání'); await page.click('#add-box button.btn.main'); await page.waitForFunction((t) => document.querySelector('#add-box [role="alert"]')?.textContent === t, json('locales/cs/wizard.json')['handover.error']);
    await page.click('#ask-help'); await page.waitForSelector(`${box} li`); assert.match(await message(page), /handover\.error/); assert.ok(!(await message(page)).includes('tajné')); assert.equal(await page.inputValue('#wish'), 'tajné přání'); assert.deepEqual(errors, []); await ctx.close();
  });

  test('a file that GitHub did not take, on its own screen: the message knows the problem and says nothing of the file', async () => {
    const { ctx, page, errors } = await open({ help: true, install: 'done', ai: 'pending', issue: true, made: true, installed: true, account: true, project: 'moje-appka', github: [500] });
    await press(page, 'came-back'); await press(page, 'login'); await page.fill('#f-repoName', 'moje-appka'); await press(page, 'add-file');
    const frame = await (await page.waitForSelector('#add-box iframe')).contentFrame(); await frame.setInputFiles('#file', FILE); await frame.waitForSelector('#send'); for (const tick of await frame.locator('[id^="consent"]').all()) await tick.check();
    await frame.click('#send'); await page.waitForFunction((t) => document.querySelector('#add-box [role="alert"]')?.textContent === t, json('locales/cs/wizard.json')['handover.error']);
    await page.click('#ask-help'); await page.waitForSelector(`${box} li`); const text = await message(page); assert.match(text, /: handover\.error\./); assert.ok(text.includes(answers.find((a) => a.id === 'not-sent').text)); assert.ok(!/tajn|Zákazník/.test(text)); assert.deepEqual(errors, []); await ctx.close();
  });

  test('T147: a wrong address of the website is not hidden behind a file nobody ticked; after "Continue" the file has the word', async () => {
    const { ctx, page, errors } = await open({ help: true }), code = async (re) => page.waitForFunction((x) => new RegExp(x).test(document.getElementById('ask-help-message')?.value), re), frame = await (await page.waitForSelector('#file-box iframe')).contentFrame();
    await page.fill('#f-description', IDEA); await frame.setInputFiles('#file', FILE); await frame.waitForSelector('[id^="consent"]'); await page.click('#ask-help'); await page.waitForSelector(`${box} li`); assert.doesNotMatch(await message(page), /build\./, 'the page has not said anything yet');
    await page.click('#build-help > summary'); await page.click('#f-web'); await page.keyboard.type('nonsense'); assert.doesNotMatch(await message(page), /build\./, 'still being typed'); await page.keyboard.press('Tab'); await code('build\\.web\\.bad'); assert.equal(await page.locator('#err-web').isVisible(), true);
    await press(page, 'next'); await says(page, 'build.file.unticked'); await code('build\\.file\\.unticked'); assert.deepEqual(errors, []); await ctx.close();
  });

  for (const [name, context] of [['phone', PHONE], ['wide', {}]]) test(`${name}: a wrong address of the website: the first press right from the field opens the help and it knows; an open one follows the field`, async () => {
    const { ctx, page, errors } = await open({ help: true }, '', { ...context, permissions: ['clipboard-read', 'clipboard-write'] }), pressAt = async (sel) => { await page.locator(sel).scrollIntoViewIfNeeded(); const b = await page.locator(sel).boundingBox(); await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page.mouse.down(); await page.waitForTimeout(50); await page.mouse.up(); };
    await page.click('#build-help > summary'); await page.waitForSelector('#f-web');
    const wrong = async (yes) => { await page.waitForFunction((y) => /build\.web\.bad/.test(document.getElementById('ask-help-message')?.value) === y, yes); assert.equal(await page.locator('#err-web').isVisible(), yes); assert.equal(/build\.web\.bad/.test(await message(page)), yes); };
    await page.click('#f-web'); await page.keyboard.type('nonsense'); await pressAt('#ask-help'); await page.waitForSelector(`${box} li`); await wrong(true); assert.equal(await page.evaluate(() => document.activeElement.id), 'ask-help');
    await page.fill('#f-web', 'www.company.com'); await wrong(false);
    await page.fill('#f-web', ''); await page.click('#f-web'); await page.keyboard.type('nonsense1'); await wrong(false); await page.keyboard.press('Tab'); await wrong(true);
    await page.fill('#f-web', 'www.company.com'); await wrong(false); await page.fill('#f-web', ''); await page.click('#f-web'); await page.keyboard.type('nonsense2');
    await pressAt('#ask-help-copy'); await wrong(true); await page.waitForFunction((t) => document.querySelector('#ask-help-box [role="status"]').textContent === t, json('locales/cs/wizard.json')['build.advisor.copied']); assert.equal(await page.evaluate(() => navigator.clipboard.readText()), await message(page));
    await page.fill('#f-web', 'www.company.com'); await wrong(false); await page.fill('#f-web', ''); await page.click('#f-web'); await page.keyboard.type('nonsense3');
    const [tab] = await Promise.all([ctx.waitForEvent('page'), pressAt('#ask-help-claude')]); await tab.waitForLoadState(); assert.match(new URL(tab.url()).searchParams.get('q'), /build\.web\.bad/, 'the link that was pressed leads to the new message'); assert.ok(!tab.url().includes('nonsense')); assert.deepEqual(errors, []); await ctx.close();
  });

  test('the sign-in was refused: the first answer is about it', async () => {
    const { ctx, page, errors } = await open({ help: true, refuse: 'denied' }); await page.evaluate(() => sessionStorage.clear()); await page.goto(`${page.url().split('#')[0]}#signin=denied`); await page.reload(); await says(page, 'err.denied');
    await page.click('#ask-help'); await page.waitForSelector(`${box} li`); assert.match(await message(page), /err\.denied/); assert.equal((await page.locator(`${box} li`).first().textContent()).replace(/\u00a0/g, ' '), json('locales/cs/wizard.json')['help.answer.sign-in']); assert.deepEqual(errors, []); await ctx.close();
  });

  test('sixteen languages, 320, 390 and 1280 px: nothing sticks out', async () => {
    const { ctx, page } = await open(), cat = Object.fromEntries(LANGS.map((l) => [l, json(`locales/${l}/wizard.json`)])), cfg = json('wizard/config.json'); await page.waitForSelector('#screen-build');
    for (const width of [320, 390, 1280]) { await page.setViewportSize({ width, height: 900 }); for (const l of LANGS) {
      const wide = await page.evaluate(([lang, dict, c, list]) => { document.documentElement.lang = lang; return [1, 2, 3, 4].filter((step) => { document.getElementById('app').innerHTML = `<section class="screen"><div>${window.WizardHelp.panel({ step, code: 'handover.error.public', lang, browser: 'Samsung Internet, computer' }, list, window.WizardRender.makeTr(dict), c, window.WizardRender, { open: true, look: true, note: 'build.advisor.copyFail' })}</div></section>`; return !document.querySelector('#ask-help-box li') || document.documentElement.scrollWidth > window.innerWidth; }); }, [l, cat[l], cfg, answers]);
      assert.deepEqual(wide, [], `${l}, ${width} px`);
    } }
    await ctx.close();
  });
});
