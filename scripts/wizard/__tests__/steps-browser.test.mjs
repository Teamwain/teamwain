// T153 (#1339): from an agreed plan to "yes, build all the steps" in a REAL browser: the page never says that something is being built while the steps wait, and one press lets them go. Made-up server and GitHub; skipped without Playwright.
// Without a browser: steps.test.mjs. SHOTS=<folder> saves pictures.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { renderQuestion } from '#core/connections/format.mjs';
import { catalogOf } from '../file-page.mjs';
import { json, wiz } from './helpers.mjs';
import { NAME, rig, SKIP } from './three-steps-harness.mjs';

const LANGS = wiz('langs').LANGS, LINK = `#project=jana/${NAME}`, WEB = `https://github.com/jana/${NAME}`, READY = { ai: 'done', install: 'done', issue: true, made: true, installed: true, project: NAME, signedIn: true };
const TITLES = ['Přihlášení pro obchod', 'Seznam zakázek <img src=x onerror="window.hacked=1">', 'Hledání podle zákazníka', 'Přehled pro vedoucího', 'Zkouška, že cenu vidí jen obchod'], me = { author_association: 'OWNER', user: { login: 'jana', type: 'User' } };
const task = (n, label = 'prompt:navrh') => ({ ...me, number: 6 + n, title: TITLES[n], body: `x\n<!-- teamwain-idea-source: #5 -->`, state: 'open', labels: [{ name: 'prompt' }, { name: label }], html_url: `${WEB}/issues/${6 + n}`, updated_at: new Date().toISOString() });
const said = (id, body) => ({ ...me, id, body, performed_via_github_app: null, created_at: `2026-12-28T07:0${id}:00Z`, updated_at: `2026-12-28T07:0${id}:00Z`, html_url: `${WEB}/issues/5#issuecomment-${id}`, issue_url: `https://api.github.com/repos/jana/${NAME}/issues/5` });
const PLAN = renderQuestion({ plan: { does: ['Zakázky na jednom místě.'], who: 'Šest lidí.', data: 'Jména.', undo: 'Týden.', check: 'Zkouška.', flows: 'Nic nečte odjinud a nic neposílá.', steps: ['Seznam'], not: ['Platby'] }, links: [], questions: [] }, { files: 0, lang: 'cs' });
const AGREED = () => [said(1, PLAN), said(2, 'Ano, postavit'), said(3, '<!-- teamwain-idea v1 done -->\n- #6 Přihlášení\n\nČeká na vás, protože sahá na přihlašování; schválíte ho štítkem `prompt:pripraveno`.')];
const shot = async (page, name) => { if (process.env.SHOTS) for (const [kind, width] of [['pocitac', 1280], ['telefon', 390]]) { await page.setViewportSize({ width, height: 900 }); await page.screenshot({ path: join(process.env.SHOTS, `t153-${name}-${kind}.png`), fullPage: true }); } };

