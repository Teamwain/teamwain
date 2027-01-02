// T133 (#1289): the card "Should your colleagues use it too?" in a real browser, on a phone and on a computer: signed out, loaded again in the middle, both plans, sixteen languages. Made-up server, GitHub and Cloudflare; skipped without Playwright.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { SETUP_KEY } from '#core/office/actions.mjs';
import { DEPLOY_KEY } from '#core/office/deploy-key.mjs';
import { ADMIN, DEPLOY, TOKEN } from '#core/office/__tests__/fake-cloudflare.mjs';
import { office, ready } from './office-harness.mjs';
import { json, wiz, stepsCfg, tongue, toTab } from './helpers.mjs';
import { rig, SKIP } from './three-steps-harness.mjs';

const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }, LANGS = wiz('langs').LANGS;
/** The last page of a finished project, as this tab keeps it; `data` = the answer about shared data in the first step. */
const draft = (data, kind) => ({ since: 1, screen: 'building', solo: true, projectName: 'stock', started: 'stock', startedAi: 'claude', startedBy: 'owner', ideaFor: 'stock', build: { kind, description: 'Co kde leží', data }, aiChoice: 'claude', aiWindow: 'always', done: { login: 'owner', pulpitUrl: '', isPrivate: true } });

describe('the card in the browser', { skip: SKIP }, () => {
  const { open, press, opens, says, back } = rig();
  async function last(h, { data = 'shared', kind = 'tool', context = {}, on = true, older = false } = {}) {
    const t = await open({ login: 'owner', office: on ? h.ask : null, ai: 'done', install: 'done', issue: true, made: true, installed: true, project: 'stock' }, '', context);
    if (older) await t.page.route('**/js/model.js', async (r) => { const res = await r.fetch(); await r.fulfill({ contentType: 'text/javascript', body: (await res.text()).replace('sharedLater: sharedLater, ', '') }); });
    await t.page.evaluate((d) => sessionStorage.setItem('teamwain.wizard.draft', JSON.stringify(d)), draft(data, kind)); await t.page.reload(); await says(t.page, 'building.done.title'); return t;
  }
  const fits = async (page, why) => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false, why);
  const shot = async (page, name) => { if (process.env.OFFICE_SHOTS) await page.screenshot({ path: `${process.env.OFFICE_SHOTS}/${name}.png`, fullPage: true }); };

  test('off: the page has no card', async () => { const { ctx, page, errors } = await last(ready(), { on: false }); assert.equal(await page.locator('#office, [data-action^="office-"]').count(), 0); assert.deepEqual(errors, []); await ctx.close(); });

  for (const [name, context] of [['phone', PHONE], ['wide', {}]]) test(`${name}: from the card to the end`, async () => {
    const h = ready({ keys: {} }); h.s.files.main['wrangler.toml'] = 'name = "stock"\n'; const { ctx, page, left, errors } = await last(h, { context: { ...context, permissions: ['clipboard-read', 'clipboard-write'] } }), at = async (key, file) => { await says(page, key); await fits(page, key); await shot(page, `${name}-${file}`); };
    await at('office.offer', '0'); await press(page, 'office-open'); await press(page, 'office-login'); await at('office.account', '1'); assert.deepEqual(h.calls, []);
    await opens(ctx, page, 'office-account'); await page.waitForSelector('.btn.main[data-action="office-next"]'); await press(page, 'office-next'); await at('office.key1', '2');
    await opens(ctx, page, 'office-cloudflare'); await page.waitForSelector('.btn.main[data-action="office-github"]'); await press(page, 'office-copy'); await says(page, 'office.key.copied'); assert.equal(await page.evaluate(() => navigator.clipboard.readText()), SETUP_KEY); await opens(ctx, page, 'office-github'); await page.waitForSelector('.btn.main[data-action="office-saved"]');
    await page.reload(); await says(page, 'office.key1'); await page.waitForSelector('.btn.main[data-action="office-saved"]'); await press(page, 'office-saved'); await at('office.key2', '3'); await press(page, 'office-saved'); await at('office.step4', '3b'); await opens(ctx, page, 'office-cloudflare'); await page.waitForSelector('.btn.main[data-action="office-saved"]'); await page.reload(); await says(page, 'office.step4'); await press(page, 'office-saved'); await at('office.twice', '4');
    await press(page, 'office-on'); await says(page, 'office.email.err'); assert.equal(await page.evaluate(() => document.activeElement.id), 'office-email'); await page.fill('#office-email', ADMIN); await page.check('#office-sensitive'); await tongue(page, 'de'); await page.waitForFunction(() => document.documentElement.lang === 'de'); assert.deepEqual([await page.inputValue('#office-email'), await page.isChecked('#office-sensitive')], [ADMIN, true]); await tongue(page, 'cs'); await says(page, 'office.twice');
    await press(page, 'office-on'); await at('office.key.missing', '5'); h.s.keys = { [SETUP_KEY]: TOKEN, [DEPLOY_KEY]: DEPLOY }; await press(page, 'office-saved'); await at('office.desk.text', '6'); await page.click('#office-fold-0 summary'); await fits(page, 'the whole plan'); await shot(page, `${name}-7`);
    await page.reload(); await says(page, 'office.desk.text'); await page.dblclick('[data-action="office-yes"]'); await at('office.app.text', '8'); assert.equal(h.words(h.task('setup').number).length, 2, 'one yes behind the key, one to the plan'); assert.match(h.task('app').body, /sensitive: yes/);
    await press(page, 'office-yes'); await at('office.done.people', '9'); await page.click('#office-fold-0 summary'); await fits(page, 'the words of the project'); assert.deepEqual(h.s.cf.started, ['stock']);
    assert.ok(left.some((u) => u.startsWith('https://dash.cloudflare.com/profile/api-tokens?')) && left.includes('https://github.com/owner/stock/settings/secrets/actions/new')); const kept = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }])); assert.ok(!kept.includes(ADMIN)); assert.ok(!back().bodies.some((b) => b.includes(ADMIN)), 'our server got no address'); assert.equal(back().lent, back().given, 'every access was given back'); assert.deepEqual(errors, []); await ctx.close();
  });

  for (const [name, context] of [['phone', PHONE], ['wide', {}]]) test(`${name}: an app of the wizard is made ready for the colleagues first, also when shared data were asked for (T147)`, async () => { for (const data of ['none', 'shared']) {
    const h = office(), { ctx, page, errors } = await last(h, { data, kind: 'web', context }), at = async (key, file) => { await says(page, key); await fits(page, key); await shot(page, `${name}-convert-${file}`); };
    await press(page, 'office-open'); await press(page, 'office-login'); await says(page, 'office.account'); for (const b of ['office-next', 'office-saved', 'office-saved', 'office-saved']) await press(page, b); await page.fill('#office-email', ADMIN); await press(page, 'office-on'); await says(page, 'office.desk.text'); await page.dblclick('[data-action="office-yes"]'); await at('office.convert.data', '1');
    const ideas = () => [...h.s.issues.values()].filter((i) => i.body.startsWith('<!-- teamwain-office-app-idea')); for (let i = 0; i < 100 && !ideas().length; i += 1) await page.waitForTimeout(50);
    await page.reload(); await says(page, 'office.convert.text'); assert.equal(ideas().length, 1); const [n] = h.tasks(ideas()[0].number, 1); h.close(n); h.s.files.main['wrangler.toml'] = 'name = "stock"\n';
    await page.reload(); await at('office.app.text', '2'); await press(page, 'office-yes'); await at('office.done.people', '3'); assert.deepEqual(h.s.cf.started, ['stock']); assert.deepEqual(errors, []); await ctx.close();
  } });
  for (const [name, context] of [['phone', PHONE], ['wide', {}]]) test(`${name}: T147: "yes, shared" in Settings says what comes when; off, it says that shared data are not here yet; in sixteen languages it fits`, async () => {
    for (const on of [true, false]) { const { ctx, page, errors } = await open({ office: on ? office().ask : null, signedIn: true }, '', context); await page.evaluate(() => sessionStorage.setItem('teamwain.wizard.session', 'signed-session')); await page.reload(); await toTab(page, 'settings'); if (!await page.isVisible('#set-kind')) await page.click('#set-basic'); await page.click('#set-kind > summary'); assert.equal(await page.locator('#data-later').count(), 0); await page.locator('#f-data-shared').check(); await page.waitForFunction(() => document.querySelector('#f-data-shared').checked);
      const note = on ? '#data-later' : '#data-soon'; assert.equal(await page.locator(on ? '#data-soon' : '#data-later').count(), 0); for (const l of LANGS) { await page.selectOption('#f-lang', l); await page.waitForFunction((x) => document.documentElement.lang === x, l); assert.equal(await page.locator(note).count(), 1, l); await fits(page, l); } await shot(page, `${name}-later-${on}`); assert.deepEqual(errors, []); await ctx.close(); }
  });
  test('CH23: a project without the file: the way to add it fits a phone in every language, the link leads to GitHub and the steps go on behind it', async () => {
    const h = Object.assign(ready(), { says: false, on: false }), { ctx, page, left, errors } = await last(h, { context: PHONE }); await press(page, 'office-open'); await press(page, 'office-login'); await says(page, 'office.file.why'); await shot(page, 'phone-file');
    for (const l of LANGS) { await tongue(page, l); await page.waitForFunction((x) => document.documentElement.lang === x, l); await fits(page, l); } await tongue(page, 'cs'); await says(page, 'office.file.why');
    await opens(ctx, page, 'office-file'); assert.ok(left.some((u) => u.startsWith('https://github.com/owner/stock/new/main?filename='))); await page.waitForSelector('.btn.main[data-action="office-file-saved"]'); await press(page, 'office-file-saved'); await says(page, 'office.account'); assert.deepEqual([h.calls, errors], [[], []]); await ctx.close();
  });
  test('an app with its own sign-in (an older model.js): the project is read first, then one sentence, no button', async () => { const h = office(), { ctx, page, errors } = await last(h, { kind: 'web', older: true }); assert.equal(await page.locator('#office').count(), 0); await press(page, 'office-open'); await press(page, 'office-login'); await says(page, 'office.cannot'); await fits(page, 'cannot'); assert.equal(await page.locator('[data-action^="office-"]').count(), 0); assert.deepEqual(h.calls, []); assert.deepEqual(errors, []); await ctx.close(); });

  test('without the answer about shared data: one quiet line, the card behind a tap', async () => { const { ctx, page, errors } = await last(ready(), { data: 'none' }); assert.equal(await page.locator('#office').count(), 0); await press(page, 'office-open'); await press(page, 'office-login'); await says(page, 'office.account'); assert.deepEqual(errors, []); await ctx.close(); });

  test('the sign-in ends at the plan: said, and after it the same plan', async () => {
    const h = ready(), { ctx, page, errors } = await last(h); await press(page, 'office-open'); await press(page, 'office-login'); await says(page, 'office.account'); for (const b of ['office-next', 'office-saved', 'office-saved', 'office-saved']) await press(page, b); await page.fill('#office-email', ADMIN); await press(page, 'office-on'); await says(page, 'office.desk.text');
    back().signedIn = false; await press(page, 'office-yes'); await page.waitForSelector('[data-action="office-login"]'); assert.equal(h.s.cf.deployed.length, 0); await press(page, 'office-login'); await says(page, 'office.desk.text'); await press(page, 'office-yes'); await says(page, 'office.app.text'); assert.equal(h.s.cf.deployed.length, 4); assert.deepEqual(errors, []); await ctx.close();
  });

  test('sixteen languages, 390 and 1280 px: nothing sticks out in any state', async () => {
    const { ctx, page } = await open(), cfg = stepsCfg(), cat = Object.fromEntries(LANGS.map((l) => [l, json(`locales/${l}/wizard.json`)])); await page.waitForSelector('#screen-build');
    const task = (status, what, more) => ({ number: 1, url: 'https://github.com/owner/stock/issues/1', fields: { what }, print: '0a1b2c3d', text: 'a\n\n- https://dash.cloudflare.com/0123456789abcdef0123456789abcdef/workers/services/view/stock/production/builds/11111111-1111-4111-8111-111111111111\n\nb', last: 1, since: 0, by: 'yes', accounts: [], notes: '', status, ...more });
    const list = [{ open: false }, ...[1, 2, 3, 4, 5].map((step) => ({ step, wrong: true, said: 'office.key.copyFail' })), { off: true }, ...[false, true].map((idle) => ({ idle, went: { n: 7, of: 1, last: 0, at: 0 }, task: task('convert', 'app', { move: { number: 7, over: true, refused: false, tasks: 1, approved: 1 } }) })), ...['quiet', 'convert', 'done'].map((x) => ({ idle: true, late: true, task: task(x, 'app') })), { said: 'building.plan.failed', idle: true, task: task('convert', 'app', { move: { number: 7, over: true, refused: false, tasks: 1, approved: 1 } }) }, { unheard: true, task: task('making', 'app') }, { wrong: true, title: '', task: task('value', 'app') }, { task: task('trouble', 'setup', { edited: true }) }, { task: task('plan', 'setup', { text: 'Something has changed.\n\n### The plan\n\nb\n\nc' }) }, ...['quiet', 'busy', 'making', 'convert', 'cannot', 'plan', 'key1', 'key2', 'trouble', 'value', 'stopped', 'done'].flatMap((s) => ['setup', 'app'].map((w) => ({ late: true, folds: [true], task: task(s, w) }))), { task: task('account', 'setup', { accounts: [{ id: '1', name: `Pekárna ${'Novák '.repeat(12)}` }, { id: '2', name: 'x'.repeat(40) }] }) }];
    for (const width of [390, 1280]) { await page.setViewportSize({ width, height: 900 }); for (const l of LANGS) {
      const wide = await page.evaluate(([lang, dict, states, c]) => { document.documentElement.lang = lang; return states.map((o, i) => {
        const s = { ...window.WizardModel.initialState(lang), screen: 'building', solo: true, login: 'owner', handover: true, officeSetup: true, ideaFor: 'stock', ai: { choice: 'claude', window: 'always' } }; Object.assign(s.project, { name: 'stock', finished: 'stock', lookup: { exists: true, private: true } }); Object.assign(s.build, { kind: 'tool', data: 'shared' });
        s.progress = { steps: ['install', 'ai'].map((id) => ({ id, state: 'done' })), pulpitUrl: '' }; s.plan = window.WizardPlan.fresh('stock'); s.office = { ...window.WizardOffice.fresh('owner/stock'), open: true, ...o }; document.getElementById('app').innerHTML = window.WizardRender.render(s, dict, c);
        return !document.getElementById('office') || document.documentElement.scrollWidth > window.innerWidth ? i : -1; }).filter((i) => i >= 0); }, [l, cat[l], list, cfg]);
      assert.deepEqual(wide, [], `${l}, ${width} px`);
    } }
    await ctx.close();
  });
});
