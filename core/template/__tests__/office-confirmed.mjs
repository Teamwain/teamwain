// T205 (#1416): whoever reported a fault says whether the repair helped. OFFLINE, invented people.
import assert from 'node:assert/strict';
import { APP, APP2, JANA, OWNER, createDb } from './internal-helpers.mjs';
import { PETR, change, page, withDesk } from './office-base.mjs';

const DAY = 86_400_000, app = `/app?id=${APP}`;
const row = (w, id = 1) => w.db.rows('SELECT * FROM messages WHERE id = ?', id)[0];
const everything = (w) => JSON.stringify([w.db.rows('SELECT * FROM messages'), w.db.rows('SELECT * FROM notices'), w.db.rows('SELECT * FROM fixes')]);
const desk = async (w, options) => (await w.desk('/', undefined, options)).text();
const done = async (w, id) => assert.equal((await change(w, '/', { action: 'message', id, state: 'done' })).status, 303);
/** An answer to the repair that stands there now; `more.done` = to another one. */
const says = async (w, action, id = 1, more = {}, options = {}) => { const res = await w.desk('/', { action, id, done: row(w, id)?.done_at ?? '', ...more }, options); return { status: res.status, to: res.headers.get('Location'), text: await res.text() }; };
const report = async (w, text = 'It cannot be saved', aud = APP, email = JANA) => { assert.equal((await w.desk('/problem', { action: 'problem', aud, text }, { email })).status, 303); return w.db.rows('SELECT MAX(id) AS id FROM messages')[0].id; };
const repaired = async (w, ...args) => { const id = await report(w, ...args); await done(w, id); return id; };
const ASKS = /Does it work now\?/;

