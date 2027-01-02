// T203 (#1414): the desk notices that people already rely on a helper. It only asks an administrator, it counts no people and nothing changes by itself. OFFLINE, invented people.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { APP, APP2, JANA, OWNER } from './internal-helpers.mjs';
import { change, page } from './office-base.mjs';

const DAY = 86_400_000, load = (w, file) => import(`file://${join(w.starters, 'web-internal-people/src', file)}`);
const run = (w, sql, ...v) => w.db.sqlite.prepare(sql).run(...v);
const dayAgo = async (w, n) => (await load(w, 'usage.mjs')).dayOf(w.clock - n * DAY);
const isWeekend = (day) => [0, 6].includes(new Date(`${day}T12:00:00Z`).getUTCDay());
/** The last days that are over, the newest first: `of` working days, or the weekends among them. */
const daysBack = async (w, of, weekend = false) => { const out = []; for (let n = 1; out.length < of; n += 1) { const day = await dayAgo(w, n); if (isWeekend(day) === weekend) out.push(day); } return out; };
const opened = async (w, days, opens = 3, aud = APP2) => { run(w, 'DELETE FROM usage WHERE aud = ?', aud); for (const day of days) run(w, 'INSERT INTO usage (day, aud, opens) VALUES (?, ?, ?)', day, aud, opens); };
const signs = async (w, missing = []) => { run(w, 'DELETE FROM usage_alive'); for (let n = 0; n <= 60; n += 1) { const day = await dayAgo(w, n); if (!missing.includes(day)) run(w, 'INSERT INTO usage_alive VALUES (?)', day); } };
const counting = (w, since) => run(w, "INSERT INTO settings VALUES ('usage', ?, 'x', 'x') ON CONFLICT (key) DO UPDATE SET value = excluded.value", JSON.stringify({ on: true, since }));
const added = (w, day) => run(w, 'UPDATE app_since SET at = ? WHERE aud = ?', `${day}T12:00:00.000Z`, APP2);
const level = (w) => w.db.rows('SELECT level FROM cards WHERE aud = ?', APP2)[0]?.level;
/** Sklad is a helper six people may enter, counted for a hundred days and opened on 12 of the last 20 working days. */
const start = async (w) => {
  await w.seed();
  for (let i = 1; i <= 6; i += 1) { run(w, "INSERT INTO people (email, role, added_at) VALUES (?, 'user', 'x')", `p${i}@acme.example`); run(w, 'INSERT INTO grants (aud, email) VALUES (?, ?)', APP2, `p${i}@acme.example`); }
  await change(w, `/app?id=${APP2}`, { action: 'level', aud: APP2, level: 'tool' });
  counting(w, await dayAgo(w, 100)); added(w, await dayAgo(w, 200)); await signs(w); await opened(w, (await daysBack(w, 20)).slice(8));
};
const card = async (w, lang = 'en') => /<div class="wait"><div><strong>Sklad: (?:lidé ji|people open|Sie wird)[^]*?<\/div><\/div>/.exec((await page(w, '/', { headers: { 'Accept-Language': lang } })).text)?.[0] ?? '';
const asks = async (w) => (await card(w)) !== '';
const answer = (w, to, options) => change(w, '/', { action: 'grown', aud: APP2, to }, options);

