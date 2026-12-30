// T156 (#1353): a finished step approved by one press in a REAL browser: what is new, "Approve and go on", the answer of the project, "I want something different". Made-up server and GitHub; skipped without Playwright.
// Without a browser: change.test.mjs. SHOTS=<folder> saves pictures.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { appMark } from '#adapters/deploy-pages/lib/app-link.mjs';
import { compareMark } from '#adapters/deploy-pages/lib/before-after.mjs';
import { parseApproval } from '#core/approval/overview-approval.mjs';
import { placeMark } from '#core/office/trial-push.mjs';
import { answerMark } from '../../workflows/approve-pr.mjs';
import { catalogOf } from '../file-page.mjs';
import { bot, SHA, WEB, world } from './change-world.mjs';
import { json, wiz } from './helpers.mjs';
import { NAME, rig, SKIP } from './three-steps-harness.mjs';

const LANGS = wiz('langs').LANGS, LINK = `#project=jana/${NAME}`, TRIAL = 'https://zakazky-zkouska.pekarna.workers.dev', cs = catalogOf('cs');
const shot = async (page, name) => { if (process.env.SHOTS) for (const [kind, width] of [['pocitac', 1280], ['telefon', 390]]) { await page.setViewportSize({ width, height: 900 }); await page.screenshot({ path: join(process.env.SHOTS, `t156-${name}-${kind}.png`), fullPage: true }); } };

