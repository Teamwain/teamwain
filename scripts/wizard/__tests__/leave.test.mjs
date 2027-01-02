// CH64: "Sign out" leaves nothing of the person in the browser: not after a reload, not in another open tab and not in a closed tab that comes back. wizard/js/leave.js
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { json, mutant, source, toTab, wiz, WIZ } from './helpers.mjs';
import { IDEA, rig, SKIP } from './three-steps-harness.mjs';

const D0 = wiz('draft'), LV = wiz('leave'), SECRET = 'Tajný nápad', FIRM = 'teamwain-firma', W = 'teamwain.wizard.';
const area = (o = {}) => { const m = new Map(Object.entries(o)); return { m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
/** One browser = one shared storage; every tab has its own. */
const browser = () => { const localStorage = area(); return { localStorage, tab: (o) => ({ localStorage, sessionStorage: area(o), location: { hash: '' } }) }; };
const fill = (tab) => { for (const k of LV.OF_TAB.concat(LV.ARRIVAL)) tab.sessionStorage.setItem(k, SECRET); for (const k of LV.OF_BROWSER) tab.localStorage.setItem(k, SECRET); };
const holds = (tab) => [...tab.sessionStorage.m, ...tab.localStorage.m].filter(([, v]) => v.includes(SECRET)).map(([k]) => k);

describe('what "Sign out" leaves behind', () => {
  const ways = (mod) => {
    const b = browser(), one = b.tab(), two = b.tab(), idle = b.tab(); mod.arrive(one); mod.arrive(two); fill(one); fill(two); mod.arrive(idle);
    assert.equal(mod.isOver(one), false); mod.arrive(one); assert.equal(holds(one).length, 9, 'a reload without a sign-out loses nothing');
    mod.signOut(one, false); assert.deepEqual(holds(one), []); assert.equal(mod.isOver(one), true); assert.equal(mod.isOver(two), true, 'the other tab writes nothing any more');
    mod.arrive(two); assert.deepEqual(holds(two), [], 'the other tab is clean after its reload, the invitation too'); assert.equal(mod.isOver(two), false);
    two.sessionStorage.setItem(W + 'draft', SECRET); mod.arrive(two); assert.ok(holds(two).includes(W + 'draft'), 'what is written after it stays');
    const first = mod.mark(two); mod.signOut(two, false); assert.notEqual(mod.mark(two), first, 'every sign-out is another one'); mod.arrive(two);
    const back = b.tab({ [W + 'draft']: SECRET, [LV.TAB]: first }); mod.arrive(back); assert.deepEqual(holds(back), [], 'a closed tab that the browser brings back');
    const old = b.tab({ [W + 'draft']: SECRET }); mod.arrive(old); assert.deepEqual(holds(old), [], 'a tab from before this version');
    const invited = b.tab({ [W + 'draft']: SECRET, [W + 'arrival']: JSON.stringify({ idea: SECRET, fresh: true }) }); mod.arrive(invited); assert.deepEqual(holds(invited), [W + 'arrival'], 'an invitation that has just come is for whoever is here now');
    assert.equal(mod.isOld(two, mod.mark(two)), false); for (const of of [undefined, '', first, 7]) assert.equal(mod.isOld(two, of), true, String(of)); assert.equal(mod.isOld(browser().tab(), undefined), false, 'nobody has signed out yet');
    const cleared = browser().tab(); mod.arrive(cleared); mod.signOut(cleared, false); mod.arrive(cleared); cleared.localStorage.m.clear(); assert.equal(mod.isOver(cleared), false, 'the person has cleared the browser: what they write is kept');
    const demo = browser().tab(); mod.arrive(demo); fill(demo); demo.sessionStorage.setItem(W + 'draft.demo', SECRET); mod.signOut(demo, true); assert.equal(holds(demo).length, 9, 'the walk without a network touches only its own'); assert.equal(mod.isOver(demo), false);
  };
  test('this tab, another one, a closed one, one of an older wizard, an invitation, the demo', () => ways(LV));
  test('mutations', () => {
    for (const [from, to] of [["if (isOver(win)) wipe(win, 'sessionStorage', came(win) ? OF_TAB : OF_TAB.concat(ARRIVAL));", ''], ["wipe(win, 'localStorage', OF_BROWSER);", ''], ["; wipe(win, 'sessionStorage', OF_TAB.concat(ARRIVAL));", ';'], ['came(win) ? OF_TAB : ', ''], ['.fresh === true', '.fresh !== true'], ['return isOld(win, seen(win));', 'return false;'], ["now !== '' && ", ''], ['if (isOver(win)) wipe', 'wipe'], ['now !== of', 'false'], ['String(Math.random()).slice(2) + String(Math.random()).slice(2)', "'1'"]]) assert.throws(() => ways(mutant('leave', from, to)), assert.AssertionError, `${from} -> ${to}`);
  });
  const blocked = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); }, removeItem() { throw new Error('blocked'); } };
  test('a blocked storage breaks nothing, and a page whose own storage is blocked still keeps the idea', () => {
    const win = { localStorage: blocked, sessionStorage: blocked }; LV.arrive(win); LV.signOut(win, false); assert.equal(LV.isOver(win), false);
    const half = { ...browser().tab(), sessionStorage: blocked }; LV.arrive(half); LV.signOut(half, false); assert.equal(LV.isOver(half), true); LV.arrive(half); assert.equal(LV.isOver(half), false, 'after the reload it writes again');
  });

  const over = (D, DF) => {
    const t = browser().tab(), M = wiz('model'), state = M.initialState('cs'); LV.arrive(t); state.build.description = SECRET; state.login = 'jana'; LV.signOut(t, false);
    D.save(t, state, 21, false); DF.save(t, { ...state, company: FIRM }, true); return [...t.localStorage.m.keys(), ...t.sessionStorage.m.keys()].sort();
  };
  test('a page from before the sign-out writes neither the idea nor the choices; mutations', () => {
    const clean = [LV.LEFT, LV.TAB].sort(); assert.deepEqual(over(wiz('draft'), wiz('defaults')), clean);
    assert.notDeepEqual(over(mutant('draft', ' || (!demo && LV.isOver(win))', ''), wiz('defaults')), clean); assert.notDeepEqual(over(wiz('draft'), mutant('defaults', 'if (!LV.isOver(win)) try', 'try')), clean);
  });
  test('the other tab is in the middle of saving when the person signs out: what it writes carries its own, older mark and is never read', () => {
    const b = browser(), one = b.tab(), two = b.tab(), M = wiz('model'), state = M.initialState('cs'); state.login = 'jana'; state.build.description = SECRET; LV.arrive(one); LV.signOut(one, false); LV.arrive(one); LV.arrive(two); // somebody has signed out here before
    const set = b.localStorage.setItem; let once = true; b.localStorage.setItem = (k, v) => { if (once && k === LV.OF_BROWSER[0]) { once = false; LV.signOut(one, false); } set(k, v); };
    D0.save(two, state, 50, false); assert.ok(b.localStorage.getItem(LV.OF_BROWSER[0]).includes(SECRET), 'it was written after the cleaning'); LV.arrive(one); assert.equal(D0.read(one, 51, false, false), null); assert.equal(b.localStorage.getItem(LV.OF_BROWSER[0]), null);
  });
  /** A page of an older wizard (or a cleaning that was cut off) leaves the idea and the choices in the shared storage after the sign-out. */
  const late = (D, DF) => {
    const t = browser().tab(), M = wiz('model'), now = 1e6, old = { at: now, since: 1, screen: 'build', build: { v: 2, description: SECRET } }; LV.arrive(t); LV.signOut(t, false); LV.arrive(t);
    t.localStorage.setItem(LV.OF_BROWSER[0], JSON.stringify(old)); t.localStorage.setItem(LV.OF_BROWSER[1], JSON.stringify({ kind: 'tool', window: 'always' }));
    const got = [D.read(t, now + 1, false, false), DF.read(t).kind]; const state = M.initialState('cs'); state.login = 'jana'; state.build.description = 'Nový'; state.build.kind = 'tool'; D.save(t, state, now + 2, false); DF.save(t, state, false);
    return [...got, D.read({ ...t, sessionStorage: area() }, now + 3, false, false)?.build.description, DF.read(t, 'jana').kind];
  };
  test('what an older page wrote after the sign-out is never read, what the next person writes is; mutations', () => {
    const right = [null, '', 'Nový', 'tool']; assert.deepEqual(late(wiz('draft'), wiz('defaults')), right);
    assert.notDeepEqual(late(mutant('draft', 'LV.isOld(win, kept.left) || ', ''), wiz('defaults')), right); assert.notDeepEqual(late(wiz('draft'), mutant('defaults', 'if (LV.isOld(win, d.left)) {', 'if (false) {')), right);
    assert.notDeepEqual(late(mutant('draft', 'LV.seen(win) ? { left: LV.seen(win) } : null, ', ''), wiz('defaults')), right); assert.notDeepEqual(late(wiz('draft'), mutant('defaults', 'Object.assign({ left: LV.seen(win) }, d)', 'd')), right);
  });
  test('every key the wizard keeps is either deleted or known to say nothing about the person', () => {
    const silent = ['left', 'tab', 'over', 'start', 'session', 'who'].map((n) => W + n); // three times, a lock, and the sign-in, which api.js ends
    const found = new Set(readdirSync(join(WIZ, 'js')).flatMap((f) => [...source(`js/${f}`).matchAll(/'(teamwain\.wizard\.[a-z]+)'/g)].map((m) => m[1])));
    assert.deepEqual([...found].filter((k) => !silent.includes(k) && !LV.OF_TAB.concat(LV.OF_BROWSER, LV.ARRIVAL).includes(k)), []); assert.ok(found.size > 8);
  });
  test('the page says it before: 30 days at the sign-in, what is deleted at the sign-out, in every language', () => {
    const langs = readdirSync(join(WIZ, '..', 'locales'), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).filter((l) => { try { return json(`locales/${l}/wizard.json`); } catch { return false; } }); assert.ok(langs.length >= 16);
    for (const l of langs) { const c = json(`locales/${l}/wizard.json`); assert.match(c['signin.stays'], /30/, l); assert.ok(c['set.signout.note'].length > 15, l); if (l !== 'en') assert.notEqual(c['set.signout.note'], json('locales/en/wizard.json')['set.signout.note'], l); }
  });
});

