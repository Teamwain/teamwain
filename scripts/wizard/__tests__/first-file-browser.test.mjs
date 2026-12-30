// T100c (#1119): the file in the first step, in a REAL browser with a made-up server and GitHub: added with the idea, ticked once, it gets into the project by itself, once, before Claude can be opened. All people are made up.
// Runs where Playwright is on the machine, otherwise it is skipped and says so. Without a browser: first-file.test.mjs, soubor-prvni.test.mjs.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { workbook, vbaProject } from '../../../core/intake/__tests__/build.mjs';
import { IDEA, NO, SKIP, rig } from './three-steps-harness.mjs';

const KEY = 'teamwain.wizard.file', DRAFT = 'teamwain.wizard.draft';
const HIDDEN = ['Jana Nováková', 'Nováková', 'Zelenka', '48200', 'OdmenaNovakova', 'Mzdy_Novakova'];
const FILE = {
  name: 'Mzdy_Novakova.xlsm', mimeType: 'application/octet-stream',
  buffer: Buffer.from(workbook({
    sheets: [{ name: 'Jana Nováková', rows: [['Jméno', 'Zelenka', 'Datum'], ['Jana Nováková', 48200, 3], ['Petr Malý', 7777, { f: 'B2*48200' }]] }, { name: 'Přehled dat', rows: [['x']] }],
    vba: vbaProject({ ModulTicha: 'Sub OdmenaNovakova()\nRange("A1").Value = 1\nEnd Sub\n' }),
  })),
};