export const CONFIRMED_SCENARIOS = {
  'confirmed: a repaired fault asks its author, a wish and a fault that waits do not': async (w) => {
    await withDesk(w);
    await report(w);
    await w.desk('/missing', { action: 'wish', text: 'An app for holidays' });
    await done(w, 2);
    assert.doesNotMatch(await desk(w), ASKS);
    await done(w, 1);
    const text = await desk(w);
    assert.match(text, /Does it work now\?[^]*It cannot be saved[^]*Faktury[^]*>Yes<[^]*>Still not</);
    assert.equal(text.split('value="works"').length, 2, 'only the fault');
    assert.doesNotMatch(await desk(w, { email: OWNER }), ASKS, 'nobody else is asked');
    for (let i = 0; i < 6; i += 1) await w.desk('/missing', { action: 'wish', text: `Wish ${i}` });
    assert.match(await desk(w), ASKS, 'newer messages do not hide the question');
    await repaired(w, 'Somewhere else', '');
    assert.equal((await says(w, 'works', 9)).status, 303, 'a fault of no app has an answer too');
  },
  'confirmed: yes is kept, the administrator sees it, the question goes and no e-mail does': async (w) => {
    await withDesk(w);
    await repaired(w);
    assert.deepEqual(await says(w, 'works'), { status: 303, to: '/', text: '' });
    assert.deepEqual([row(w).state, row(w).works], ['done', 'yes']);
    const text = await desk(w);
    assert.doesNotMatch(text, ASKS);
    assert.match(text, /Done · you confirmed that it works/);
    const home = (await page(w)).text;
    assert.match(home, /Faktury: Repair confirmed[^]*Whoever reported the fault says it works now/);
    assert.ok(!home.includes(JANA));
    assert.deepEqual(w.db.rows('SELECT mailed_at, facts, urgent FROM notices'), [{ mailed_at: '', facts: '{}', urgent: 0 }], 'neither waits for the e-mail nor puts another one off');
    assert.match((await page(w, app)).text, /Repaired and confirmed 1 of 1</);
  },
  'confirmed: still not opens the message again with one sentence of plain text': async (w) => {
    await withDesk(w);
    await repaired(w);
    assert.equal((await says(w, 'still', 1, { text: ' <b>Same</b>\n thing ' })).to, '/?sent');
    assert.deepEqual([row(w).state, row(w).text, row(w).again], ['new', 'It cannot be saved\n– <b>Same</b> thing', 1]);
    assert.doesNotMatch(await desk(w), ASKS);
    let { text } = await page(w);
    assert.match(text, /reports: It cannot be saved\s– &lt;b&gt;Same&lt;\/b&gt; thing[^]*Faktury · second time[^]*Have it repaired/);
    assert.ok(!text.includes('<b>Same'));
    await done(w, 1);
    assert.match(await desk(w), /Does it work now\?[^]*&lt;b&gt;Same/);
    assert.equal((await says(w, 'still')).status, 303, 'the sentence is optional');
    assert.equal(row(w).text, 'It cannot be saved\n– <b>Same</b> thing');
    ({ text } = await page(w));
    assert.match(text, /Faktury · 3 times already/);
    await done(w, 1);
    assert.equal((await says(w, 'works')).status, 303);
    assert.match((await page(w, app)).text, /Repaired and confirmed 1 of 1</, 'one fault, however many repairs');
  },
  'confirmed: a foreign message, a made-up number, a second tap and another page change nothing': async (w) => {
    await withDesk(w);
    await w.admin({ action: 'add', email: PETR, role: 'user' });
    await w.admin({ action: 'allow', email: PETR, aud: APP });
    await repaired(w); await report(w, 'Waits');
    const before = everything(w);
    for (const action of ['works', 'still']) {
      assert.equal((await says(w, action, 1, {}, { email: PETR })).status, 400, 'somebody else');
      for (const id of [2, 99, '1 OR 1', '', '-1', '1'.repeat(13)]) assert.equal((await says(w, action, id)).status, 400, `${action} ${id}`);
      for (const origin of ['https://evil.example', null]) assert.equal((await says(w, action, 1, {}, { origin })).status, 403);
    }
    const long = await says(w, 'still', 1, { text: 'x'.repeat(301) });
    assert.equal(long.status, 400);
    assert.match(long.text, /300 characters at most[^]*value="x{301}"/, 'what was written stays');
    assert.equal(everything(w), before);
    await says(w, 'works');
    const yes = everything(w);
    for (const action of ['works', 'still']) assert.equal((await says(w, action)).status, 400);
    assert.equal(everything(w), yes, 'after yes');
    await repaired(w, 'Another'); await says(w, 'still', 3);
    const no = everything(w);
    for (const action of ['works', 'still']) assert.equal((await says(w, action, 3)).status, 400);
    assert.equal(everything(w), no, 'after still not');
  },
  'confirmed: after seven days nobody asks, and it is "no answer", not "confirmed"': async (w) => {
    await withDesk(w);
    await repaired(w);
    w.clock += 7 * DAY - 60_000;
    assert.match(await desk(w), ASKS);
    await done(w, 1); // a page that was open for a week: no new question
    assert.match((await page(w, app)).text, /confirmed 0 of 1<[^]*Waiting for an answer: 1/);
    w.clock += 60_000;
    const text = await desk(w), before = everything(w);
    assert.doesNotMatch(text, ASKS);
    assert.match(text, /Done · no answer/);
    for (const action of ['works', 'still']) assert.equal((await says(w, action)).status, 400);
    assert.equal(everything(w), before);
    assert.match((await page(w, app)).text, /confirmed 0 of 1<[^]*No answer: 1/);
  },
  'confirmed: only who may enter the app now': async (w) => {
    await withDesk(w);
    await w.admin({ action: 'allow', email: OWNER, aud: APP }); // the access of somebody else is not theirs
    await repaired(w);
    const closed = async (why) => { const before = everything(w); assert.doesNotMatch(await desk(w), ASKS, why); for (const action of ['works', 'still']) assert.equal((await says(w, action)).status, 400, why); assert.equal(everything(w), before, why); };
    await w.admin({ action: 'deny', email: JANA, aud: APP });
    await closed('no access');
    await w.admin({ action: 'allow', email: JANA, aud: APP });
    await change(w, app, { action: 'state', aud: APP, state: 'stopped' });
    await closed('the app is stopped');
    await change(w, app, { action: 'state', aud: APP, state: 'running' });
    assert.match(await desk(w), ASKS);
    await w.admin({ action: 'remove', email: JANA });
    assert.equal((await says(w, 'works')).status, 403);
    assert.equal(row(w).works, '');
  },
  'confirmed: still not counts into the twenty messages of a day': async (w) => {
    await withDesk(w);
    await repaired(w);
    for (let i = 0; i < 18; i += 1) await report(w, `Fault ${i}`);
    assert.equal((await says(w, 'still')).status, 303, 'the twentieth');
    assert.equal((await w.desk('/problem', { action: 'problem', aud: APP, text: 'One more' })).status, 400, 'it took the place of a new message');
    await done(w, 1);
    const before = everything(w), full = await says(w, 'still', 1, { text: 'Same thing' });
    assert.equal(full.status, 400);
    assert.match(full.text, /20 messages in 24 hours at most[^]*value="Same thing"/);
    assert.equal(everything(w), before);
    w.clock += DAY + 1;
    assert.equal((await says(w, 'still')).status, 303, 'the next day');
  },
  'confirmed: the messages of a removed person go, the numbers stay, and an app leaves nothing': async (w) => {
    await withDesk(w);
    await repaired(w); await repaired(w, 'Second'); await repaired(w, 'Third'); await report(w, 'Waits');
    await says(w, 'works', 1);
    const sum = async () => /confirmed (\d+ of \d+)</.exec((await page(w, app)).text)?.[1];
    assert.equal(await sum(), '1 of 3');
    assert.ok(!/Repairs</.test((await page(w, `/app?id=${APP2}`)).text), 'nothing was repaired there');
    await w.admin({ action: 'remove', email: JANA });
    w.clock += 31 * DAY; await w.cron();
    assert.equal(w.db.rows('SELECT * FROM messages').length, 0);
    assert.equal(await sum(), '1 of 3');
    assert.deepEqual(w.db.rows('SELECT * FROM fixes'), [{ aud: APP, done: 3, confirmed: 1 }]);
    await w.admin({ action: 'allow', email: OWNER, aud: APP });
    await repaired(w, 'Fourth', APP, OWNER);
    assert.equal(await sum(), '1 of 4', 'old and new together');
    assert.equal((await w.admin({ action: 'remove-app', aud: APP })).status, 303);
    assert.deepEqual([w.db.rows('SELECT * FROM fixes'), w.db.rows('SELECT * FROM messages')], [[], []]);
  },
  'confirmed: an older database works as before; what was done before the change is not counted': async (w) => {
    const old = createDb(w.starters, { until: '0021' });
    for (const env of [w.adminEnv, w.gateEnv, w.deskEnv, w.coreEnv]) env.DB = old;
    w.db = old;
    await withDesk(w);
    await repaired(w);
    const text = await desk(w);
    assert.match(text, /It cannot be saved[^]*Done · /);
    assert.doesNotMatch(text, /Does it work|no answer/);
    for (const action of ['works', 'still']) assert.equal((await says(w, action)).status, 400);
    for (let i = 0; i < 25; i += 1) await w.desk('/problem', { action: 'problem', aud: APP, text: 'It does not work' });
    assert.equal(old.rows('SELECT COUNT(*) AS n FROM messages')[0].n, 20);
    assert.equal((await page(w, app)).status, 200);
    old.migrate('0021_message_works.sql');
    assert.doesNotMatch(await desk(w), /Does it work|no answer/);
    assert.ok(!(await page(w, app)).text.includes('Repairs<'));
    await done(w, 2);
    assert.match(await desk(w), ASKS);
  },
  'confirmed: with more questions the sentence stays at the one it was written for': async (w) => {
    await withDesk(w);
    await repaired(w); await repaired(w, 'Second');
    for (let i = 0; i < 18; i += 1) await report(w, `Fault ${i}`);
    const kept = (text) => Object.fromEntries([...text.matchAll(/name="action" value="still"><input type="hidden" name="id" value="(\d+)">[^]*?name="text" value="([^"]*)"/g)].map(([, id, said]) => [id, said]));
    const before = everything(w);
    for (const [id, other] of [[1, 2], [2, 1]]) {
      const full = await says(w, 'still', id, { text: 'Same "thing"' });
      assert.equal(full.status, 400);
      assert.match(full.text, /20 messages in 24 hours at most/);
      assert.deepEqual(kept(full.text), { [id]: 'Same &quot;thing&quot;', [other]: '' });
      assert.deepEqual(kept((await says(w, 'still', id, { text: 'x'.repeat(301) })).text), { [id]: 'x'.repeat(301), [other]: '' });
    }
    assert.equal(everything(w), before);
  },
  'confirmed: an older page does not answer for a newer repair': async (w) => {
    await withDesk(w);
    await repaired(w);
    const old = /name="done" value="([^"]+)"/.exec(await desk(w))[1];
    assert.equal(old, row(w).done_at);
    w.clock += 60_000;
    assert.equal((await says(w, 'still')).status, 303, 'on another device');
    w.clock += 60_000;
    await done(w, 1);
    const before = everything(w);
    for (const action of ['works', 'still']) for (const said of [old, '', 'x']) {
      const res = await says(w, action, 1, { done: said, text: 'Written before' });
      assert.equal(res.status, 400, `${action} ${said}`);
      assert.doesNotMatch(res.text, /at most/, 'neither too long nor a full day');
      assert.match(res.text, ASKS, 'the newer repair is asked about');
      if (action === 'still') assert.match(res.text, /value="Written before"/, 'nothing has to be written again');
    }
    assert.equal(everything(w), before);
    const now = /name="done" value="([^"]+)"/.exec(await desk(w))[1];
    assert.equal((await says(w, 'works', 1, { done: now })).status, 303);
  },
  'confirmed: a fault that comes back for days takes only its own place in each of them': async (w) => {
    await withDesk(w);
    await repaired(w);
    for (let i = 0; i < 5; i += 1) { w.clock += DAY + 1; assert.equal((await says(w, 'still')).status, 303); await done(w, 1); }
    assert.equal(row(w).again, 5);
    for (let i = 0; i < 19; i += 1) await report(w, `Fault ${i}`);
    assert.equal((await w.desk('/problem', { action: 'problem', aud: APP, text: 'One more' })).status, 400, 'nineteen and one "still not"');
  },
};