describe('the steps in a browser', { skip: SKIP }, () => {
  const { open, press, says, back } = rig();
  const visit = async (steps, more = {}) => { const t = await open({ ...READY, said: AGREED(), steps, ...more }, LINK); await press(t.page, 'plan-look'); await t.page.waitForSelector('#steps, .progress.plan'); return t; };
  const heading = (page) => page.textContent('#app h2'), names = (page) => page.$$eval('#steps li', (l) => l.map((x) => x.textContent)), cs = catalogOf('cs');

  test('five steps wait: said in the heading, nothing is written by looking; one press lets go all five and the page stops claiming anything more', async () => {
    const { ctx, page, errors } = await visit(TITLES.map((_, n) => task(n))); assert.equal(await heading(page), cs['building.steps.title']); assert.deepEqual(await names(page), TITLES); assert.ok(!(await page.textContent('#app')).includes(cs['building.plan.done']));
    assert.ok((await page.textContent('#steps')).includes('Čeká na vás, protože sahá na přihlašování.') && !(await page.textContent('#steps')).includes('štítk')); assert.equal(await page.locator('#steps img').count(), 0); assert.equal(await page.evaluate(() => window.hacked), undefined); assert.equal(await page.locator('#app .btn.main').count(), 1);
    await shot(page, 'ceka'); assert.deepEqual(back().puts, []); await press(page, 'steps-yes'); await says(page, 'building.steps.queued'); assert.deepEqual(back().puts, [6, 7, 8, 9, 10]); assert.ok(back().steps.every((i) => i.labels.map((l) => l.name).join() === 'prompt,prompt:pripraveno'));
    assert.ok(!(await page.textContent('#app')).includes(cs['building.plan.done']), 'nobody has taken a step yet'); assert.equal(await page.textContent('#sky h1'), cs['sky.steps.big']); await shot(page, 'pripraveno'); assert.equal(back().lent, back().given); assert.ok(!back().bodies.some((b) => /Přihlášení|přihlašování/.test(b)), 'our server got nothing of it'); assert.deepEqual(errors, []); await ctx.close();
  });
  test('it fails at the third one: exactly that is said, the rest is one press away', async () => {
    const { ctx, page, errors } = await visit(TITLES.map((_, n) => task(n)), { putFails: 8 }); await press(page, 'steps-yes'); await page.waitForFunction((t) => document.getElementById('app').textContent.includes(t), cs['building.steps.part'].replace('{done}', 2).replace('{all}', 5)); assert.deepEqual(await names(page), TITLES.slice(2)); assert.equal(await page.textContent('[data-action="steps-yes"]'), cs['project.check.retry']); await shot(page, 'cast');
    back().putFails = 0; await press(page, 'steps-yes'); await says(page, 'building.steps.queued'); assert.deepEqual(back().puts, [6, 7, 8, 8, 9, 10]); assert.deepEqual(errors, []); await ctx.close();
  });
  test('a step was rewritten since: nothing is let go, the new list is shown', async () => {
    const { ctx, page } = await visit([task(0), task(1)]); back().steps[0].title = 'Platby kartou'; await press(page, 'steps-yes'); await says(page, 'building.steps.changed'); assert.deepEqual(back().puts, []); assert.equal((await names(page))[0], 'Platby kartou'); await ctx.close();
  });
  test('the first one is finished: one button to the change; a step is really taken: only then "it is being built"', async () => {
    const pull = { ...me, number: 20, pull_request: {}, body: 'Refs #6', html_url: `${WEB}/pull/20` }, first = await visit([task(0, 'prompt:review'), task(1, 'prompt:pripraveno')], { ideas: [pull] }); assert.equal(await heading(first.page), cs['building.steps.ready.title']); assert.equal(await first.page.getAttribute('#app a.btn.main', 'href'), pull.html_url); await shot(first.page, 'hotovo'); await first.ctx.close();
    const { ctx, page } = await visit([task(0, 'prompt:bezi'), task(1, 'prompt:pripraveno')]); assert.ok((await page.textContent('#app .lead')).includes(cs['building.plan.done'])); await page.click('#app-open summary'); await page.selectOption('[data-lang-select]', 'en'); await page.waitForFunction((t) => document.querySelector('#app-open summary')?.textContent === t, catalogOf('en')['building.open.how']); assert.equal(await page.evaluate(() => document.querySelector('#app-open').open), true, 'a repaint does not fold it'); await page.selectOption('[data-lang-select]', 'cs'); await shot(page, 'stavi-se'); await ctx.close();
  });
  test('sixteen languages, 390 and 1280 px, long names: nothing sticks out', async () => {
    const { ctx, page } = await open(), cfg = json('wizard/config.json'), long = `${'Dlouhýnázevbezmezer'.repeat(6)} a <b>další</b>`, one = (state) => ({ number: 6, title: long, text: long, url: `${WEB}/issues/6`, state });
    const list = [['waiting', { why: 'W'.repeat(200), note: 'part', done: 2, all: 5 }], ['ready'], ['late'], ['running'], ['review', { change: `${WEB}/pull/20` }], ['stuck'], ['done'], ['done', { app: `${WEB}/actions/runs/1/artifacts/2`, keep: true, phone: true }], ['unsure']].map(([at, more]) => ({ at, why: '', change: '', list: [one({ late: 'ready', unsure: 'unknown' }[at] ?? at)], ...more }));
    for (const width of [390, 1280]) { await page.setViewportSize({ width, height: 900 }); const wide = await page.evaluate(async ([langs, dicts, all, c, name]) => {
      const bad = []; for (const l of langs) for (const steps of all) {
        const M = window.WizardModel, s = { ...M.initialState(l), screen: 'building', login: 'jana', handover: true, howOpen: true, pagesHow: true, moreOpen: true, ai: { choice: 'claude', window: 'always' } }; s.build.kind = 'web'; Object.assign(s.project, { name, finished: name, lookup: { exists: true, private: true } });
        s.progress = { steps: ['install', 'ai'].map((id) => ({ id, state: 'done' })), pulpitUrl: '' }; s.plan = { ...window.WizardPlan.fresh(name), at: 'done', number: 5, steps };
        document.documentElement.lang = l; document.getElementById('app').innerHTML = window.WizardRender.render(s, dicts[l], c);
        if (document.documentElement.scrollWidth > window.innerWidth) bad.push(`${l} ${steps.at}`);
      } return bad;
    }, [LANGS, Object.fromEntries(LANGS.map((l) => [l, json(`locales/${l}/wizard.json`)])), list, cfg, NAME]); assert.deepEqual(wide, [], `${width} px`); } await ctx.close();
  });
});
