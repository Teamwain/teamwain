// T210 (#1421): the AI of employees may ask an app: the state, switching off, sensitive data and what a colleague reads. Made-up people and apps.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { APP, APP2, JANA, OWNER, SIGNERS, createDb } from './internal-helpers.mjs';
import { change, page, withDesk } from './office-base.mjs';

const at = `/app?id=${APP}`, TITLE = 'May the AI of employees ask it', URL_ = 'https://faktury.acme.workers.dev/';
/** As `teamwain office ask` writes it down. */
const turnOn = (w, aud = APP) => { for (const table of ['asking', 'ask_sign_in']) w.db.sqlite.prepare(`INSERT OR IGNORE INTO ${table} VALUES (?, '2026-12-28T10:00:00.000Z')`).run(aud); };
const LEFT = /sign-in for AI tools in Cloudflare may still be on/;
const start = async (w) => { await withDesk(w); await change(w, at, { action: 'card', aud: APP, about: '', url: URL_, repo: 'acme/faktury' }); turnOn(w); };
const may = async (w, aud = APP) => { const token = await SIGNERS.ours.sign(w.appClaims({ aud: [aud] })); return w.during(() => w.people.mayAsk(token)); };
const lines = (w) => w.db.rows("SELECT actor, action, app FROM history WHERE action LIKE 'ask-%'");
const ask = async (w, path = `/ask?app=${APP}`, options) => { const res = await w.desk(path, undefined, options); return { status: res.status, text: await res.text() }; };
const load = (w) => import(join(w.starters, 'web-internal-people/src/office/parts/ask.mjs'));