describe('the sign-out in a browser', { skip: SKIP }, () => {
  const { open, press } = rig();
  const all = (page) => page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]));
  const signIn = async (page) => { await page.waitForSelector('#screen-signin'); await press(page, 'login'); await page.waitForSelector('#f-description'); };
  const write = async (page, text) => { await page.fill('#f-description', text); await page.waitForFunction((t) => (sessionStorage.getItem('teamwain.wizard.draft') || '').includes(t), text); };
  const signOut = async (page, wait = true) => { await toTab(page, 'settings'); await page.waitForSelector('[data-action="sign-out"]'); assert.ok((await page.textContent('#side')).replaceAll('\u00a0', ' ').includes(json('locales/cs/wizard.json')['set.signout.note'])); await press(page, 'sign-out'); if (wait) await page.waitForSelector('#screen-signin'); };

  test('two tabs with an idea: nothing stays in either, also after the next person signs in', async () => {
    const { ctx, page, errors } = await open({ signInFirst: true, account: true }); assert.match(await page.waitForSelector('#screen-signin').then(() => page.textContent('#app')), /30\sdní/); await signIn(page); await write(page, SECRET);
    const other = await ctx.newPage(); await other.goto(page.url()); await other.waitForSelector('#f-description'); await write(other, `${SECRET} 2`);
    await signOut(page); await other.waitForSelector('#screen-signin'); await other.waitForTimeout(300);
    for (const p of [page, other]) { assert.ok(!(await all(p)).includes(SECRET)); await p.reload(); await p.waitForSelector('#screen-signin'); assert.ok(!(await all(p)).includes(SECRET)); }
    await signIn(page); assert.equal(await page.inputValue('#f-description'), ''); await write(page, IDEA); assert.ok((await all(page)).includes(IDEA), 'the next idea is kept again');
    await page.reload(); await page.waitForSelector('#f-description'); assert.equal(await page.inputValue('#f-description'), IDEA, 'without a sign-out nothing is lost'); assert.deepEqual(errors, []); await ctx.close();
  });
  test('"Back" after the sign-out shows nothing of the person', async () => {
    const { ctx, page } = await open({ signInFirst: true, account: true }); await signIn(page); await write(page, SECRET); await signOut(page); await page.goBack().catch(() => {}); await page.waitForTimeout(500); assert.ok(!(await page.content()).includes(SECRET)); assert.ok(!(await all(page)).includes(SECRET)); await ctx.close();
  });
  test('the server is slow: the other tab is signed out at once, and whoever closes the page is not signed in in a new one', async () => {
    const { ctx, page } = await open({ signInFirst: true, account: true }); await signIn(page); await write(page, SECRET); const other = await ctx.newPage(); await other.goto(page.url()); await other.waitForSelector('#f-description');
    const asked = []; await ctx.route('**/api/logout', (route) => { asked.push(route.request().headers().authorization); }); await signOut(page, false); await other.waitForSelector('#screen-signin', { timeout: 3000 }); assert.equal(await page.evaluate(() => localStorage.getItem('teamwain.wizard.session')), null); assert.deepEqual(asked, ['Bearer signed-session'], 'the server is asked to end this very sign-in'); await page.close();
    const next = await ctx.newPage(); await next.goto(other.url()); await next.waitForSelector('#screen-signin'); assert.ok(!(await all(next)).includes(SECRET)); await ctx.close();
  });
});
