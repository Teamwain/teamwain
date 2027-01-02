// T288 (#1653): the page shows the way of a company when our server says that the signed-in person is in the trial, and to nobody else. `companies` and `officeSetup` of config.json stay false.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { IDEA, NAME, SKIP, rig } from './three-steps-harness.mjs';
import { json, wiz } from './helpers.mjs';

const M = wiz('model'), D = wiz('draft'), IV = wiz('invite');
const store = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
const ME = { login: 'jana', uid: 5 }, YES = { ...ME, companies: true };
const flags = (s) => [s.companies, s.officeSetup === true, M.companyOf(s)];
const fresh = (o = {}) => ({ ...M.initialState('cs'), company: 'acme', ...o });

describe('what the page believes', () => {
  test('only a clear yes of the server opens the way; the next person without it does not have it', async () => {
    const config = json('wizard/config.json'); assert.deepEqual([config.companies, config.officeSetup], [false, false]);
    for (const me of [ME, { ...ME, companies: 'true' }, { ...ME, companies: 1 }]) { const s = fresh(); D.signedIn(s, me); assert.deepEqual(flags(s), [false, false, '']); }
    const s = fresh(); D.signedIn(s, YES); assert.deepEqual(flags(s), [true, true, 'acme']); D.signedIn(s, { login: 'petr', uid: 6 }); assert.deepEqual(flags(s), [false, false, '']);
    const all = fresh({ companies: true }); D.signedIn(all, ME); assert.equal(all.companies, true, 'switched on for everybody: the server says nothing about a trial');
    const said = (me) => IV.admit({ me: async () => me }, { sessionStorage: store() }); assert.deepEqual([await said(YES), await said(ME)], [YES, ME]);
  });
  test('an installation in the company keeps its account after a reload, for the one who started it; an idea alone does not', () => {
    const again = (o) => { const win = { sessionStorage: store(), localStorage: store() }, s = fresh(); D.signedIn(s, YES); s.build.description = IDEA; Object.assign(s.project, { name: NAME }, o); s.screen = 'building'; D.save(win, s, 1000); const next = M.initialState('cs'); D.apply(next, D.read(win, 1001)); return next; };
    const run = { started: NAME, startedAi: 'claude', startedBy: 'jana', startedUid: 5 };
    for (const o of [run, { ...run, finished: NAME }, { startSent: NAME }]) assert.equal(M.refOf(again(o), NAME), `acme/${NAME}`, JSON.stringify(o));
    const mine = again(run); D.signedIn(mine, ME); assert.equal(M.companyOf(mine), 'acme'); const other = again(run); D.signedIn(other, { login: 'petr', uid: 6 }); assert.deepEqual(flags(other), [false, false, '']);
    assert.deepEqual(flags(again({})), [false, false, '']);
    const sent = again({ startSent: NAME }); D.signedIn(sent, { login: 'petr', uid: 6 }); assert.deepEqual(flags(sent), [false, false, ''], 'nobody knows yet whose the start was: the server says it again');
  });
});

describe('in a browser', { skip: SKIP }, () => {
  const { open, press, opens, says, back } = rig();
  const text = async (page) => page.evaluate(() => document.querySelector('main').innerHTML);
  test('the whole way with the switches of the page off: "I already have a project", the sign-in, a new project of the company, a reload, the desk for the colleagues', async () => {
    const { ctx, page, left, errors } = await open({ trial: true, mine: [], install: 'running' });
    await page.fill('#f-description', IDEA); await press(page, 'next'); await says(page, 'owner.stop.text'); assert.equal(await page.locator('#f-company').count(), 0, 'nobody is signed in yet');
    await press(page, 'back'); await press(page, 'came-back'); await press(page, 'login'); await press(page, 'mine-new'); await press(page, 'next');
    await page.waitForSelector('#f-company'); await page.fill('#f-company', 'pekarna-novak'); await opens(ctx, page, 'open-create'); await press(page, 'open-install'); await page.waitForSelector('#screen-building');
    await page.waitForFunction((k) => JSON.parse(sessionStorage.getItem(k)).started !== '', D.KEY); await page.reload(); await page.waitForSelector('#screen-building');
    back().install = 'done'; await opens(ctx, page, 'allow-claude'); await page.waitForSelector('a[data-action="open-claude"]'); await opens(ctx, page, 'open-claude'); back().ai = 'done'; await says(page, 'owner.second.title');
    await says(page, 'office.title');
    await page.reload(); await says(page, 'owner.second.title'); await says(page, 'office.title'); // the sign-in is over by now
    assert.ok((await text(page)).includes(`github.com/pekarna-novak/${NAME}`)); assert.ok(!(await text(page)).includes(`github.com/jana/${NAME}`));
    assert.equal(JSON.parse(back().sent).repo, `pekarna-novak/${NAME}`); assert.ok(!left.some((u) => /github\.com\/jana/.test(u))); assert.deepEqual([back().starts, errors], [1, []]); await ctx.close();
  });
  test('"I already have a project" shows the one of the company and opens it', async () => {
    const { ctx, page } = await open({ trial: true, mine: ['pekarna-novak/sklad', 'doma'] });
    await press(page, 'came-back'); await press(page, 'login'); await page.waitForSelector('[data-repo="pekarna-novak/sklad"]'); await page.click('[data-repo="pekarna-novak/sklad"]');
    await page.waitForSelector('#f-company'); assert.deepEqual([await page.inputValue('#f-company'), back().lookups.at(-1)], ['pekarna-novak', 'pekarna-novak/sklad']); await ctx.close();
  });
  test('everybody else signed in sees what they see today', async () => {
    const { ctx, page } = await open({ mine: ['pekarna-novak/sklad', 'doma', 'druhy'] });
    await press(page, 'came-back'); await press(page, 'login'); await page.waitForSelector('[data-repo="doma"]'); assert.equal(await page.locator('[data-repo="pekarna-novak/sklad"]').count(), 0);
    await press(page, 'back'); await page.fill('#f-description', IDEA); await press(page, 'next'); await says(page, 'owner.stop.text'); assert.equal(await page.locator('#f-company').count(), 0); await ctx.close();
  });
});