describe('the file in the first step, in a browser', { skip: SKIP }, () => {
  const { solo, open, press, opens, says, pick, back } = rig();
  const stored = (page) => page.evaluate(() => JSON.stringify([{ ...sessionStorage }, { ...localStorage }]));
  const waits = (page) => page.evaluate((k) => sessionStorage.getItem(k) !== null, KEY);
  const clean = (text) => { for (const h of HIDDEN) assert.ok(!text.includes(h), h); };
  /** From the first step to the last one, through both returns from GitHub. */
  const on = async (ctx, page) => { await solo(page); await press(page, 'next'); await press(page, 'make-project'); await page.waitForSelector('#screen-building'); };
  const approved = async (o) => { const all = await open(o); await all.page.fill('#f-description', IDEA); const frame = await pick(all.page, FILE); await frame.check('#consent'); await all.page.waitForFunction((k) => sessionStorage.getItem(k), KEY); return { ...all, frame }; };

  test('T140: the language is changed while the page for a file is still loading: no error, and the last language picked holds for the page and the file, however late another one comes', async () => {
    const { ctx, page, errors } = await open({}); await page.waitForSelector('#file-box iframe'); for (const l of ['en', 'de', 'fr', 'es']) await page.selectOption('[data-lang-select]', l);
    await ctx.route(/locales\/pl\/wizard/, async (r) => { await new Promise((ok) => { setTimeout(ok, 500); }); await r.continue(); }); const late = page.waitForResponse(/locales\/pl\/wizard/);
    await page.selectOption('[data-lang-select]', 'pl'); await page.selectOption('[data-lang-select]', 'de'); await late; await page.waitForTimeout(300);
    assert.deepEqual(await page.evaluate(() => [document.documentElement.lang, document.querySelector('[data-lang-select]').value, ...[...document.querySelectorAll('iframe')].map((f) => f.getAttribute('src'))]), ['de', 'de', 'soubor-de.html']); assert.deepEqual(errors, []); await ctx.close();
  });
  test('a workbook with macros -> the sign-in -> the project: handed over exactly once, before Claude opens, with nothing hidden in the text, in a storage or on our server', async () => {
    const { ctx, page, frame, errors } = await approved();
    const shown = await frame.textContent('#preview'), sentence = await frame.textContent('label:has(#consent)');
    clean(shown); clean(await stored(page));
    assert.ok(!(await page.evaluate((k) => JSON.stringify(localStorage).includes(k), 'Popis souboru')), 'only this tab holds the text');
    await press(page, 'next'); await press(page, 'back');
    await page.waitForSelector('.file-list'); await page.click('#file-look > summary');
    assert.equal(await page.textContent('#file-look .file-preview'), shown, 'what was approved can be read again');
    await on(ctx, page);
    assert.equal(await waits(page), true, 'it survived the way to GitHub');
    await page.waitForTimeout(300);
    assert.deepEqual([back().ideas.length, back().lent], [0, 0], 'not before the project is installed');
    assert.doesNotMatch(back().sent, /firstWin/, 'the AI waits for the file');
    back().install = 'done';
    await page.waitForSelector('a[data-action="open-claude"]');
    assert.equal(back().ideas.length, 1, 'Claude opens only after it');
    const [idea] = back().ideas;
    assert.ok(idea.body.includes(shown) && idea.body.includes(IDEA) && idea.body.includes(sentence));
    clean(JSON.stringify(idea)); clean(back().bodies.join('\n'));
    assert.ok(!back().bodies.some((b) => b.includes(shown.slice(0, 40))), 'our server never saw the text');
    assert.deepEqual([await waits(page), back().given], [false, 1], 'the text is deleted and the access given back');
    await page.reload(); await page.waitForSelector('a[data-action="open-claude"]');
    back().ai = 'done'; await says(page, 'building.done.title');
    assert.deepEqual([back().ideas.length, back().issues, errors], [1, 1, []]);
    await ctx.close();
  });

  test('without the tick nothing is stored and nothing leaves; "Continue" says so once and then goes on without the file; a tick taken back deletes the text', async () => {
    const { ctx, page, frame } = await approved();
    await page.click('label:has(#f-audience-team)');
    assert.equal(await frame.isChecked('#consent'), true, 'a repaint of the page around keeps the file');
    await frame.uncheck('#consent');
    await page.waitForFunction((k) => !sessionStorage.getItem(k), KEY);
    await press(page, 'next'); await says(page, 'build.file.unticked');
    assert.equal(await page.locator('#screen-build').count(), 1);
    back().install = 'done';
    await on(ctx, page);
    await page.waitForSelector('a[data-action="open-claude"]');
    assert.deepEqual([back().ideas.length, back().lent, await waits(page)], [0, 0, false]);
    assert.match(back().sent, /firstWin/, 'the idea alone is the first task');
    await ctx.close();
  });

  test('a project anybody can read: nothing is sent, the page says why, Claude stays closed; once it is private it goes by itself', async () => {
    const { ctx, page } = await approved({ isPrivate: false, install: 'done' });
    await on(ctx, page); await says(page, 'add.public.text');
    assert.deepEqual([back().ideas.length, await page.locator('a[data-action="open-claude"]').count(), await waits(page)], [0, 0, true]);
    back().isPrivate = true;
    await press(page, 'first-retry'); await page.waitForSelector('a[data-action="open-claude"]');
    assert.equal(back().ideas.length, 1);
    await ctx.close();
  });

  test('GitHub fails: said, nothing is lost, "Try again" makes one idea; "without the table" opens Claude and the last page asks for the file again', async () => {
    const { ctx, page } = await approved({ github: [500], install: 'done' });
    await on(ctx, page); await says(page, 'handover.error');
    assert.deepEqual([back().ideas.length, await waits(page)], [0, true]);
    await press(page, 'first-retry'); await says(page, 'building.file.sent');
    assert.equal(back().ideas.length, 1);
    await ctx.close();
    const two = await approved({ github: [500], install: 'done' });
    await on(two.ctx, two.page); await press(two.page, 'first-without');
    await two.page.waitForSelector('a[data-action="open-claude"]');
    back().ai = 'done'; await says(two.page, 'add.connected');
    assert.deepEqual([back().ideas.length, await waits(two.page)], [0, false]);
    await two.ctx.close();
  });

  test('the page is loaded again while the idea is on its way and the answer is lost: it is found in the project, not made twice', async () => {
    const { ctx, page } = await approved({ github: ['lost'], install: 'done' });
    await on(ctx, page);
    for (let i = 0; i < 100 && !back().ideas.length; i += 1) await page.waitForTimeout(50);
    await page.reload(); await page.waitForSelector('a[data-action="open-claude"]');
    assert.equal(back().ideas.length, 1);
    await ctx.close();
  });

  test('the sign-in ends before the text is there: a new one, and it goes by itself', async () => {
    const { ctx, page } = await approved();
    await on(ctx, page); await page.waitForFunction(() => JSON.parse(sessionStorage.getItem('teamwain.wizard.draft')).started);
    back().signedIn = false; back().install = 'done';
    await says(page, 'project.expired.title'); assert.equal(back().ideas.length, 0);
    await press(page, 'login'); await page.waitForSelector('a[data-action="open-claude"]');
    assert.equal(back().ideas.length, 1);
    await ctx.close();
  });

  test('another account in the same tab never gets the text of the first one', async () => {
    const { ctx, page } = await approved();
    await solo(page); await press(page, 'next'); back().refuseMake = NO; await press(page, 'make-project'); await page.waitForSelector('[data-action="open-create"]');
    back().login = 'petr'; await page.reload(); await page.waitForSelector('[data-action="open-create"], [data-action="make-project"]');
    assert.equal(await waits(page), false);
    await ctx.close();
  });

  test('the hours picked in the first step are the same in the installation and in the message for Claude; half a choice does not go on', async () => {
    const { ctx, page } = await open({ hours: true, install: 'done' });
    await page.fill('#f-description', IDEA); await page.click('#build-refine > summary');
    await page.selectOption('#f-window-from', '20'); await press(page, 'next'); await says(page, 'ai.window.need');
    await page.selectOption('#f-window-to', '6');
    await on(ctx, page);
    const message = new URL(await page.getAttribute('a[data-action="open-claude"]', 'href')).searchParams.get('q');
    assert.match(back().sent, /"aiWindow":"20-6","timezone":"Europe\/Prague"/); assert.match(message, /od 20 přes půlnoc do 6 .*Europe\/Prague/);
    assert.equal(await page.locator('[data-field^="window"]').count(), 0, 'not asked again');
    await ctx.close();
  });

  const startMs = 1500;
  test(`the page is loaded again while the server works on the start (${startMs} ms between its check and the issue): one installation`, async () => {
    const { ctx, page } = await open({ startMs });
    await page.fill('#f-description', IDEA); await on(ctx, page);
    for (let i = 0; i < 100 && !back().starts; i += 1) await page.waitForTimeout(20);
    await page.reload(); await page.waitForSelector('#screen-building');
    await page.waitForFunction(() => JSON.parse(sessionStorage.getItem('teamwain.wizard.draft')).started);
    assert.deepEqual([back().starts, back().issues], [1, 1]);
    await ctx.close();
  });

  /** A project that runs already, its AI connected: the first answer about the progress ends the sign-in. */
  const FINISHED = { made: true, installed: true, issue: true, install: 'done', ai: 'done' };
  const lands = async (page) => { await says(page, 'building.done.title'); await says(page, 'building.done.1.file'); assert.deepEqual([back().ideas.length, back().issues, await waits(page)], [1, 0, false]); assert.ok(back().ideas[0].body.includes(IDEA)); };
  test('a finished project: "I have a project already" or its name typed over: the text gets there before the sign-in ends', async () => {
    for (const way of ['came-back', 'next']) {
      const { ctx, page } = await approved({ ...FINISHED, project: 'moje-appka' });
      if (way === 'next') await solo(page);
      await press(page, way); await press(page, 'login');
      if (way === 'next') await page.click('#project-name > summary'); // the name is made for the person, so its field is folded (T125)
      await page.fill('#f-repoName', 'moje-appka'); await press(page, 'next'); await lands(page);
      await ctx.close();
    }
  });
  test('a finished project and GitHub fails: said with "Try again", still signed in, and then it gets there', async () => {
    const { ctx, page } = await approved({ ...FINISHED, project: 'moje-appka', github: [500] });
    await press(page, 'came-back'); await press(page, 'login'); await page.fill('#f-repoName', 'moje-appka'); await press(page, 'next');
    await says(page, 'handover.error'); assert.deepEqual([back().signedIn, await waits(page)], [true, true]);
    await press(page, 'first-retry'); await lands(page); await ctx.close();
  });

  test('back in the first step with another idea: the old text does not go; the file picked again brings the warning of the new idea', async () => {
    const { ctx, page } = await approved({ install: 'done' });
    await press(page, 'next'); await press(page, 'back'); await page.waitForSelector('.file-list');
    await page.fill('#f-description', 'Mzdy, rodná čísla a zdravotní stav.');
    await says(page, 'build.file.changed'); await page.waitForSelector('#file-box iframe');
    await press(page, 'next'); assert.equal(await page.locator('#screen-build').count(), 1);
    await page.fill('#f-description', IDEA); await page.waitForSelector('.file-list');
    await page.fill('#f-description', 'Mzdy, rodná čísla a zdravotní stav.');
    const frame = await pick(page, FILE);
    assert.equal(await waits(page), false); assert.ok(await frame.locator('#warning-payroll').count());
    await frame.check('#consent'); await page.waitForFunction((k) => sessionStorage.getItem(k), KEY);
    await on(ctx, page); await page.waitForSelector('a[data-action="open-claude"]');
    assert.equal(back().ideas.length, 1); assert.ok(back().ideas[0].body.includes('rodná čísla'));
    await ctx.close();
  });

  test('"Continue" while the file is being read waits for it', async () => {
    const { ctx, page } = await open(); await page.fill('#f-description', IDEA);
    const frame = await (await page.waitForSelector('#file-box iframe')).contentFrame(); await frame.waitForSelector('#file');
    await frame.evaluate(() => { const real = File.prototype.arrayBuffer; File.prototype.arrayBuffer = async function () { await new Promise((ok) => { window.readOn = ok; }); return real.call(this); }; });
    await frame.setInputFiles('#file', FILE); await frame.waitForFunction(() => window.readOn);
    for (let i = 0; i < 2; i += 1) { await press(page, 'next'); await says(page, 'build.file.reading'); assert.equal(await page.locator('#screen-build').count(), 1); }
    await frame.evaluate(() => window.readOn()); await frame.check('#consent');
    await page.waitForFunction((k) => sessionStorage.getItem(k), KEY); await press(page, 'next'); await page.waitForSelector('#screen-project');
    await ctx.close();
  });

  test('"Add a file" in the project while an approved text waits: one idea, the text is gone', async () => {
    const { ctx, page } = await approved({ ...FINISHED, ai: 'pending', project: 'moje-appka' });
    await press(page, 'came-back'); await press(page, 'login'); await page.fill('#f-repoName', 'moje-appka');
    await press(page, 'add-file');
    const frame = await (await page.waitForSelector('#add-box iframe')).contentFrame(); await frame.setInputFiles('#file', FILE); await frame.waitForSelector('#send');
    for (const box of await frame.locator('[id^="consent-"]').all()) await box.check();
    await frame.click('#send'); await page.waitForFunction((k) => !sessionStorage.getItem(k), KEY);
    await press(page, 'back'); await press(page, 'open-named'); await page.waitForSelector('a[data-action="open-claude"]');
    assert.equal(back().ideas.length, 1);
    await ctx.close();
  });

  test('the page is loaded again while GitHub is still writing the idea: looked for, sent once', async () => {
    const { ctx, page } = await approved({ github: ['slow'], install: 'done' });
    await on(ctx, page);
    for (let i = 0; i < 200 && !back().posts; i += 1) await page.waitForTimeout(20);
    await page.reload(); await page.waitForSelector('a[data-action="open-claude"]');
    assert.deepEqual([back().posts, back().ideas.length], [1, 1]);
    await ctx.close();
  });

  test('the start got a broken answer but the installation is there; hours changed since: the message for Claude says those of the installation', async () => {
    const { ctx, page } = await open({ hours: true, start: 'lost', install: 'done' });
    await page.fill('#f-description', IDEA); await page.click('#build-refine > summary');
    await page.selectOption('#f-window-from', '8'); await page.selectOption('#f-window-to', '16');
    await on(ctx, page); await says(page, 'ai.finish.failed');
    await press(page, 'back'); await press(page, 'back');
    if (!(await page.locator('#f-window-from').isVisible())) await page.click('#build-refine > summary');
    await page.selectOption('#f-window-from', '20'); await page.selectOption('#f-window-to', '6');
    await press(page, 'next'); await press(page, 'next');
    const message = new URL(await page.getAttribute('a[data-action="open-claude"]', 'href')).searchParams.get('q');
    assert.match(message, /od 8 do 16/); assert.deepEqual([back().issues, back().starts], [1, 1]);
    assert.equal(await page.evaluate((k) => JSON.parse(sessionStorage.getItem(k)).aiWindow, DRAFT), '8-16');
    await ctx.close();
  });
});
