// T201 (#1412): the trial of an app is no app of the company, and only a few people get in. Made-up people and apps.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { APP, APP2, JANA, OWNER, SIGNERS, createDb } from './internal-helpers.mjs';
import { change, page, PETR, withDesk } from './office-base.mjs';

const TRIAL = 'e'.repeat(64), URL_ = 'https://faktury-zkouska.acme.workers.dev', EVA = 'eva@acme.example';
/** As `teamwain office trial` writes it down. */
const makeTrial = (w, live = APP) => { w.db.sqlite.prepare("INSERT INTO apps (aud, name) VALUES (?, 'Faktury (trial)')").run(TRIAL); w.db.sqlite.prepare("INSERT INTO trials VALUES (?, ?, 'faktury-zkouska', ?, 'w1', 'd1', '2026-12-28T10:00:00.000Z')").run(TRIAL, live, URL_); };
const own = (w, owner, deputy = null) => w.db.sqlite.prepare('INSERT INTO owners (aud, owner, deputy) VALUES (?, ?, ?) ON CONFLICT (aud) DO UPDATE SET owner = excluded.owner, deputy = excluded.deputy').run(APP, owner, deputy);
const enters = async (w, email, aud = TRIAL) => w.askList(await SIGNERS.ours.sign(w.appClaims({ aud: [aud], email })));
const start = async (w) => { await withDesk(w); for (const email of [PETR, EVA]) await w.admin({ action: 'add', email, role: 'user' }); makeTrial(w); };

export const TRIAL_SCENARIOS = {
  'trial: only administrators, the owner of the live app and the deputy get in; an access of anybody else does not count': async (w) => {
    await start(w); own(w, PETR, EVA);
    assert.deepEqual([await enters(w, OWNER), await enters(w, PETR), await enters(w, EVA), await enters(w, JANA), await enters(w, 'nobody@else.example')], [true, true, true, false, false]);
    assert.equal(await enters(w, JANA, APP), true, 'who may enter the live app gets no trial by it');
    w.db.sqlite.prepare('INSERT INTO grants (aud, email) VALUES (?, ?)').run(TRIAL, JANA); assert.equal(await enters(w, JANA), false, 'nor by an access written down for the trial');
    assert.equal(await enters(w, PETR, APP2), false); assert.equal(await enters(w, PETR, APP), false, 'the trial opens nothing of the live app');
    await w.admin({ action: 'close-apps' }); assert.equal(await enters(w, OWNER), false, 'closed for all is closed here too');
    const closed = async (email) => w.askClosed(await SIGNERS.ours.sign(w.appClaims({ aud: [TRIAL], email }))); assert.deepEqual([await closed(OWNER), await closed(PETR), await closed('nobody@else.example')], [true, true, false], 'who may enter reads why it is closed');
  },
  'trial: an owner who was removed or replaced loses it at once': async (w) => {
    await start(w); own(w, PETR, EVA);
    await w.admin({ action: 'remove', email: EVA }); assert.equal(await enters(w, EVA), false);
    own(w, JANA); assert.deepEqual([await enters(w, PETR), await enters(w, JANA)], [false, true]);
    w.db.sqlite.prepare('DELETE FROM apps WHERE aud = ?').run(APP); assert.deepEqual([await enters(w, JANA), await enters(w, OWNER)], [false, true], 'without the live app only administrators');
  },
  'trial: it is not in the overview and has no page of its own': async (w) => {
    await start(w);
    const { text } = await page(w); assert.match(text, /Faktury[^]*Sklad/); assert.ok(!text.includes('Faktury (trial)'));
    assert.equal((await page(w, `/app?id=${TRIAL}`)).status, 404);
    assert.ok(!(await page(w, '/people')).text.includes('Allow into: Faktury (trial)')); assert.ok(!(await page(w, '/people')).text.includes(TRIAL), 'nobody is let into it and it is not removed there');
    await w.admin({ action: 'remove-app', aud: TRIAL }); assert.equal(w.db.rows('SELECT aud FROM trials').length, 1, 'the row that knows what to delete stays');
  },
  'trial: it is not among the connections and gets nothing from the office': async (w) => {
    await start(w);
    const orders = { columns: ['Order'], rows: [['A1']] };
    assert.notEqual((await w.call(APP2, 'publish', 'Orders', orders)).error, 'refused');
    const { text } = await page(w, '/links'); assert.ok(text.includes(`value="${APP}"`), 'an app can be connected'); assert.ok(!text.includes(TRIAL));
    assert.deepEqual(await w.call(TRIAL, 'publish', 'Orders', orders), { error: 'refused' }, 'also when somebody adds the connection to it by hand');
  },
  'trial: a colleague does not see it on the desk': async (w) => {
    await start(w); w.db.sqlite.prepare('INSERT INTO grants (aud, email) VALUES (?, ?)').run(TRIAL, JANA); w.db.sqlite.prepare("INSERT INTO cards (aud, url, updated_at) VALUES (?, ?, 'x')").run(TRIAL, URL_);
    const text = await (await w.desk('/')).text(); assert.match(text, /Faktury/); assert.ok(!text.includes('Faktury (trial)'));
  },
  'trial: the page of the live app leads to it, the other apps say nothing': async (w) => {
    await start(w);
    assert.match((await page(w, `/app?id=${APP}`)).text, new RegExp(`<strong>Trial</strong>[^]*href="${URL_}/?"`)); assert.doesNotMatch((await page(w, `/app?id=${APP2}`)).text, /<strong>Trial<\/strong>/);
  },
  'trial: the papers for IT name it apart from the apps': async (w) => {
    await start(w);
    const { text } = await change(w, '/papers', { action: 'papers' }), [apps, trials] = [text.indexOf('<h2>Apps</h2>'), text.indexOf('<h2>Trials</h2>')];
    assert.ok(apps > 0 && trials > apps); assert.ok(text.indexOf('Faktury (trial)') > trials, 'not in the table of the apps'); assert.match(text.slice(trials), new RegExp(`Faktury \\(trial\\)</td><td>Faktury</td><td>${URL_}`));
  },
  'trial: an older database works as before': async (w) => {
    const old = createDb(w.starters, { until: '0023' }); for (const env of [w.adminEnv, w.gateEnv, w.deskEnv, w.coreEnv]) env.DB = old; w.db = old;
    await withDesk(w);
    assert.deepEqual([await enters(w, JANA, APP), await enters(w, JANA, APP2)], [true, false]); assert.match((await page(w)).text, /Faktury/); assert.equal((await page(w, `/app?id=${APP}`)).status, 200); assert.match((await page(w, '/people')).text, /Faktury/); assert.match(await (await w.desk('/')).text(), /Faktury/);
    const { mayEnter } = await import(join(w.starters, 'web-internal-people/src/people.mjs')); old.sqlite.exec("INSERT INTO d1_migrations (name) VALUES ('0023_trials.sql')");
    await assert.rejects(() => w.during(() => mayEnter(old, APP, JANA)), /trials/, 'a table that disappeared is no older database');
  },
};