export const ASK_SCENARIOS = {
  'ask: the page of the app says the state, who sees the answers and where the questions are': async (w) => {
    await start(w);
    let { text } = await page(w, at); assert.match(text, new RegExp(`${TITLE}[^]*The company whose AI the person uses sees the answer too[^]*<strong>On</strong>[^]*Switch off[^]*faktury\\.acme\\.workers\\.dev/__teamwain/ask[^]*cannot see the list of questions[^]*acme/faktury/blob/HEAD/src/app\\.mjs`));
    assert.doesNotMatch(text, /teamwain office ask/); assert.doesNotMatch(text, LEFT);
    ({ text } = await page(w, `/app?id=${APP2}`)); assert.match(text, /<strong>Off<\/strong>[^]*teamwain office ask --app &lt;part-of-the-address&gt; on/);
    w.db.sqlite.exec('DELETE FROM asking'); ({ text } = await page(w, at)); assert.match(text, LEFT); assert.match(text, /teamwain office ask --app faktury off/); assert.doesNotMatch(text, /ask --app faktury on/);
    w.db.sqlite.exec('DELETE FROM ask_sign_in'); ({ text } = await page(w, at)); assert.doesNotMatch(text, LEFT); assert.match(text, /teamwain office ask --app faktury on/);
  },
  'ask: switched off on the page it holds at the next question, whatever Cloudflare still says': async (w) => {
    await start(w); assert.equal(await may(w), true); assert.equal(await may(w, APP2), false);
    assert.equal((await change(w, at, { action: 'ask-stop', aud: APP }, { email: JANA })).status, 403); assert.equal(await may(w), true);
    assert.equal((await change(w, at, { action: 'ask-stop', aud: APP })).status, 303); assert.equal(await may(w), false);
    await change(w, at, { action: 'ask-stop', aud: APP }); assert.deepEqual(lines(w), [{ actor: OWNER, action: 'ask-off', app: 'Faktury' }], 'the second time changes nothing');
    assert.equal((await change(w, at, { action: 'ask-stop', aud: 'x' })).status, 400); assert.match((await page(w, '/record')).text, /may no longer ask the app/);
  },
  'ask: only an administrator can switch it off, asked inside the change too': async (w) => {
    await start(w); const { askPart } = await load(w), f = new Map([['aud', APP]]);
    await w.during(() => askPart.actions['ask-stop'].run({ db: w.db, me: JANA }, f)); assert.equal(await may(w), true); assert.deepEqual(lines(w), []);
  },
  'ask: an app that gets sensitive data is switched off at once and the administrators hear about it': async (w) => {
    await start(w); await change(w, at, { action: 'card', aud: APP, about: '', url: URL_, repo: '', sensitive: 'yes' });
    assert.equal(await may(w), false); assert.deepEqual(lines(w), [{ actor: 'office', action: 'ask-secret', app: 'Faktury' }]);
    assert.match((await page(w)).text, /Faktury: The AI of employees no longer asks the app[^]*works with sensitive data now[^]*Cloudflare may still be on[^]*ask --app … off/);
    const { text } = await page(w, at); assert.match(text, /it cannot be switched on here/); assert.match(text, LEFT); assert.match(text, /ask --app faktury off/); w.db.sqlite.exec('DELETE FROM ask_sign_in'); assert.doesNotMatch((await page(w, at)).text, /ask --app faktury/);
  },
  'ask: sensitive data that came another way end it with the next round, borrowed ones too, and only there': async (w) => {
    await start(w); turnOn(w, APP2);
    await w.call(APP2, 'publish', 'Stock', { columns: ['Item'] }); await w.call(APP, 'ask', 'Sklad: Stock'); await change(w, '/links', [['action', 'link-allow'], ['aud', APP], ['set', '1'], ['column', 'Item']]);
    const round = async () => { const { askPart } = await load(w); await w.during(() => askPart.jobs[0].run({ db: w.db })); };
    await round(); assert.deepEqual([await may(w), w.db.rows('SELECT aud FROM asking').length], [true, 2], 'nothing sensitive, nothing ends');
    w.db.sqlite.prepare("INSERT INTO cards (aud, sensitive, updated_at) VALUES (?, 1, 'x') ON CONFLICT (aud) DO UPDATE SET sensitive = 1").run(APP2);
    assert.deepEqual([await may(w), await may(w, APP2), w.db.rows('SELECT aud FROM asking').length], [false, false, 2], 'the gate refuses before the round'); assert.ok(!(await ask(w, '/')).text.includes('/ask?app='));
    await round(); await round(); assert.deepEqual(w.db.rows('SELECT aud FROM asking'), []); assert.equal(w.db.rows("SELECT id FROM notices WHERE kind = 'ask-secret'").length, 2);
    w.db.sqlite.exec("UPDATE cards SET sensitive = 0; DELETE FROM links"); turnOn(w); turnOn(w, APP2); w.db.sqlite.prepare('UPDATE cards SET sensitive = 1 WHERE aud = ?').run(APP2);
    await round(); assert.deepEqual(w.db.rows('SELECT aud FROM asking'), [{ aud: APP }], 'the other app keeps it');
  },
  'ask: closing all apps closes this too, a stopped app as well': async (w) => {
    await start(w); await w.admin({ action: 'close-apps' }); assert.equal(await may(w), false); await w.admin({ action: 'open-apps' }); assert.equal(await may(w), true);
    await change(w, at, { action: 'state', aud: APP, state: 'stopped' }); assert.equal(await may(w), false);
  },
  'ask: a colleague finds it only at an app where it is on and that they may enter': async (w) => {
    await start(w); await w.admin({ action: 'allow', email: JANA, aud: APP2 });
    const { text } = await ask(w, '/'); assert.ok(text.includes(`/ask?app=${APP}`)); assert.ok(!text.includes(`/ask?app=${APP2}`));
    assert.equal((await ask(w)).status, 200); for (const path of [`/ask?app=${APP2}`, '/ask', '/ask?app=x']) assert.equal((await ask(w, path)).status, 404, path);
    assert.equal((await ask(w, undefined, { email: OWNER })).status, 404, 'an administrator who may not enter');
  },
  'ask: steps and the address only when somebody has really tried an AI': async (w) => {
    await start(w); const { AIS, askPage } = await load(w);
    const { text } = await ask(w); assert.match(text, /The company whose AI you use sees the answer too[^]*We are preparing the steps for each AI[^]*Claude<\/strong><span>in preparation[^]*ChatGPT<\/strong><span>in preparation/); assert.doesNotMatch(text, /__teamwain|<ol>/);
    assert.ok(AIS.every((a) => a.tried === ''), 'a live try is written down by whoever did it, together with this line');
    const made = await w.during(() => askPage({ db: w.db, email: JANA, lang: 'en', url: new URL(`https://desk.example/ask?app=${APP}`) }, [{ name: 'Claude', tried: '2027-01-04T10:00:00.000Z' }, { name: 'ChatGPT', tried: '' }]));
    assert.match(made.body, /<li>[^]*faktury\.acme\.workers\.dev\/__teamwain\/ask[^]*<li>[^]*<li>[^]*Claude<\/strong><span>tried Jan 4, 2027[^]*ChatGPT<\/strong><span>in preparation/);
    for (const lang of ['cs', 'de']) assert.doesNotMatch((await ask(w, undefined, { lang })).text, /undefined|\{\w+\}/);
    assert.ok(readFileSync(join(w.starters, 'web-internal/src/ask.mjs'), 'utf8').includes(`ASK = '${(await load(w)).ASK_PATH}'`), 'the address the lock answers at');
  },
  'ask: the papers for IT name the apps, never who asked, and say that the number is not known': async (w) => {
    await start(w); const read = async () => (await change(w, '/papers', { action: 'papers' })).text;
    let text = await read(); assert.match(text, /switched it on \(Faktury\)[^<]*Who asked and what they got is not stored[^<]*we cannot say yet/); assert.match(text, /on here now: Cloudflare, the makers of the AI the employees use/); assert.ok(!text.includes('nothing goes anywhere') && !text.includes(JANA));
    assert.doesNotMatch(text, LEFT); w.db.sqlite.exec('DELETE FROM asking'); text = await read(); assert.match(text, LEFT); assert.match(text, /may not ask \(Faktury\)/); assert.match(text, /on here now: Cloudflare, the makers/); assert.ok(!text.includes('nothing goes anywhere'));
    w.db.sqlite.exec('DELETE FROM ask_sign_in'); text = await read(); assert.doesNotMatch(text, LEFT); assert.match(text, /it may ask no app/); assert.match(text, /nothing goes anywhere/); assert.match(text, /on here now: Cloudflare\./);
  },
  'ask: an older database works as before': async (w) => {
    const old = createDb(w.starters, { until: '0024' }); for (const env of [w.adminEnv, w.gateEnv, w.deskEnv, w.coreEnv]) env.DB = old; w.db = old; await withDesk(w);
    assert.ok(!(await page(w, at)).text.includes(TITLE)); assert.equal((await ask(w, '/')).status, 200); assert.equal((await ask(w)).status, 404); assert.equal((await change(w, at, { action: 'level', aud: APP, level: 'tool' })).status, 303); assert.equal((await change(w, '/papers', { action: 'papers' })).status, 200);
    await w.jobs(); assert.ok(!w.logs.some((l) => /job-failed.*"ask"|ask-secret/.test(l)));
  },
};