export const GROWN_SCENARIOS = {
  'grown: 12 of the last 20 working days are enough, 11 are not; three openings are, two are not': async (w) => {
    await start(w); const days = await daysBack(w, 21); assert.match(await card(w), /people open it almost every day\. Switch it to a normal app\?/);
    await opened(w, days.slice(0, 11)); assert.equal(await asks(w), false, '11 days'); await opened(w, days.slice(0, 12)); assert.equal(await asks(w), true, '12 days');
    await opened(w, days.slice(9, 21)); assert.equal(await asks(w), false, 'the 21st day is too old'); await opened(w, days.slice(0, 12), 2); assert.equal(await asks(w), false, 'twice a day');
    await opened(w, [await dayAgo(w, 0), ...days.slice(0, 11)]); assert.equal(await asks(w), false, 'today is not over yet');
  },
  'grown: weekends and days when nobody knows are not among the twenty': async (w) => {
    await start(w); const work = await daysBack(w, 24); await opened(w, [...work.slice(0, 11), ...await daysBack(w, 6, true)]); assert.equal(await asks(w), false, 'a weekend adds nothing');
    await opened(w, work.slice(12, 24)); assert.equal(await asks(w), false); await signs(w, work.slice(0, 4)); assert.equal(await asks(w), true, 'four days without a sign are left out, the twenty reach further back');
    await signs(w, work); await opened(w, work.slice(0, 20)); assert.equal(await asks(w), true, 'an opening itself says that the gate counted'); await opened(w, work.slice(0, 12)); assert.equal(await asks(w), false, 'twelve known days are not twenty');
    const { hasGrown } = await load(w, 'office/parts/usage.mjs'), old = await daysBack(w, 45); assert.equal(hasGrown({ today: await dayAgo(w, 0), since: '', added: '', signs: new Set(), opens: new Map(old.slice(25).map((d) => [d, 9])) }), false, 'what was long ago says nothing about now');
  },
  'grown: an app of four people is not judged': async (w) => {
    await start(w); run(w, "DELETE FROM grants WHERE aud = ? AND email IN ('p1@acme.example')", APP2); assert.equal(await asks(w), true, 'five'); run(w, "DELETE FROM grants WHERE aud = ? AND email = 'p2@acme.example'", APP2); assert.equal(await asks(w), false, 'four');
  },
  'grown: nothing for an app that is new, stopped, waiting or no helper': async (w) => {
    await start(w); const days = await daysBack(w, 21); await opened(w, days);
    added(w, days[19]); assert.equal(await asks(w), false, '19 whole working days'); added(w, days[20]); assert.equal(await asks(w), true, 'twenty'); run(w, 'UPDATE app_since SET at = NULL WHERE aud = ?', APP2); assert.equal(await asks(w), true, 'older than the history');
    counting(w, days[19]); assert.equal(await asks(w), false, 'counted for a short time'); counting(w, days[20]); assert.equal(await asks(w), true);
    for (const state of ['stopped', 'waiting']) { run(w, 'UPDATE cards SET state = ? WHERE aud = ?', state, APP2); assert.equal(await asks(w), false, state); } run(w, "UPDATE cards SET state = 'running' WHERE aud = ?", APP2);
    for (const other of ['normal', 'critical']) { run(w, 'UPDATE cards SET level = ? WHERE aud = ?', other, APP2); assert.equal(await asks(w), false, other); }
    await opened(w, []); assert.doesNotMatch((await page(w)).text, /Keep as a helper|value="tool"/, 'an app nobody opens is never offered to go lower');
  },
  'grown: counting that is off stays off and nothing is asked': async (w) => {
    await start(w); await change(w, '/usage', { action: 'usage', on: 'no' }); assert.equal(await asks(w), false); assert.deepEqual(JSON.parse(w.db.rows("SELECT value FROM settings WHERE key = 'usage'")[0].value), { on: false });
    run(w, "UPDATE settings SET value = ? WHERE key = 'usage'", JSON.stringify({ on: false, since: await dayAgo(w, 100) })); assert.equal(await asks(w), false, 'off is off, whatever else is written there');
    run(w, "DELETE FROM settings WHERE key = 'usage'"); const { text } = await page(w); assert.doesNotMatch(text, /almost every day|Switch counting on/); assert.equal(w.db.rows("SELECT * FROM settings WHERE key = 'usage'").length, 0);
    counting(w, await dayAgo(w, 100)); w.db.sqlite.exec('DROP TABLE usage; DROP TABLE usage_months; DROP TABLE usage_alive; DROP TRIGGER app_added; DROP TABLE app_since'); const lines = w.logs.length; assert.equal(await asks(w), false, 'an older database'); assert.equal(w.logs.length, lines);
  },
  'grown: Switch makes it a normal app and the card is gone at once': async (w) => {
    await start(w); assert.equal((await answer(w, 'normal', { email: JANA })).status, 403); for (const bad of ['critical', '', 'x']) assert.equal((await answer(w, bad)).status, 400, bad); assert.equal((await change(w, '/', { action: 'grown', aud: 'x', to: 'normal' })).status, 400);
    assert.equal(level(w), 'tool'); assert.deepEqual(await answer(w, 'normal'), { status: 303, to: '/', text: '' }); assert.deepEqual([level(w), await asks(w)], ['normal', false]);
    await change(w, `/app?id=${APP2}`, { action: 'level', aud: APP2, level: 'critical' }); await answer(w, 'normal'); assert.equal(level(w), 'critical', 'an old page does not take a critical app lower');
  },
  'grown: Keep holds for 90 days, for this app only; without a tap nothing changes': async (w) => {
    await start(w); for (let i = 0; i < 3; i += 1) { await page(w); await w.jobs(w.clock); } assert.equal(level(w), 'tool', 'nobody tapped');
    assert.equal((await answer(w, 'tool')).status, 303); assert.deepEqual([level(w), await asks(w)], ['tool', false]); assert.match((await page(w, '/people')).text, /the app stays a helper/);
    const again = async (days) => { w.clock += days * DAY; await signs(w); await opened(w, await daysBack(w, 20)); return asks(w); }; assert.equal(await again(89), false, '89 days'); assert.equal(await again(2), true, 'then it is asked again');
    run(w, "UPDATE history SET app = 'Faktury' WHERE action = 'keep-tool'"); await answer(w, 'tool'); assert.equal(await asks(w), false); run(w, "UPDATE history SET app = 'Faktury' WHERE action = 'keep-tool'"); assert.equal(await asks(w), true, 'an answer about another app');
    await answer(w, 'tool'); added(w, await dayAgo(w, 60)); run(w, "UPDATE history SET at = ? WHERE action = 'keep-tool'", `${await dayAgo(w, 70)}T12:00:00.000Z`); assert.equal(await asks(w), true, 'an answer about an older app of the same name');
  },
  'grown: nothing new is stored about people': async (w) => {
    await start(w); const tables = () => w.db.rows("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").map((t) => t.name), whole = () => new Map(tables().map((name) => [name, w.db.rows(`SELECT * FROM "${name}"`)]));
    const before = whole(); assert.doesNotMatch(await card(w), /@/); assert.deepEqual(whole(), before, 'to look writes nothing');
    await answer(w, 'tool'); const after = whole(), news = after.get('history').splice(before.get('history').length); assert.deepEqual(after, before, 'only the history has more');
    assert.deepEqual(news.map(({ id, at, ...rest }) => rest), [{ actor: OWNER, action: 'keep-tool', person: null, app: 'Sklad' }], 'the administrator who answered, nobody who opened the app');
    const { usage } = await load(w, 'office/parts/usage.mjs'); await w.during(() => usage.actions.grown.run({ db: w.db, me: JANA }, new Map([['aud', APP2], ['to', 'tool']]))); assert.equal(whole().get('history').length, before.get('history').length + 1, 'asked again inside the change');
  },
  'grown: an app without an owner leads to the choice of one': async (w) => {
    await start(w); const to = `href="/app?id=${APP2}#owner"`; assert.ok((await card(w)).includes(to)); assert.match(await card(w), /It has no owner yet/); assert.match((await page(w, `/app?id=${APP2}`)).text, /<div id="owner"><section><h2>Who is responsible/);
    run(w, "INSERT INTO owners (aud, deputy) VALUES (?, 'p1@acme.example')", APP2); assert.ok((await card(w)).includes(to), 'a deputy is no owner'); run(w, 'UPDATE owners SET owner = ? WHERE aud = ?', OWNER, APP2); const text = await card(w); assert.ok(text && !text.includes('#owner') && !text.includes('no owner'));
    for (const lang of ['cs', 'de']) assert.doesNotMatch(await card(w, lang) || 'undefined', /undefined|\{\w+\}/, lang); assert.equal(w.db.rows('SELECT * FROM owners WHERE aud = ?', APP).length, 0);
  },
};