describe('a finished step in a browser', { skip: SKIP }, () => {
  const { open, press, opens, says, toClaude, back } = rig(), heading = (page) => page.textContent('#app h2'), posts = () => back().change.comments.filter((c) => c.id === 70).map((c) => c.body);
  const visit = async (over, context) => { const t = await open(world(over), LINK, context); await press(t.page, 'plan-look'); await t.page.waitForSelector('#steps'); return t; };

  test('what is new, one press, the answer of the project, and then the next step: nobody opens GitHub', async () => {
    const { ctx, page, left, errors } = await visit(); assert.equal(await heading(page), cs['building.steps.ready.title']); assert.ok((await page.textContent('#steps')).includes('nahoře políčko')); assert.equal(await page.locator('#steps img').count(), 0); assert.equal(await page.evaluate(() => window.hacked), undefined);
    assert.equal(await page.getAttribute(`a:text-is("${cs['building.change.app']}")`, 'href'), `https://jana.github.io/${NAME}/preview/pr-20/`); assert.equal(await page.locator('#app .btn.main').count(), 1); assert.deepEqual(posts(), []); await shot(page, 'schvalit');
    await press(page, 'change-yes'); await says(page, 'building.change.sent.text'); assert.equal(posts().length, 1); assert.deepEqual(parseApproval(posts()[0]), { number: 20, sha: SHA }); await shot(page, 'odeslano');
    back().change.issue.state = 'closed'; back().steps[0].labels = [{ name: 'prompt' }, { name: 'prompt:slouceno' }]; await page.waitForFunction((t) => document.getElementById('app').textContent.includes(t), cs['building.change.passed'], { timeout: 25000 }); await shot(page, 'schvaleno');
    assert.equal(back().lent, back().given); assert.ok(!back().bodies.some((b) => /políčko|teamwain-overview/.test(b)), 'our server gets none of it'); assert.deepEqual(left, []); assert.deepEqual(errors, []); await ctx.close();
  });
  test('T185: "before and after" of the version that is approved, next to the app; the link of an older version is not shown', async () => {
    const over = (sha) => { const w = world(), url = `${WEB}/actions/runs/77/artifacts/5`; w.change.comments[1].body += '\n\n| Bod | Výsledek |\n|---|---|\n| Hledání najde zákazníka i bez háčků | ✅ ověřil jsem |\n| Seznam se dobře čte na telefonu venku na slunci | ⚠️ neověřeno, vyzkouší člověk |'; w.change.comments[2].body += `\n\n${compareMark(sha)}\n**[Před a po](${url})**: obrazovky`; return { change: w.change }; };
    const { ctx, page, errors } = await visit(over(SHA)), link = (p) => p.locator(`a:text-is("${cs['building.change.compare']}")`); assert.equal(await link(page).getAttribute('href'), `${WEB}/actions/runs/77/artifacts/5`); assert.equal(await page.locator('#change-unproved li').count(), 1); assert.equal(await page.locator('#app .btn.main').count(), 1);
    if (process.env.SHOTS) for (const width of [320, 390, 820, 1280]) { await page.setViewportSize({ width, height: 900 }); await page.screenshot({ path: join(process.env.SHOTS, `t185-karta-${width}.png`), fullPage: true }); }
    assert.deepEqual(errors, []); await ctx.close(); const old = await visit(over('b'.repeat(40))); assert.equal(await link(old.page).count(), 0); assert.equal(await old.page.locator('[data-action="change-yes"]').count(), 1); await old.ctx.close();
  });
  test('T229: a private project without Pages: the saved app of the version that is approved is next to "before and after"; the one of an older version is not shown', async () => {
    const over = (sha) => { const w = world(); w.change.comments[2].body = `<!-- teamwain-pr-preview -->\n${appMark(sha)}\n**[Otevřít appku](${WEB}/actions/runs/77/artifacts/5)**: zkouška\n\n${compareMark(SHA)}\n**[Před a po](${WEB}/actions/runs/77/artifacts/6)**: obrazovky`; return { change: w.change }; }, link = (p, key) => p.locator(`a:text-is("${cs[key]}")`);
    const { ctx, page, errors } = await visit(over(SHA)); assert.equal(await link(page, 'building.change.app').getAttribute('href'), `${WEB}/actions/runs/77/artifacts/5`); assert.equal(await link(page, 'building.change.compare').getAttribute('href'), `${WEB}/actions/runs/77/artifacts/6`); assert.equal(await page.locator('#app .btn.main').count(), 1);
    for (const width of [320, 390, 1280]) { await page.setViewportSize({ width, height: 900 }); assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${width} px`); if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `t229-karta-${width}.png`), fullPage: true }); }
    assert.deepEqual(errors, []); await ctx.close(); const old = await visit(over('b'.repeat(40))); assert.deepEqual([await link(old.page, 'building.change.app').count(), await link(old.page, 'building.change.compare').count()], [0, 1]); await old.ctx.close();
  });
  test('T259: the mark names this version, the branch holds another one, or cannot be read: no link, and the approval stays; after 15 minutes the card says what to do', async () => {
    const when = new Date(Date.now() - 16 * 60_000).toISOString(), mark = { ...bot, id: 40, body: `${placeMark({ number: 20, sha: SHA, url: TRIAL })}\nx`, created_at: when, updated_at: when };
    for (const [held, key, links] of [['b'.repeat(40), 'other', 0], ['', 'unsure', 0], ['', 'late', 0], [SHA, 'late', 1]]) {
      const w = world(); w.change.held = held; w.change.comments.push(mark); const { ctx, page, errors } = await visit({ change: w.change }); await says(page, `building.change.trial.${key}`);
      assert.equal(await page.locator(`#change-trial a[href^="${TRIAL}"]`).count(), links, key); assert.equal(await page.locator('[data-action="change-yes"]').count(), 1); await shot(page, `t259-${key}${held ? '' : '-nevidime'}`); if (!held) { await press(page, 'change-try'); await says(page, 'building.change.trial.asked'); assert.deepEqual(posts(), [`<!-- teamwain-trial v1 pr=20 sha=${SHA} -->\nDejte na zkoušku tuhle verzi.`]); } assert.deepEqual(errors, []); await ctx.close();
    }
  });
  test('T202: the trial: a link while exactly this version is there; else one press asks for it, approves nothing, and the link comes', async () => {
    const at = (id, number, sha) => ({ ...bot, id, body: `${placeMark({ number, sha, url: TRIAL })}\nx`, created_at: `2026-12-28T08:${id}:00Z`, updated_at: `2026-12-28T08:${id}:00Z`, issue_url: `https://api.github.com/repos/jana/${NAME}/issues/${number}` }), link = (p) => p.locator(`#change-trial a:text-is("${cs['building.change.trial']}")`);
    const w = world(), { ctx, page, errors } = await visit({ change: w.change, said: [...w.said, at(20, 21, 'b'.repeat(40))] }); assert.equal(await link(page).count(), 0); await says(page, 'building.change.trial.other'); await shot(page, 't202-jina');
    await press(page, 'change-try'); await says(page, 'building.change.trial.asked'); assert.deepEqual(posts(), [`<!-- teamwain-trial v1 pr=20 sha=${SHA} -->\nDejte na zkoušku tuhle verzi.`]); assert.equal(await page.locator('[data-action="change-yes"]').count(), 1); await shot(page, 't202-pozadano');
    back().change.comments.push({ ...at(30, 20, SHA), id: 72 }); back().change.held = SHA; await page.waitForFunction(() => document.querySelector('#change-trial a'), null, { timeout: 25000 }); assert.equal(await link(page).getAttribute('href'), `${TRIAL}/`); assert.equal(await page.locator('#app .btn.main').count(), 1); await shot(page, 't202-odkaz');
    for (const width of [320, 390, 1280]) { await page.setViewportSize({ width, height: 900 }); assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${width} px`); } assert.deepEqual(errors, []); await ctx.close();
  });
  test('T248: approved by the keyboard: the heading that says what happened gets the focus, so a screen reader reads it; a look without news moves nothing', async () => {
    const { ctx, page, errors } = await visit(), at = () => page.evaluate(() => [document.activeElement.localName, document.activeElement.textContent]);
    await page.focus('[data-action="change-yes"]'); await page.keyboard.press('Enter'); await says(page, 'building.change.sent.text'); assert.deepEqual(await at(), ['h2', cs['building.change.sent']]);
    await page.focus('[data-lang-select]'); back().change.comments.push({ ...bot, id: 71, body: `${answerMark(70)}\nTesty ještě nedoběhly.` }); await page.waitForFunction(() => document.getElementById('app').textContent.includes('Testy ještě nedoběhly.'), null, { timeout: 25000 }); assert.equal((await at())[0], 'select', 'who is elsewhere stays there'); assert.deepEqual(errors, []); await ctx.close();
  });
  test('the project says no: its words, and the way to GitHub', async () => {
    const { ctx, page } = await visit(); await press(page, 'change-yes'); await says(page, 'building.change.sent.text'); back().change.comments.push({ ...bot, id: 71, body: `${answerMark(70)}\n⏸️ Změnu jsem nezveřejnil. Testy ještě nedoběhly.` });
    await page.waitForFunction(() => document.getElementById('app').textContent.includes('Testy ještě nedoběhly.'), null, { timeout: 25000 }); assert.equal(await page.getAttribute(`a:text-is("${cs['building.steps.ready.open']}")`, 'href'), `${WEB}/pull/20`); await shot(page, 'odmitnuto'); await ctx.close();
  });
  test('"I want something different": one field, written as a return; a version that changed meanwhile is not approved', async () => {
    const { ctx, page } = await visit(); await page.click('#change-no summary'); await page.fill('#change-note', 'Větší písmo'); await shot(page, 'jinak'); await press(page, 'change-send'); await says(page, 'building.change.fixing.text'); assert.match(posts()[0], /^## RECENZE — oprav\n[\s\S]*Větší písmo[\s\S]*<!-- recenzent:a{40} -->$/); await shot(page, 'opravuje'); await ctx.close();
    const two = await visit(), next = 'b'.repeat(40); Object.assign(back().change, { head: next }); back().change.comments[1].body = `## RECENZE — schváleno (riziko A)\n<!-- recenzent:${next} -->`; await press(two.page, 'change-yes'); await says(two.page, 'building.change.changed'); assert.deepEqual(posts(), []); await two.ctx.close();
  });
  test('the sign-in ends when the building begins (T157) and once more over the finished step: each time the page offers a new one, and after it the same step waits for the same word', async () => {
    const { ctx, page, errors } = await open({ hour: true }); await toClaude(ctx, page); const w = world(); w.steps[0].labels[1].name = 'prompt:bezi';
    Object.assign(back(), { said: w.said, steps: w.steps, change: w.change, ideas: [{ number: 5, labels: [{ name: 'teamwain:idea' }], body: 'Zakázky' }], install: 'done' }); await opens(ctx, page, 'open-claude'); back().ai = 'done';
    await says(page, 'building.plan.done'); await page.waitForFunction(() => !sessionStorage.getItem('teamwain.wizard.session')); await page.waitForSelector('[data-action="plan-look"]'); assert.deepEqual([back().outs, back().signedIn], [1, false]); const { logins } = back();
    back().steps[0].labels[1].name = 'prompt:review'; await press(page, 'plan-look'); await page.waitForSelector('[data-action="change-yes"]'); assert.deepEqual([back().logins, back().outs, posts()], [logins + 1, 1, []], 'a finished step waits for the person: the sign-in stays');
    await page.click('#change-no summary'); await page.fill('#change-note', 'Větší písmo'); await press(page, 'change-yes'); await says(page, 'building.plan.unsent'); assert.deepEqual([posts(), await page.inputValue('#change-note'), await page.isVisible('#change-note')], [[], 'Větší písmo', true], 'T215: an approval does not throw away what is written');
    for (const action of ['change-yes', 'change-send']) { // the hour is over: neither press is lost in silence, nor called an approval
      const note = action === 'change-yes' ? '' : 'Větší písmo'; await page.fill('#change-note', note); Object.assign(back(), { signedIn: false, closing: false }); await press(page, action); await says(page, 'notoken.copilot.signin'); assert.deepEqual(posts(), []); const text = await page.textContent('#app'); for (const key of ['building.change.sent', 'building.change.passed', 'building.change.fixing']) assert.ok(!text.includes(cs[key]), key);
      assert.equal(await page.inputValue('#change-note'), note); assert.equal(await page.isVisible('#plan-copy'), !!note); await page.fill('#change-note', ''); assert.equal(await page.isVisible('#plan-copy'), false); await page.fill('#change-note', 'Větší písmo'); assert.equal(await page.isVisible('#plan-copy'), true, 'also what is written only now');
      await press(page, 'plan-look'); await page.waitForSelector('[data-action="change-yes"]'); assert.deepEqual(posts(), [], 'the sign-in itself approves nothing'); if (action === 'change-yes') await page.click('#change-no summary');
    }
    assert.equal(back().logins, logins + 3); await press(page, 'change-yes'); await says(page, 'building.change.sent.text'); assert.equal(posts().length, 1); assert.deepEqual(parseApproval(posts()[0]), { number: 20, sha: SHA }); assert.equal(back().lent, back().given); assert.deepEqual(errors, []); await ctx.close();
  });
  test('an older project and one whose version cannot be seen: the first keeps the way to GitHub, the second can be approved', async () => {
    const old = world(); old.change.start = []; const a = await visit({ change: old.change }); assert.equal(await a.page.locator('[data-action="change-yes"]').count(), 0); assert.equal(await a.page.locator('#app .btn.main').count(), 1); await a.ctx.close();
    const hidden = world(); hidden.change.head = ''; const b = await visit({ change: hidden.change }); assert.equal(await b.page.locator('[data-action="change-yes"]').count(), 1); await b.ctx.close();
  });
  test('CH13: a private project whose owner has not agreed to the new right: no approval here, the page says that it cannot see the step and leads to GitHub', async () => {
    const { ctx, page } = await visit({ change: world().change, isPrivate: true, noRight: true }), cat = json('locales/cs/wizard.json'), text = (await page.locator('#app').textContent()).replaceAll('\u00a0', ' ');
    assert.equal(await page.locator('[data-action="change-yes"]').count(), 0); for (const k of ['blind', 'github', 'accept']) assert.ok(text.includes(cat[`building.steps.${k}`]), k); assert.ok(!text.includes(cat['building.steps.ready.text']));
    assert.equal(await page.locator('#app .btn.main').getAttribute('href'), `${WEB}/pull/20`); assert.equal(await page.locator('#steps-accept a').getAttribute('href'), 'https://github.com/settings/installations/7/permissions/update'); await ctx.close();
  });
  test('sixteen languages, 320, 390, 820 and 1280 px, long words: nothing sticks out', async () => {
    const { ctx, page } = await open(), cfg = json('wizard/config.json'), long = 'Dlouhýnázevbezmezer'.repeat(6), part = { number: 20, step: 6, sha: SHA, lang: 0, url: `${WEB}/pull/20`, text: [long, 'a b'], app: `https://jana.github.io/${NAME}/preview/pr-20/`, said: '', back: true };
    const list = [{}, { compare: `${WEB}/actions/runs/77/artifacts/5`, unproved: [long, 'a b', long, 'c'] }, { app: `${WEB}/actions/runs/77/artifacts/5`, compare: `${WEB}/actions/runs/77/artifacts/6` }, { trial: 'other' }, { trial: 'asked' }, { trial: 'unknown', trialUnsent: true }, { trial: 'other', trialWhy: 'settings' }, { trial: 'other', trialWhy: 'tests' }, { trial: 'unsure', trialLate: true }, { trial: TRIAL, trialLate: true }, { trial: TRIAL, compare: `${WEB}/actions/runs/77/artifacts/6` }, { said: long }, { silent: true }, { back: false }, { state: 'sent' }, { state: 'fixing' }, { state: 'checking' }, { state: 'sensitive' }, { state: 'help' }].map((x) => ({ at: 'review', why: '', change: '', list: [{ number: 6, title: long, text: '', url: '', since: 0, state: 'review' }], part: { state: 'ready', ...part, ...x } }));
    list.push({ at: 'ready', passed: true, why: '', change: '', part: null, list: [{ number: 7, title: long, text: '', url: '', since: 0, state: 'ready' }] });
    for (const width of [320, 390, 820, 1280]) { await page.setViewportSize({ width, height: 900 }); const wide = await page.evaluate(([langs, dicts, all, c, name]) => {
      const bad = []; for (const l of langs) for (const steps of all) {
        const M = window.WizardModel, s = { ...M.initialState(l), screen: 'building', login: 'jana', handover: true, ai: { choice: 'claude', window: 'always' } }; Object.assign(s.project, { name, finished: name, lookup: { exists: true, private: true } });
        s.progress = { steps: ['install', 'ai'].map((id) => ({ id, state: 'done' })), pulpitUrl: '' }; s.plan = { ...window.WizardPlan.fresh(name), at: 'done', number: 5, steps, wantOpen: true, want: 'x' };
        document.documentElement.lang = l; document.getElementById('app').innerHTML = window.WizardRender.render(s, dicts[l], c); if (document.documentElement.scrollWidth > window.innerWidth) bad.push(`${l} ${steps.part?.state ?? steps.at}`);
      } return bad;
    }, [LANGS, Object.fromEntries(LANGS.map((l) => [l, json(`locales/${l}/wizard.json`)])), list, cfg, NAME]); assert.deepEqual(wide, [], `${width} px`); } await ctx.close();
  });
});
